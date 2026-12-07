import '@blocknote/core/style.css';
import '@blocknote/mantine/style.css';
import { isToggleOpen, type PartialBlock } from '@blocknote/core';
import { filterSuggestionItems, SideMenuExtension } from '@blocknote/core/extensions';
import { BlockNoteView } from '@blocknote/mantine';
import {
  BlockColorsItem,
  DragHandleMenu,
  getDefaultReactSlashMenuItems,
  RemoveBlockItem,
  SideMenu,
  SideMenuController,
  SuggestionMenuController,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
  useExtensionState,
  type DefaultReactSuggestionItem,
} from '@blocknote/react';
import {
  blockTypes,
  buildTree,
  documentViewFromBlocks,
  newId,
  parseBlockLink,
  rowToEditorBlock,
  type BlockRow,
  type EditorBlock,
} from '@mynote/model';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { RecoveryEntry, TreeChange } from '../../shared/bridge';
import { call, errorMessage, request } from '../app/bridge';
import { nav } from '../app/navigation';
import { notify } from '../app/notices';
import { restorePage } from '../app/page-actions';
import { pickPage } from '../app/picker';
import { bumpRevision, getWorkspace } from '../app/workspace';
import { ChangeTracker, type EditorChange } from './change-tracker';
import { registerFlush } from './flush-registry';
import { registerEditor, type EditorHandle, type EditorRole } from './open-editors';
import { alreadyPlaced, planPatch } from './patches';
import { SaveQueue } from './save-queue';
import { removeStatus, reportRetry, reportStatus } from './save-status';
import styles from './PageEditor.module.css';
import { isToggle, schema, type MyNoteEditor } from './schema';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribe = (onChange: () => void) => {
  darkQuery.addEventListener('change', onChange);
  return () => darkQuery.removeEventListener('change', onChange);
};

/** BlockNote keeps whether a toggle is open in localStorage under this key (its default state store). */
const toggleStateKey = (id: string) => `toggle-${id}`;
const HIGHLIGHT_MS = 2_000;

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

type EditorBlocks = PartialBlock<typeof schema.blockSchema, typeof schema.inlineContentSchema>[];

function writeToggleState(rows: readonly BlockRow[]): void {
  for (const row of rows) {
    if (row.type === 'toggleListItem' || row.type === 'toggleHeading') {
      const open = (row.props as { open?: boolean }).open === true;
      window.localStorage.setItem(toggleStateKey(row.id), open ? 'true' : 'false');
    }
  }
}

function subtreeIds(block: EditorBlock): string[] {
  const out: string[] = [];
  const stack = [block];
  while (stack.length > 0) {
    const current = stack.pop()!;
    out.push(current.id);
    stack.push(...current.children);
  }
  return out;
}

function isEmptyParagraph(block: EditorBlock): boolean {
  return (
    block.type === 'paragraph' &&
    block.children.length === 0 &&
    (!Array.isArray(block.content) || block.content.length === 0)
  );
}

/** A block to reveal once the page is open: its ID and the blocks between it and the page. */
export interface Reveal {
  blockId: string;
  path: readonly string[];
}

/** Commands the editor's menus use; they need the save pipeline, which lives in an effect. */
interface Commands {
  createSubpage(): Promise<void>;
  linkToPage(): Promise<void>;
  turnIntoPage(blockId: string): Promise<void>;
  copyLink(blockId: string): void;
}

export interface PageEditorProps {
  pageId: string;
  rows: BlockRow[];
  role: EditorRole;
  reveal: Reveal | null;
  recovery: RecoveryEntry | null;
  onRecoveryHandled(): void;
  /** The document is rendered (for restoring the scroll position). */
  onReady?(): void;
}

