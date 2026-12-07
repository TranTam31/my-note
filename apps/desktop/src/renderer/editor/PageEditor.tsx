import '@blocknote/core/style.css';
import '@blocknote/mantine/style.css';
import { isToggleOpen, type PartialBlock } from '@blocknote/core';
import { BlockNoteView } from '@blocknote/mantine';
import { useCreateBlockNote } from '@blocknote/react';
import {
  blockTypes,
  buildTree,
  rowToEditorBlock,
  type BlockRow,
  type EditorBlock,
} from '@mynote/model';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { RecoveryEntry } from '../../shared/bridge';
import { bridge } from '../app/bridge';
import { ChangeTracker, type EditorChange } from './change-tracker';
import { registerFlush } from './flush-registry';
import { SaveQueue, type SaveStatus } from './save-queue';
import styles from './PageEditor.module.css';
import { isToggle, schema } from './schema';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribe = (onChange: () => void) => {
  darkQuery.addEventListener('change', onChange);
  return () => darkQuery.removeEventListener('change', onChange);
};

/** BlockNote keeps whether a toggle is open in localStorage under this key (its default state store). */
const toggleStateKey = (id: string) => `toggle-${id}`;

/** Runs `fn` as a User Timing measure, so performance checks can see MyNote's share of the work. */
function timed<T>(name: string, fn: () => T): T {
  const start = performance.now();
  try {
    return fn();
  } finally {
    performance.measure(name, { start, end: performance.now() });
  }
}

const browserClock = {
  now: () => Date.now(),
  setTimeout: (fn: () => void, ms: number) => window.setTimeout(fn, ms),
  clearTimeout: (handle: unknown) => window.clearTimeout(handle as number),
};

export interface PageEditorProps {
  pageId: string;
  rows: BlockRow[];
  onStatus(status: SaveStatus): void;
  /** Exposes the save queue's retry to the status bar. */
  onRetryReady(retry: (() => void) | null): void;
  recovery: RecoveryEntry | null;
  onRecoveryHandled(): void;
}

/** One page loaded from the store, saved block by block as it is edited (ARCHITECTURE.md §8). */
export function PageEditor({
  pageId,
  rows,
  onStatus,
  onRetryReady,
  recovery,
  onRecoveryHandled,
}: PageEditorProps) {
  const initialContent = useMemo(() => {
    // Apply the saved open state before BlockNote renders the toggles.
    for (const row of rows) {
      if (row.type === 'toggleListItem' || row.type === 'toggleHeading') {
        const open = (row.props as { open?: boolean }).open === true;
        window.localStorage.setItem(toggleStateKey(row.id), open ? 'true' : 'false');
      }
    }
    const blocks = buildTree(pageId, rows).map((node) => rowToEditorBlock(blockTypes, node));
    return blocks.length > 0 ? (blocks as PartialBlock<typeof schema.blockSchema>[]) : undefined;
  }, [pageId, rows]);

  const editor = useCreateBlockNote({ schema, initialContent }, [pageId]);
  const dark = useSyncExternalStore(subscribe, () => darkQuery.matches);
  const containerRef = useRef<HTMLDivElement>(null);
  const queueRef = useRef<SaveQueue | null>(null);
  const callbacks = useRef({ onStatus, onRetryReady });
  useEffect(() => {
    callbacks.current = { onStatus, onRetryReady };
  });

  // The editor's save pipeline: change capture (§8.2) → dirty set → save queue (§8.3).
  useEffect(() => {
    const getDocument = () => editor.document as unknown as EditorBlock[];
    const tracker = new ChangeTracker({
      rootId: pageId,
      rows,
      getDocument,
      uiState: (block) => (isToggle(block) ? { open: isToggleOpen(block) } : {}),
    });
    const queue = new SaveQueue({
      build: () => timed('mynote:build-batch', () => tracker.take()),
      send: (request) =>
        bridge
          ? bridge.applyChanges(request)
          : Promise.resolve({
              ok: false,
              error: { code: 'no-bridge', message: 'No data worker in the browser preview.' },
            }),
      onStatus: (status) => callbacks.current.onStatus(status),
      writeRecovery: async () => {
        const result = await bridge?.saveRecovery({
          pageId,
          savedAt: Date.now(),
          blocks: getDocument(),
        });
        if (result && !result.ok) throw new Error(result.error.message);
      },
      discardRecovery: async () => {
        await bridge?.discardRecovery({ pageId });
      },
      clock: browserClock,
    });
    queueRef.current = queue;

    const unsubscribe = editor.onChange((_editor, { getChanges }) =>
      timed('mynote:capture', () => {
        const changes = getChanges() as unknown as EditorChange[];
        if (!tracker.record(changes)) return;
        // A toggle opens by itself when it gets its first child: save its open state too.
        for (const change of changes) {
          if (change.type !== 'insert') continue;
          const parent = editor.getParentBlock(change.block.id);
          if (parent && isToggle(parent as unknown as EditorBlock)) tracker.markDirty(parent.id);
        }
        queue.notifyChange();
      }),
    );

    // Opening or closing a toggle changes no block in BlockNote, only its view state.
    const container = containerRef.current;
    const onClick = (event: MouseEvent) => {
      const button = (event.target as HTMLElement | null)?.closest('.bn-toggle-button');
      const id = button?.closest('[data-id]')?.getAttribute('data-id');
      if (!id) return;
      // BlockNote updates the state in its own click handler; read it afterwards.
      window.setTimeout(() => {
        if (!editor.getBlock(id)) return;
        tracker.markDirty(id);
        queue.notifyChange();
      }, 0);
    };
    container?.addEventListener('click', onClick);

    callbacks.current.onRetryReady(() => void queue.retry());
    const unregister = registerFlush(() => queue.flushBeforeClose());
    return () => {
      unsubscribe();
      container?.removeEventListener('click', onClick);
      unregister();
      callbacks.current.onRetryReady(null);
      if (queueRef.current === queue) queueRef.current = null;
      // Leaving the page saves what is pending, then the queue stops.
      void queue.flush().finally(() => queue.dispose());
    };
  }, [editor, pageId, rows]);

  // A recovery file from an earlier session: restore it as ordinary edits, saved like any change.
  const restoreRecovery = async () => {
    if (!recovery) return;
    editor.replaceBlocks(
      editor.document,
      recovery.blocks as PartialBlock<typeof schema.blockSchema>[],
    );
    if (await queueRef.current?.flush()) {
      await bridge?.discardRecovery({ pageId });
      onRecoveryHandled();
    }
  };
  const discardRecovery = async () => {
    await bridge?.discardRecovery({ pageId });
    onRecoveryHandled();
  };

  return (
    <div ref={containerRef}>
      {recovery && (
        <div className={styles.recovery} role="alert" data-testid="recovery-prompt">
          <span>
            Unsaved changes from {new Date(recovery.savedAt).toLocaleString()} were kept in a
            recovery file.
          </span>
          <button type="button" onClick={() => void restoreRecovery()}>
            Restore
          </button>
          <button type="button" onClick={() => void discardRecovery()}>
            Discard
          </button>
        </div>
      )}
      <BlockNoteView editor={editor} theme={dark ? 'dark' : 'light'} data-testid="editor" />
    </div>
  );
}