/** One page loaded from the store, saved block by block as it is edited (ARCHITECTURE.md §8). */
export function PageEditor({
  pageId,
  rows,
  role,
  reveal,
  recovery,
  onRecoveryHandled,
  onReady,
}: PageEditorProps) {
  const [initialReveal] = useState(reveal);
  const initialContent = useMemo(() => {
    // Apply the saved open state before BlockNote renders the toggles; a revealed block's
    // ancestors open.
    writeToggleState(rows);
    for (const id of initialReveal?.path ?? []) {
      window.localStorage.setItem(toggleStateKey(id), 'true');
    }
    const blocks = buildTree(pageId, rows).map((node) => rowToEditorBlock(blockTypes, node));
    return blocks.length > 0 ? (blocks as EditorBlocks) : undefined;
  }, [pageId, rows, initialReveal]);

  const editor = useCreateBlockNote(
    {
      schema,
      initialContent,
      // A `mynote://` link to this workspace pasted on its own becomes a mention (§9.1).
      pasteHandler: ({ event, editor: target, defaultPasteHandler }) => {
        const data = event.clipboardData;
        const link = parseBlockLink(data?.getData('text/plain').trim());
        if (link && link.workspaceId === getWorkspace()?.workspaceId) {
          target.insertInlineContent([
            { type: 'mention', props: { targetId: link.blockId } },
            ' ',
          ] as never);
          return true;
        }
        return defaultPasteHandler();
      },
    },
    [pageId],
  );
  const dark = useSyncExternalStore(subscribe, () => darkQuery.matches);
  const containerRef = useRef<HTMLDivElement>(null);
  const queueRef = useRef<SaveQueue | null>(null);
  const commandsRef = useRef<Commands | null>(null);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  });

  // The editor's save pipeline: change capture (§8.2) → dirty set → save queue (§8.3).
  useEffect(() => {
    const statusKey = `${role}:${pageId}`;
    const getDocument = () => editor.document as unknown as EditorBlock[];
    const tracker = new ChangeTracker({
      rootId: pageId,
      rows,
      getDocument,
      uiState: (block) => (isToggle(block) ? { open: isToggleOpen(block) } : {}),
    });
    const queue = new SaveQueue({
      build: () => timed('mynote:build-batch', () => tracker.take()),
      send: async (batch) => {
        const result = await request('blocks.applyChanges', batch);
        if (result.ok) bumpRevision();
        return result;
      },
      onStatus: (status) => reportStatus(statusKey, status),
      writeRecovery: async () => {
        const result = await request('recovery.save', {
          pageId,
          savedAt: Date.now(),
          blocks: getDocument(),
        });
        if (!result.ok) throw new Error(result.error.message);
      },
      discardRecovery: async () => {
        await request('recovery.discard', { pageId });
      },
      clock: browserClock,
    });
    queueRef.current = queue;

    const unsubscribe = editor.onChange((_editor, { getChanges }) =>
      timed('mynote:capture', () => {
        const changes = getChanges() as unknown as EditorChange[];
        if (!tracker.record(changes)) return;
        for (const change of changes) {
          // A toggle opens by itself when it gets its first child: save its open state too.
          if (change.type === 'insert') {
            const parent = editor.getParentBlock(change.block.id);
            if (parent && isToggle(parent as unknown as EditorBlock)) {
              tracker.markDirty(parent.id);
            }
          }
          // Deleting a page block puts the page in the trash (§7.4).
          if (change.type === 'delete' && change.block.type === 'page') {
            const id = change.block.id;
            notify({
              message: 'Page moved to the trash.',
              action: {
                label: 'Restore',
                run: () => void restorePage(id),
              },
            });
          }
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

    /** Puts store rows into the editor, outside undo history and the dirty set (§8.5). */
    const applyChange = async (change: TreeChange): Promise<void> => {
      const view = () => documentViewFromBlocks(pageId, getDocument());
      const ops = planPatch({
        rootId: pageId,
        view: view(),
        sortKeys: tracker.savedKeys,
        registry: blockTypes,
        change,
      });
      if (ops.length === 0) return;
      // Ordinary blocks moved in from another page come with their subtree.
      const built = new Map<string, { block: EditorBlock; rows: BlockRow[] }>();
      for (const op of ops) {
        if (op.kind !== 'place' || (op.present && !op.replace)) continue;
        let subtree: BlockRow[] = [];
        if (!op.present && blockTypes.get(op.row.type)?.loadChildrenWithParent) {
          subtree = (await call('blocks.loadTree', { rootId: op.row.id })).rows;
        }
        writeToggleState([op.row, ...subtree]);
        built.set(op.row.id, {
          block: rowToEditorBlock(blockTypes, {
            row: op.row,
            children: buildTree(op.row.id, subtree),
          }),
          rows: subtree,
        });
      }
      tracker.withoutTracking(() => {
        editor.transact((tr) => {
          tr.setMeta('addToHistory', false);
          for (const op of ops) {
            if (op.kind === 'remove') {
              const block = editor.getBlock(op.id) as unknown as EditorBlock | undefined;
              if (!block) continue;
              tracker.forget(subtreeIds(block));
              editor.removeBlocks([op.id]);
              continue;
            }
            const present = editor.getBlock(op.row.id) as unknown as EditorBlock | undefined;
            if (present && !op.replace && alreadyPlaced(view(), pageId, op.row.id, op)) {
              tracker.adopt(op.row);
              continue;
            }
            const entry = built.get(op.row.id);
            if (present && op.replace) {
              tracker.forget(subtreeIds(present).filter((id) => id !== op.row.id));
              editor.replaceBlocks([op.row.id], [entry!.block as never]);
            } else {
              const block = present ?? entry!.block;
              if (present) editor.removeBlocks([op.row.id]);
              insertAt(editor, pageId, block, op.anchor);
              for (const row of entry?.rows ?? []) tracker.adopt(row);
            }
            tracker.adopt(op.row);
          }
        });
      });
    };

    const reveal = (blockId: string, path: readonly string[]) => {
      // Open collapsed toggles above the block through their own buttons, so the state is saved.
      for (const id of path) {
        const button = container?.querySelector<HTMLElement>(
          `[data-id="${id}"] > .bn-block > .bn-toggle-frame > .bn-toggle-button, [data-id="${id}"] .bn-toggle-button`,
        );
        if (button?.getAttribute('aria-expanded') === 'false') button.click();
      }
      window.requestAnimationFrame(() => {
        const element = container?.querySelector<HTMLElement>(
          `.bn-block-outer[data-id="${blockId}"]`,
        );
        if (!element) return;
        element.scrollIntoView({ block: 'center' });
        element.classList.add(styles.highlight!);
        window.setTimeout(() => element.classList.remove(styles.highlight!), HIGHLIGHT_MS);
      });
    };

    const handle: EditorHandle = {
      role,
      pageId,
      applyChange,
      flush: () => queue.flush(),
      reveal,
      focus: () => editor.focus(),
    };

    commandsRef.current = {
      async createSubpage() {
        const current = editor.getTextCursorPosition().block as unknown as EditorBlock;
        // The new page goes right after the caret's block, which must be saved first.
        if (!tracker.savedKeys.has(current.id)) tracker.markDirty(current.id);
        if (!(await queue.flush())) {
          notify({
            message: 'The page could not be saved, so no subpage was created.',
            tone: 'error',
          });
          return;
        }
        const parentId = editor.getParentBlock(current.id)?.id ?? pageId;
        try {
          const { page, change } = await call('pages.create', {
            id: newId(),
            parentId,
            position: { after: current.id },
          });
          await applyChange(change);
          bumpRevision();
          if (isEmptyParagraph(current) && editor.getBlock(current.id)) {
            editor.removeBlocks([current.id]);
          }
          nav.openPage(page.id, 'replace');
        } catch (error) {
          notify({ message: errorMessage(error), tone: 'error' });
        }
      },
      async linkToPage() {
        const current = editor.getTextCursorPosition().block;
        const choice = await pickPage({ title: 'Link to page' });
        if (!choice || choice === 'top') return;
        editor.focus();
        if (editor.getBlock(current.id)) editor.setTextCursorPosition(current.id, 'end');
        editor.insertInlineContent([
          { type: 'mention', props: { targetId: choice.id } },
          ' ',
        ] as never);
      },
      async turnIntoPage(blockId: string) {
        if (!tracker.savedKeys.has(blockId)) tracker.markDirty(blockId);
        if (!(await queue.flush())) {
          notify({ message: 'The page could not be saved; try again.', tone: 'error' });
          return;
        }
        try {
          const change = await call('blocks.turnIntoPage', { id: blockId, rootId: pageId });
          await applyChange(change);
          bumpRevision();
        } catch (error) {
          notify({ message: errorMessage(error), tone: 'error' });
        }
      },
      copyLink(blockId: string) {
        void request('clipboard.copyBlockLink', { blockId }).then((result) =>
          notify(
            result.ok
              ? { message: 'Link copied.' }
              : { message: result.error.message, tone: 'error' },
          ),
        );
      },
    };

    const unregisterEditor = registerEditor(handle);
    reportRetry(statusKey, () => void queue.retry());
    const unregisterFlush = registerFlush(() => queue.flushBeforeClose());

    // Reveal a linked block once the document is in the DOM, and tell the view it can scroll.
    const ready = window.requestAnimationFrame(() => {
      onReadyRef.current?.();
      const target = initialReveal;
      if (target) {
        // Toggles opened for the reveal keep their new state.
        for (const id of target.path) if (editor.getBlock(id)) tracker.markDirty(id);
        if (target.path.length > 0) queue.notifyChange();
        reveal(target.blockId, []);
      }
    });

    return () => {
      window.cancelAnimationFrame(ready);
      unsubscribe();
      container?.removeEventListener('click', onClick);
      unregisterFlush();
      unregisterEditor();
      reportRetry(statusKey, null);
      commandsRef.current = null;
      if (queueRef.current === queue) queueRef.current = null;
      // Leaving the page saves what is pending, then the queue stops.
      void queue.flush().finally(() => {
        queue.dispose();
        removeStatus(statusKey);
      });
    };
  }, [editor, pageId, rows, role, initialReveal]);

  // A recovery file from an earlier session: restore it as ordinary edits, saved like any change.
  const restoreRecovery = async () => {
    if (!recovery) return;
    editor.replaceBlocks(editor.document, recovery.blocks as EditorBlocks);
    if (await queueRef.current?.flush()) {
      await request('recovery.discard', { pageId });
      onRecoveryHandled();
    }
  };
  const discardRecovery = async () => {
    await request('recovery.discard', { pageId });
    onRecoveryHandled();
  };

  const getSlashItems = async (query: string) => {
    const commands = (): Commands | null => commandsRef.current;
    const own: DefaultReactSuggestionItem[] = [
      {
        title: 'Page',
        subtext: 'Create a subpage here and open it',
        aliases: ['page', 'subpage', 'new page'],
        group: 'Pages',
        icon: <span aria-hidden="true">📄</span>,
        onItemClick: () => void commands()?.createSubpage(),
      },
      {
        title: 'Link to page',
        subtext: 'Mention a page; the link follows renames and moves',
        aliases: ['link', 'mention', 'link to page'],
        group: 'Pages',
        icon: <span aria-hidden="true">↗</span>,
        onItemClick: () => void commands()?.linkToPage(),
      },
    ];
    return filterSuggestionItems([...getDefaultReactSlashMenuItems(editor), ...own], query);
  };

  return (
    <div ref={containerRef} className={styles.editor} data-role={role}>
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
      <BlockNoteView
        editor={editor}
        theme={dark ? 'dark' : 'light'}
        data-testid="editor"
        slashMenu={false}
        sideMenu={false}
      >
        <SuggestionMenuController triggerCharacter="/" getItems={getSlashItems} />
        <SideMenuController
          sideMenu={() => (
            <SideMenu
              dragHandleMenu={() => (
                <DragHandleMenu>
                  <RemoveBlockItem>Delete</RemoveBlockItem>
                  <BlockColorsItem>Colors</BlockColorsItem>
                  <TurnIntoPageItem run={(id) => void commandsRef.current?.turnIntoPage(id)} />
                  <CopyLinkItem run={(id) => commandsRef.current?.copyLink(id)} />
                </DragHandleMenu>
              )}
            />
          )}
        />
      </BlockNoteView>
    </div>
  );
}

/** Inserts a block before or after a sibling, or as the only child of its parent. */
function insertAt(
  editor: MyNoteEditor,
  rootId: string,
  block: EditorBlock,
  anchor: { before: string } | { after: string } | { parentId: string },
): void {
  const partial = block as never;
  if ('before' in anchor) {
    editor.insertBlocks([partial], anchor.before, 'before');
  } else if ('after' in anchor) {
    editor.insertBlocks([partial], anchor.after, 'after');
  } else if (anchor.parentId === rootId) {
    const last = editor.document.at(-1);
    if (last) editor.insertBlocks([partial], last, 'after');
  } else {
    editor.updateBlock(anchor.parentId, { children: [partial] });
  }
}

/** The block whose drag handle menu is open. */
function useMenuBlock(): EditorBlock | undefined {
  const editor = useBlockNoteEditor();
  return useExtensionState(SideMenuExtension, {
    editor,
    selector: (state) => state?.block,
  }) as unknown as EditorBlock | undefined;
}

function MenuItem({ onClick, children }: { onClick(): void; children: ReactNode }) {
  const components = useComponentsContext()!;
  return (
    <components.Generic.Menu.Item className="bn-menu-item" onClick={onClick}>
      {children}
    </components.Generic.Menu.Item>
  );
}

/** Turn into → Page (§7.4): same ID; text becomes the title, children the body. */
function TurnIntoPageItem({ run }: { run(id: string): void }) {
  const block = useMenuBlock();
  const definition = block ? blockTypes.forEditorBlock(block) : undefined;
  if (!block || !definition?.content || definition.canContain === 'none') return null;
  return <MenuItem onClick={() => run(block.id)}>Turn into page</MenuItem>;
}

/** Copy link to block (§9.1). */
function CopyLinkItem({ run }: { run(id: string): void }) {
  const block = useMenuBlock();
  if (!block) return null;
  return <MenuItem onClick={() => run(block.id)}>Copy link to block</MenuItem>;
}
