import '@blocknote/core/style.css';
import '@blocknote/mantine/style.css';
import { insertOrUpdateBlockForSlashMenu, isToggleOpen, type PartialBlock } from '@blocknote/core';
import { filterSuggestionItems } from '@blocknote/core/extensions';
import { BlockNoteView } from '@blocknote/mantine';
import {
  DragHandleButton,
  DragHandleMenu,
  getDefaultReactSlashMenuItems,
  SideMenu,
  SideMenuController,
  SuggestionMenuController,
  TableHandle,
  TableHandlesController,
  useCreateBlockNote,
  type DefaultReactSuggestionItem,
  type TableHandleProps,
} from '@blocknote/react';
import {
  blockTypes,
  buildTree,
  decodeTopicsProp,
  topicLabel,
  topicOutline,
  DEFAULT_CALLOUT_ICON,
  encodeTopicsProp,
  documentViewFromBlocks,
  fragmentFromEditorBlocks,
  newId,
  ORDINARY_PASTE,
  parseWebUrl,
  preparePaste,
  rowToEditorBlock,
  validateFragment,
  type BlockRow,
  type EditorBlock,
} from '@mynote/model';
import { TextSelection } from 'prosemirror-state';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { RecoveryEntry, TreeChange } from '../../shared/bridge';
import { call, errorMessage, request } from '../services/bridge';
import { nav } from '../services/navigation';
import { notify } from '../services/notices';
import { PAGE_DRAG_TYPE, restorePage } from '../services/page-actions';
import { pickPage } from '../dialogs/page-picker/picker';
import { bumpRevision, getWorkspace } from '../services/workspace';
import { filesToStore, mediaBlock, storeFiles } from '../blocks/media/assets';
import { LinkMenu, type PastedLink } from '../blocks/media/link-menu';
import {
  canTurnInto,
  deleteBlocks,
  siblingRuns,
  turnInto,
  type TurnIntoTarget,
} from './block-commands';
import { ChangeTracker, type EditorChange } from './saving/change-tracker';
import { encodePayload, MYNOTE_BLOCKS_MIME } from './clipboard/clipboard';
import { registerFlush } from './saving/flush-registry';
import { insertFragment, type InsertAnchor, type InsertContext } from './clipboard/fragment-insert';
import { inIsland } from '../ui/islands';
import { openLinkByClick } from '../services/links';
import { insertMediaBlocks } from './clipboard/media-insert';
import {
  BlockActionItem,
  MenuItem,
  MyTableHandleMenu,
  SelectionColorsItem,
  TurnIntoMenu,
  useMenuBlock,
  type ColorKind,
} from './menus';
import {
  applyChangeEverywhere,
  registerEditor,
  type EditorHandle,
  type EditorRole,
} from './saving/open-editors';
import { LinkContextMenu } from './LinkContextMenu';
import { CodeBlockControls } from './CodeBlockControls';
import { insertColumns, unwrapColumnsAround } from './columns';
import { codeBlockInputExtension } from './code-block-input';
import { codeHighlighter } from './code-highlighting';
import { highlightShortcutExtension } from './highlight-shortcut';
import { dividerCaretExtension } from './divider-caret';
import { islandEventsExtension } from './island-events';
import { spellcheckClickExtension } from './spellcheck-click';
import { mentionLinksOnPage } from '../dialogs/link-mentions/LinkMentions';
import {
  equationInputExtension,
  inlineEquationFromSelection,
  openBlockEquation,
} from './equation-input';
import { arrangeDays, journalDaysExtension } from './journal-days';
import { pageContainmentExtension } from './page-containment';
import { collectSelection } from './collect-selection';
import { guardLockedPage, lockSwitch, pageLockExtension } from './page-lock';
import { primeStudyPage } from '../services/collect';
import {
  captureNextPaste,
  handlePaste,
  setMigrationPaste,
  useMigrationPaste,
  type PasteTarget,
} from './clipboard/paste';
import { alreadyPlaced, planPatch, showsOtherData } from './saving/patches';
import { SaveQueue } from './saving/save-queue';
import { removeStatus, reportRetry, reportStatus } from './saving/save-status';
import { BlockDrag } from './selection/block-drag';
import { BoxSelection } from './selection/box-selection';
import { BlockSelectionController } from './selection/selection-controller';
import { SelectionTint } from './selection/selection-tint';
import styles from './PageEditor.module.css';
import { isToggle, schema, type MyNoteEditor } from './schema';
import { Icon } from '../ui/icon/Icon';
import { suggestionMenuOptions } from './suggestion-menu-position';
import { TopicPicker } from '../dialogs/topics/TopicPicker';
import { currentTopics, useTopics } from '../services/topics';
import { MenuPopup } from '../ui/menu/Menu';
import type { Anchor } from '../ui/popover/Popover';
import { onTopicChip, topicChipRules } from './topic-chips';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribe = (onChange: () => void) => {
  darkQuery.addEventListener('change', onChange);
  return () => darkQuery.removeEventListener('change', onChange);
};

/** BlockNote keeps whether a toggle is open in localStorage under this key (its default state store). */
const toggleStateKey = (id: string) => `toggle-${id}`;

/** A click on a link in text (BlockNote calls it for the left button only). */
function onTextLinkClick(event: MouseEvent): boolean {
  const link =
    event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
  const url = link ? parseWebUrl(link.getAttribute('href') ?? '') : null;
  if (!url) return false;
  event.preventDefault();
  openLinkByClick(url.href, event);
  return true;
}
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

/** Slash items that create pages or databases, left out of the Journal's menu (§14.3). */
const CREATES_PAGES = new Set(['Page', 'Table view', 'List view']);

/** Pages and databases: saved as placement only, copied and moved by ID in the worker. */
function travelsById(type: string): boolean {
  return blockTypes.get(type)?.placementOnly === true;
}

function subtreeBlocks(block: EditorBlock): EditorBlock[] {
  const out: EditorBlock[] = [];
  const stack = [block];
  while (stack.length > 0) {
    const current = stack.pop()!;
    out.push(current);
    stack.push(...current.children);
  }
  return out;
}

function isEmptyText(block: EditorBlock): boolean {
  return Array.isArray(block.content) && block.content.length === 0;
}

function isEmptyParagraph(block: EditorBlock): boolean {
  return block.type === 'paragraph' && block.children.length === 0 && isEmptyText(block);
}

/** The nearest scrolling ancestor (the page view), for autoscroll while dragging. */
function scrollParent(element: HTMLElement | null): HTMLElement | null {
  for (let e = element?.parentElement ?? null; e; e = e.parentElement) {
    const overflow = getComputedStyle(e).overflowY;
    if (overflow === 'auto' || overflow === 'scroll') return e;
  }
  return null;
}

/** A block to reveal once the page is open: its ID and the blocks between it and the page. */
export interface Reveal {
  blockId: string;
  path: readonly string[];
}

/** Commands the editor's menus use; they need the save pipeline, which lives in an effect. */
interface Commands {
  createSubpage(): Promise<void>;
  createDatabase(layout: 'table' | 'list'): Promise<void>;
  addAsset(kind: 'image' | 'file'): Promise<void>;
  linkToPage(): Promise<void>;
  /** Menu commands act on the whole selection when the menu's block is part of it. */
  turnIntoPage(blockId: string): Promise<void>;
  turnInto(blockId: string, target: TurnIntoTarget): void;
  duplicate(ids: string[]): Promise<void>;
  remove(blockId: string): void;
  setColor(blockId: string, kind: ColorKind, color: string): void;
  moveTo(block: EditorBlock): Promise<void>;
  copyLink(blockId: string): void;
  /** Topics… (handle menu): the topic picker for the blocks this menu acts on. */
  topics(blockId: string): void;
  /** The blocks a menu opened on this block acts on. */
  targets(blockId: string): string[];
}

/** The topic picker, open on these blocks; the focus goes back to the text or the selection. */
interface TopicPickerState {
  ids: string[];
  at: Anchor;
  back: 'text' | 'selection';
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
  /**
   * The editor holds a Journal week (§14.3): no Page or Database in its menus, and pages pasted or
   * dropped into it become mentions.
   */
  inJournal?: boolean;
  /**
   * The editor holds a term's note (§14.6): no Page or Database in its menus, and pages pasted or
   * dropped into it become mentions, as in the Journal.
   */
  noPages?: boolean;
  /** The page is locked against editing (§6.3, `page-lock.ts`): read-only, follows the store. */
  locked?: boolean;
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
  inJournal = false,
  noPages = false,
  locked = false,
}: PageEditorProps) {
  // Read by the editor's lock plugin and listeners; the effect below keeps it current.
  const [lock] = useState(() => lockSwitch(locked));
  // The store refuses pages and databases in a Journal week and under a term.
  const pageFree = inJournal || noPages;
  const [initialReveal] = useState(reveal);
  const initialContent = useMemo(
    () =>
      timed('mynote:initial-content', () => {
        // Apply the saved open state before BlockNote renders the toggles; a revealed block's
        // ancestors open.
        writeToggleState(rows);
        for (const id of initialReveal?.path ?? []) {
          window.localStorage.setItem(toggleStateKey(id), 'true');
        }
        const blocks = buildTree(pageId, rows).map((node) => rowToEditorBlock(blockTypes, node));
        return blocks.length > 0 ? (blocks as EditorBlocks) : undefined;
      }),
    [pageId, rows, initialReveal],
  );

  // Pastes need the save pipeline (pages go through the worker), which lives in the effect below.
  const pasteRef = useRef<((event: ClipboardEvent, anchor?: InsertAnchor) => boolean) | null>(null);
  const editor = useCreateBlockNote(
    {
      schema,
      initialContent,
      extensions: [
        islandEventsExtension,
        spellcheckClickExtension,
        pageContainmentExtension,
        // Days live only in a Journal week's editor.
        ...(inJournal ? [journalDaysExtension] : []),
        dividerCaretExtension,
        codeBlockInputExtension,
        equationInputExtension(),
        highlightShortcutExtension(),
        pageLockExtension({ locked: lock.get }),
        codeHighlighter,
      ],
      tables: { headers: true, cellBackgroundColor: true, cellTextColor: true },
      // A click on a web link in text opens a web tab; Ctrl+click, the browser (PLAN.md P12.2).
      links: { onClick: onTextLinkClick },
      pasteHandler: ({ event, defaultPasteHandler }) =>
        pasteRef.current?.(event) ? true : defaultPasteHandler(),
    },
    [pageId],
  );
  const dark = useSyncExternalStore(subscribe, () => darkQuery.matches);
  const migration = useMigrationPaste();
  const containerRef = useRef<HTMLDivElement>(null);
  /** The block briefly highlighted after a link or search result opened it. */
  const [revealed, setRevealed] = useState<string | null>(null);
  const queueRef = useRef<SaveQueue | null>(null);
  const commandsRef = useRef<Commands | null>(null);
  const tintLayerRef = useRef<HTMLDivElement>(null);
  const [pastedLink, setPastedLink] = useState<PastedLink | null>(null);
  const [topicPicker, setTopicPicker] = useState<TopicPickerState | null>(null);
  /** The menu a press on a block's topic chip opens: its topics' views, and Edit topics. */
  const [chipMenu, setChipMenu] = useState<{ id: string; at: { x: number; y: number } } | null>(
    null,
  );
  // Bumped after the picker changes a block, so it reads the blocks' topics again.
  const [, setTopicVersion] = useState(0);
  const topics = useTopics();
  const chipRules = useMemo(() => topicChipRules(topics), [topics]);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  });

  // Locking or unlocking while open: ProseMirror reads `editable` again on its next state.
  useEffect(() => {
    if (lock.get() === locked) return;
    lock.set(locked);
    const view = editor.prosemirrorView;
    if (view) view.dispatch(view.state.tr.setMeta('mynotePageLock', locked));
  }, [editor, lock, locked]);

  // The editor's save pipeline: change capture (§8.2) → dirty set → save queue (§8.3).
  useEffect(() => {
    const statusKey = `${role}:${pageId}`;
    const container = containerRef.current!;
    // First on the container, so a locked page's guard runs before every listener below.
    const unguard = guardLockedPage(container, lock.get);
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

    // Pages and databases this editor knows: loaded, patched in, or deleted here (undo brings them
    // back). A page or database block with any other ID came from a paste of BlockNote's HTML or a
    // duplicate ID and has nothing behind it, so it is taken out again (pages and databases are
    // pasted through MyNote's own format).
    const knownPages = new Set(rows.filter((r) => travelsById(r.type)).map((r) => r.id));
    let cutting = false;

    const unsubscribe = editor.onChange((_editor, { getChanges }) =>
      timed('mynote:capture', () => {
        const changes = getChanges() as unknown as EditorChange[];
        if (!tracker.record(changes)) return;
        const strays: string[] = [];
        for (const change of changes) {
          if (change.type === 'insert') {
            // A toggle opens by itself when it gets its first child: save its open state too.
            const parent = editor.getParentBlock(change.block.id);
            if (parent && isToggle(parent as unknown as EditorBlock)) {
              tracker.markDirty(parent.id);
            }
            for (const block of subtreeBlocks(change.block)) {
              if (travelsById(block.type) && !knownPages.has(block.id)) strays.push(block.id);
            }
          }
          // Deleting a page block puts the page in the trash (§7.4); a cut moves it instead.
          if (change.type === 'delete' && change.block.type === 'page' && !cutting) {
            const id = change.block.id;
            notify({
              message: 'Page moved to the trash.',
              action: { label: 'Restore', run: () => void restorePage(id) },
            });
          }
        }
        if (strays.length > 0) {
          tracker.forget(strays);
          tracker.withoutTracking(() =>
            editor.transact((tr) => {
              tr.setMeta('addToHistory', false);
              editor.removeBlocks(strays.filter((id) => editor.getBlock(id)));
            }),
          );
        }
        queue.notifyChange();
      }),
    );

    // A Journal week stored out of order (days moved before days had no handle) is put right as
    // soon as its editor saves, outside undo history (journal-days.ts).
    if (inJournal) {
      const view = editor.prosemirrorView;
      const arranged = view ? arrangeDays(view.state) : null;
      if (view && arranged) view.dispatch(arranged.setMeta('addToHistory', false));
    }

    // Opening or closing a toggle changes no block in BlockNote, only its view state.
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
    container.addEventListener('click', onClick);

    /** Puts store rows into the editor, outside undo history and the dirty set (§8.5). */
    const applyChange = async (change: TreeChange): Promise<void> => {
      for (const row of change.rows) if (travelsById(row.type)) knownPages.add(row.id);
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
            // A block changed in place (a repair) shows its stored props and content.
            if (present && !op.replace && showsOtherData(blockTypes, present, op.row)) {
              const fresh = rowToEditorBlock(blockTypes, { row: op.row, children: [] });
              editor.updateBlock(op.row.id, {
                props: fresh.props,
                ...(fresh.content === undefined ? {} : { content: fresh.content }),
              } as never);
            }
            if (present && !op.replace && alreadyPlaced(view(), pageId, op.row.id, op)) {
              tracker.adopt(op.row);
              continue;
            }
            const entry = built.get(op.row.id);
            if (present && op.replace) {
              tracker.forget(subtreeIds(present).filter((id) => id !== op.row.id));
              editor.replaceBlocks([op.row.id], [entry!.block as never]);
            } else {
              // Read again: a refreshed block carries its new data with it.
              const block = present
                ? (editor.getBlock(op.row.id) as unknown as EditorBlock)
                : entry!.block;
              if (present) editor.removeBlocks([op.row.id]);
              insertAt(editor, pageId, block, op.anchor);
              for (const row of entry?.rows ?? []) tracker.adopt(row);
            }
            tracker.adopt(op.row);
          }
        });
      });
    };

    let revealTimer = 0;
    const reveal = (blockId: string, path: readonly string[]) => {
      // Open collapsed toggles above the block through their own buttons, so the state is saved.
      for (const id of path) {
        const button = container.querySelector<HTMLElement>(
          `[data-id="${id}"] > .bn-block > .bn-toggle-frame > .bn-toggle-button, [data-id="${id}"] .bn-toggle-button`,
        );
        if (button?.getAttribute('aria-expanded') === 'false') button.click();
      }
      window.requestAnimationFrame(() => {
        const element = container.querySelector<HTMLElement>(
          `.bn-block-outer[data-id="${blockId}"]`,
        );
        if (!element) return;
        element.scrollIntoView({ block: 'center' });
        // Drawn by a style rule (below), not a class on the block: ProseMirror redraws a node whose
        // DOM attributes change, which would drop the highlight at once.
        setRevealed(blockId);
        window.clearTimeout(revealTimer);
        revealTimer = window.setTimeout(() => setRevealed(null), HIGHLIGHT_MS);
      });
    };

    const insertContext: InsertContext = {
      editor,
      rootId: pageId,
      flush: () => queue.flush(),
      ensureSaved: (ids) => {
        for (const id of ids) if (!tracker.savedKeys.has(id)) tracker.markDirty(id);
      },
      applyChange,
      pagesAsMentions: pageFree,
    };

    /** The in-app clipboard: blocks in stored form, plus HTML and Markdown for other apps (§3.5). */
    const copyBlocks = (ids: string[], data: DataTransfer, cut: boolean) => {
      const blocks = ids
        .map((id) => editor.getBlock(id))
        .filter((b): b is NonNullable<typeof b> => b !== undefined);
      const workspaceId = getWorkspace()?.workspaceId ?? '';
      const fragment = fragmentFromEditorBlocks(blockTypes, blocks as unknown as EditorBlock[]);
      const encoded = encodePayload({
        format: 'mynote-blocks',
        version: 1,
        id: newId(),
        workspaceId,
        cut,
        blocks: fragment,
      });
      data.setData(MYNOTE_BLOCKS_MIME, encoded);
      data.setData('text/html', editor.blocksToHTMLLossy(blocks));
      data.setData('text/plain', editor.blocksToMarkdownLossy(blocks).replace(/\n+$/, ''));
      // One image: the main process replaces this with the picture, for other apps, and the block
      // beside it, which MyNote's paste reads back (§3.5). Until then, and for an image it cannot
      // read, what is written above stays.
      const only = blocks.length === 1 ? (blocks[0] as unknown as EditorBlock) : null;
      const assetId = only?.type === 'image' ? (only.props as { assetId?: unknown }).assetId : '';
      if (typeof assetId === 'string' && assetId !== '') {
        void request('clipboard.copyImageBlock', { id: assetId, blocks: encoded });
      }
      if (cut) {
        cutting = true;
        window.setTimeout(() => {
          cutting = false;
        }, 0);
      }
    };

    const caretAnchor = (): InsertAnchor => {
      const block = editor.getTextCursorPosition().block as unknown as EditorBlock;
      return isEmptyParagraph(block) ? { replace: block.id } : { after: block.id };
    };

    const paste = (event: ClipboardEvent, anchor?: InsertAnchor): boolean => {
      const caret = editor.getTextCursorPosition().block;
      let tableCell: PasteTarget['tableCell'] = null;
      if (!anchor && caret.type === 'table') {
        const cell = (window.getSelection()?.anchorNode?.parentElement ?? null)?.closest('td, th');
        const row = cell?.parentElement as HTMLTableRowElement | null;
        if (cell && row) {
          tableCell = {
            tableId: caret.id,
            row: row.rowIndex,
            column: (cell as HTMLTableCellElement).cellIndex,
          };
        }
      }
      return handlePaste(event, {
        ...insertContext,
        workspaceId: getWorkspace()?.workspaceId,
        anchor: anchor ?? caretAnchor(),
        tableCell,
        onInserted: (ids) => {
          if (anchor) selection.selectIds(ids.filter((id) => editor.getBlock(id)));
        },
        onLinkPasted: (blockId, url, cell) => {
          // Under the caret, once the link is in the document.
          window.requestAnimationFrame(() => {
            const range = window.getSelection()?.rangeCount
              ? window.getSelection()!.getRangeAt(0)
              : null;
            const rect = range?.getBoundingClientRect();
            if (!rect) return;
            setPastedLink({ blockId, url, cell, at: { x: rect.left, y: rect.bottom + 6 } });
          });
        },
      });
    };
    pasteRef.current = paste;

    /**
     * Ctrl+D and Duplicate: copies with new IDs, each run of neighbouring blocks after itself (last
     * run first, so no copy lands inside a run still to be copied). The copies are selected.
     */
    const duplicate = async (ids: string[]) => {
      const runs = siblingRuns(editor, ids).reverse();
      const holdsPages = runs.some((run) =>
        run.some((id) => {
          const block = editor.getBlock(id) as unknown as EditorBlock | undefined;
          return !!block && subtreeBlocks(block).some((b) => travelsById(b.type));
        }),
      );
      const inserted: string[] = [];
      if (holdsPages) {
        // Pages are copied by the worker, one run after another.
        for (const run of runs) inserted.unshift(...(await duplicateRun(run)));
      } else {
        // Without pages each run's copy is inserted before its first await, so starting them all
        // inside one transaction makes one undo step (history merges only neighbouring changes).
        let pending: Promise<string[]>[] = [];
        editor.transact(() => {
          pending = runs.map((run) => duplicateRun(run));
        });
        for (const ids of await Promise.all(pending)) inserted.unshift(...ids);
      }
      if (selection.active) selection.selectIds(inserted.filter((id) => editor.getBlock(id)));
    };

    const duplicateRun = async (ids: string[]): Promise<string[]> => {
      const blocks = ids
        .map((id) => editor.getBlock(id) as unknown as EditorBlock | undefined)
        .filter((b): b is EditorBlock => !!b);
      if (blocks.length === 0) return [];
      // One page or database on its own: a copy right after it, titled "Title (n)" (§7.4).
      if (blocks.length === 1 && travelsById(blocks[0]!.type)) {
        try {
          await queue.flush();
          const { page, change } = await call('pages.duplicate', { id: blocks[0]!.id });
          await applyChange(change);
          bumpRevision();
          return [page.id];
        } catch (error) {
          notify({ message: errorMessage(error), tone: 'error' });
          return [];
        }
      }
      const prepared = preparePaste(fragmentFromEditorBlocks(blockTypes, blocks), ORDINARY_PASTE);
      const validated = validateFragment(blockTypes, prepared.blocks);
      if (!validated) return [];
      const sources = new Map([...prepared.idMap].map(([source, local]) => [local, source]));
      const result = await insertFragment(
        insertContext,
        validated.blocks,
        sources,
        { after: blocks.at(-1)!.id },
        'copy',
      );
      for (const message of result.pageErrors) notify({ message, tone: 'error' });
      return result.inserted;
    };

    /** Opens the topic picker under the first of these blocks (pages and databases have none). */
    const openTopics = (ids: string[], back: TopicPickerState['back']) => {
      const tagged = ids.filter((id) => {
        const block = editor.getBlock(id);
        return block !== undefined && 'topics' in block.props;
      });
      if (tagged.length === 0) {
        notify({ message: 'Give a page its topics from its title or its ⋯ menu.' });
        return;
      }
      const element = container.querySelector<HTMLElement>(
        `.bn-block-outer[data-id="${CSS.escape(tagged[0]!)}"] > .bn-block > .bn-block-content`,
      );
      const rect = (element ?? container).getBoundingClientRect();
      setTopicPicker({ ids: tagged, at: { x: rect.left, y: rect.bottom + 4 }, back });
    };

    // A press on a block's topic chip opens a menu of its topics' views, and Edit topics (the chip
    // is a style rule, so the press lands on the block's text: its box is measured).
    const onChipDown = (event: MouseEvent) => {
      if (event.button !== 0 || inIsland(event.target)) return;
      const inline = (event.target as Element | null)?.closest?.<HTMLElement>('.bn-inline-content');
      const content = inline?.closest<HTMLElement>('.bn-block-content[data-topics]');
      if (!inline || !content || !container.contains(content)) return;
      const chip = onTopicChip(inline, event.clientX, event.clientY);
      const id = content.closest<HTMLElement>('.bn-block-outer[data-id]')?.dataset.id;
      if (!chip || !id) return;
      event.preventDefault();
      event.stopPropagation();
      setChipMenu({ id, at: { x: chip.left, y: chip.bottom + 4 } });
    };
    container.addEventListener('mousedown', onChipDown, { capture: true });

    const selection = new BlockSelectionController(editor, pageId, container, {
      copy: copyBlocks,
      paste: (event, ids) => void paste(event, { after: ids.at(-1)! }),
      duplicate: (ids) => void duplicate(ids),
      topics: (ids) => openTopics(ids, selection.active ? 'selection' : 'text'),
      locked: lock.get,
    });
    // Drawn straight into the DOM: a box drag changes the selection every frame, and a React
    // render of the whole editor each time made the box lag behind the mouse.
    const tint = tintLayerRef.current ? new SelectionTint(container, tintLayerRef.current) : null;
    const showSelection = () => {
      const ids = selection.ids();
      if (ids.length > 0) container.dataset.blockSelection = ids.join(' ');
      else delete container.dataset.blockSelection;
      tint?.show(ids);
    };
    const unsubscribeSelection = selection.subscribe(showSelection);
    const unsubscribeTint = editor.onChange(() => tint?.redrawSoon());
    const scroller = scrollParent(container);
    const box = scroller
      ? new BoxSelection(editor, selection, scroller, container, styles.selectionBox!)
      : null;
    const targets = (blockId: string) =>
      selection.ids().includes(blockId) ? selection.ids() : [blockId];

    // A text selection that holds pages or databases is copied as blocks too: they travel by ID.
    const onTextClipboard = (event: ClipboardEvent) => {
      if (selection.active || !event.clipboardData || !editor.isFocused()) return;
      if (inIsland(event.target)) return;
      // A clicked block (an image) is a node selection, for which BlockNote reports no selection.
      const nodeSelected = 'node' in editor.prosemirrorState.selection;
      const spanned = (editor.getSelection()?.blocks ??
        (nodeSelected ? [editor.getTextCursorPosition().block] : [])) as unknown as EditorBlock[];
      // A clicked image is copied as a block too, so other apps get the picture (copyBlocks).
      const image = spanned.length === 1 && spanned[0]!.type === 'image';
      const byId = spanned.some((b) => subtreeBlocks(b).some((inner) => travelsById(inner.type)));
      if (!image && !byId) return;
      event.preventDefault();
      event.stopPropagation();
      const ids = spanned.map((b) => b.id);
      copyBlocks(ids, event.clipboardData, event.type === 'cut');
      if (event.type === 'cut') editor.removeBlocks(ids);
    };
    container.addEventListener('copy', onTextClipboard, { capture: true });
    container.addEventListener('cut', onTextClipboard, { capture: true });

    // Blocks are dragged by their handle with mouse events (`block-drag.ts`), so the wheel still
    // scrolls while dragging.
    const blockDrag = new BlockDrag(editor, selection, container, scroller, {
      preview: styles.dragPreview!,
      indicator: styles.dropIndicator!,
    });
    // Files dropped from outside are stored as assets and inserted after the block under the
    // pointer (§10), in one undo step.
    const onFileDragOver = (event: DragEvent) => {
      if (inIsland(event.target)) return;
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    };
    const onFileDrop = (event: DragEvent) => {
      if (inIsland(event.target)) return;
      const files = filesToStore(event.dataTransfer);
      if (files.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const under = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('.bn-block-outer[data-id]');
      const id = under && container.contains(under) ? under.dataset.id : undefined;
      const block = id ? (editor.getBlock(id) as unknown as EditorBlock | undefined) : undefined;
      const last = editor.document.at(-1) as unknown as EditorBlock | undefined;
      const target = block ?? last;
      if (!target) return;
      const anchor: InsertAnchor = isEmptyParagraph(target)
        ? { replace: target.id }
        : { after: target.id };
      void storeFiles(files, 'drop').then((stored) =>
        insertMediaBlocks(
          editor,
          stored.map((s) => mediaBlock(s)),
          anchor,
        ),
      );
    };
    container.addEventListener('dragover', onFileDragOver, { capture: true });
    container.addEventListener('drop', onFileDrop, { capture: true });

    // A page dragged from the sidebar onto a Journal week becomes a mention of it (§14.3), after
    // the block under the pointer (at the end of the day under it), or instead of an empty line.
    const onPageDragOver = (event: DragEvent) => {
      if (!pageFree || inIsland(event.target)) return;
      if (!event.dataTransfer?.types.includes(PAGE_DRAG_TYPE)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'link';
    };
    const onPageDrop = (event: DragEvent) => {
      if (!pageFree || inIsland(event.target)) return;
      const targetId = event.dataTransfer?.getData(PAGE_DRAG_TYPE);
      if (!targetId) return;
      event.preventDefault();
      event.stopPropagation();
      const target = blockAt(event.clientX, event.clientY);
      if (!target) return;
      const anchor: InsertAnchor = isEmptyParagraph(target)
        ? { replace: target.id }
        : { after: target.id };
      const mention = {
        id: newId(),
        type: 'paragraph',
        props: {},
        content: [{ type: 'mention', targetId }],
        children: [],
      };
      void insertFragment(insertContext, [mention], new Map(), anchor, 'drop').then(
        ({ inserted }) => editor.setTextCursorPosition(inserted[0] ?? target.id, 'end'),
      );
    };
    /** The block under a point: a text block, else the last block of the day there, else the last. */
    const blockAt = (x: number, y: number): EditorBlock | undefined => {
      const element = document.elementFromPoint(x, y);
      const get = (id: string | undefined) =>
        id ? (editor.getBlock(id) as unknown as EditorBlock | undefined) : undefined;
      const under = element?.closest<HTMLElement>('.bn-block-outer[data-id]');
      if (under && container.contains(under)) return get(under.dataset.id);
      const day = element?.closest<HTMLElement>('[data-node-type="journalDay"][data-id]');
      const inDay =
        day && container.contains(day) ? get(day.dataset.id)?.children.at(-1) : undefined;
      return inDay ?? (editor.document.at(-1) as unknown as EditorBlock | undefined);
    };
    container.addEventListener('dragover', onPageDragOver, { capture: true });
    container.addEventListener('drop', onPageDrop, { capture: true });

    const handle: EditorHandle = {
      role,
      pageId,
      // A kept tab's view is taken out of the document while hidden (PLAN.md P13.2).
      shown: () => container.isConnected,
      applyChange,
      flush: () => queue.flush(),
      reveal,
      focus: () => editor.focus(),
      caretIn: (blockId) => {
        let block = editor.getBlock(blockId) as unknown as EditorBlock | undefined;
        while (block && block.children.length > 0) block = block.children.at(-1);
        if (!block) return;
        editor.focus();
        editor.setTextCursorPosition(block.id, 'end');
      },
      mentionLinks: () => mentionLinksOnPage(editor),
      hasFocus: () => container.contains(document.activeElement),
      readCollect: () => {
        if (selection.active) {
          return {
            ok: false,
            reason: 'Select text inside a block to collect it, not whole blocks.',
          };
        }
        return collectSelection(editor.prosemirrorState);
      },
      prepareCollect: (blockId) => {
        if (!tracker.savedKeys.has(blockId)) tracker.markDirty(blockId);
        return queue.flush();
      },
      restoreSelection: (from, to) => {
        const view = editor.prosemirrorView;
        if (!view) return;
        const size = view.state.doc.content.size;
        if (to <= size) {
          try {
            view.dispatch(
              view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)),
            );
          } catch {
            // The document changed under the card: the caret stays where it is.
          }
        }
        view.focus();
      },
    };
    primeStudyPage(pageId);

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
      async createDatabase(layout) {
        const current = editor.getTextCursorPosition().block as unknown as EditorBlock;
        if (!tracker.savedKeys.has(current.id)) tracker.markDirty(current.id);
        if (!(await queue.flush())) {
          notify({
            message: 'The page could not be saved, so no database was created.',
            tone: 'error',
          });
          return;
        }
        const parentId = editor.getParentBlock(current.id)?.id ?? pageId;
        try {
          const { change } = await call('databases.create', {
            id: newId(),
            parentId,
            position: { after: current.id },
            layout,
          });
          await applyChange(change);
          bumpRevision();
          if (isEmptyParagraph(current) && editor.getBlock(current.id)) {
            editor.removeBlocks([current.id]);
          }
        } catch (error) {
          notify({ message: errorMessage(error), tone: 'error' });
        }
      },
      async addAsset(kind) {
        const anchor = caretAnchor();
        const result = await request('assets.choose', { kind });
        if (!result.ok) {
          notify({ message: result.error.message, tone: 'error' });
          return;
        }
        if (!result.value) return;
        const block = mediaBlock(result.value, kind);
        if (kind === 'image' && block.type === 'file') {
          notify({
            message: 'That file is not an image the app can show; it was added as a file.',
          });
        }
        insertMediaBlocks(editor, [block], anchor);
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
        const ids = targets(blockId).filter((id) => {
          const block = editor.getBlock(id) as unknown as EditorBlock | undefined;
          return block !== undefined && canTurnInto(block);
        });
        for (const id of ids) await turnOneIntoPage(id);
      },
      turnInto(blockId: string, target: TurnIntoTarget) {
        turnInto(editor, targets(blockId), target);
      },
      duplicate,
      remove(blockId: string) {
        if (selection.ids().includes(blockId)) selection.deleteSelected();
        else deleteBlocks(editor, [blockId]);
      },
      setColor(blockId: string, kind: ColorKind, color: string) {
        const ids = targets(blockId);
        editor.transact(() => {
          for (const id of ids) {
            const block = editor.getBlock(id);
            if (block && kind in block.props) {
              editor.updateBlock(id, { props: { [kind]: color } } as never);
            }
          }
        });
      },
      targets,
      topics(blockId: string) {
        openTopics(targets(blockId), selection.active ? 'selection' : 'text');
      },
      async moveTo(block: EditorBlock) {
        const blocks = targets(block.id)
          .map((id) => editor.getBlock(id) as unknown as EditorBlock | undefined)
          .filter((b): b is EditorBlock => b !== undefined);
        const pages = blocks.filter((b) => b.type === 'page').map((b) => b.id);
        const choice = await pickPage({
          title: 'Move to',
          allowTopLevel: pages.length === blocks.length,
          exclude: new Set([pageId, ...pages]),
        });
        if (!choice) return;
        const workspace = getWorkspace();
        const parentId = choice === 'top' ? workspace?.rootId : choice.id;
        if (!parentId) return;
        for (const b of blocks) if (!tracker.savedKeys.has(b.id)) tracker.markDirty(b.id);
        if (!(await queue.flush())) {
          notify({ message: 'The page could not be saved; try again.', tone: 'error' });
          return;
        }
        try {
          const change =
            blocks.length === 1
              ? (await call('blocks.move', { id: blocks[0]!.id, parentId })).change
              : await call('blocks.moveMany', { ids: blocks.map((b) => b.id), parentId });
          await applyChangeEverywhere(change);
          bumpRevision();
          const where = choice === 'top' ? 'the top level' : choice.title || 'Untitled';
          notify({
            message:
              blocks.length === 1
                ? `Moved to ${where}.`
                : `Moved ${blocks.length} blocks to ${where}.`,
          });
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

    /** Turn into → Page for one block: same ID, its text becomes the title (the worker does it). */
    async function turnOneIntoPage(blockId: string) {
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
    }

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
      window.clearTimeout(revealTimer);
      unsubscribe();
      unguard();
      unsubscribeSelection();
      box?.dispose();
      blockDrag.dispose();
      unsubscribeTint?.();
      tint?.dispose();
      selection.dispose();
      container.removeEventListener('click', onClick);
      container.removeEventListener('mousedown', onChipDown, { capture: true });
      container.removeEventListener('copy', onTextClipboard, { capture: true });
      container.removeEventListener('cut', onTextClipboard, { capture: true });
      container.removeEventListener('dragover', onFileDragOver, { capture: true });
      container.removeEventListener('drop', onFileDrop, { capture: true });
      container.removeEventListener('dragover', onPageDragOver, { capture: true });
      container.removeEventListener('drop', onPageDrop, { capture: true });
      unregisterFlush();
      unregisterEditor();
      reportRetry(statusKey, null);
      commandsRef.current = null;
      if (pasteRef.current === paste) pasteRef.current = null;
      if (queueRef.current === queue) queueRef.current = null;
      // Leaving the page saves what is pending, then the queue stops.
      void queue.flush().finally(() => {
        queue.dispose();
        removeStatus(statusKey);
      });
    };
  }, [editor, pageId, rows, role, initialReveal, inJournal, pageFree, lock]);

  /** Gives a topic to every block the picker is open on, or takes it away: one undo step. */
  const setBlockTopic = (ids: readonly string[], topicId: string, on: boolean) => {
    editor.transact(() => {
      for (const id of ids) {
        const block = editor.getBlock(id);
        if (!block || !('topics' in block.props)) continue;
        const current = decodeTopicsProp((block.props as { topics?: unknown }).topics);
        const next = on
          ? current.includes(topicId)
            ? current
            : [...current, topicId]
          : current.filter((t) => t !== topicId);
        if (next.length === current.length && next.every((t, i) => t === current[i])) continue;
        editor.updateBlock(id, { props: { topics: encodeTopicsProp(next) } } as never);
      }
    });
    setTopicVersion((v) => v + 1);
  };
  const closeTopicPicker = () => {
    const back = topicPicker?.back;
    setTopicPicker(null);
    if (back === 'text') editor.focus();
    else containerRef.current?.focus({ preventScroll: true });
  };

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
      {
        title: 'Image',
        subtext: 'Add an image file; it is stored in the workspace',
        aliases: ['image', 'picture', 'photo', 'img'],
        group: 'Media',
        icon: <span aria-hidden="true">🖼</span>,
        onItemClick: () => void commands()?.addAsset('image'),
      },
      {
        title: 'File',
        subtext: 'Add any file; it is stored in the workspace',
        aliases: ['file', 'attachment', 'upload'],
        group: 'Media',
        icon: <span aria-hidden="true">📎</span>,
        onItemClick: () => void commands()?.addAsset('file'),
      },
      ...[2, 3, 4, 5].map((count): DefaultReactSuggestionItem => ({
        title: `${count} columns`,
        subtext: `Blocks side by side in ${count} columns`,
        aliases: ['columns', 'column', 'layout', `${count} columns`, `${count}col`],
        group: 'Layout',
        icon: <span aria-hidden="true">{'▥'}</span>,
        onItemClick: () => insertColumns(editor, count),
      })),
      {
        title: 'Table view',
        subtext: 'A database of pages shown as a table (not a simple table)',
        aliases: ['table view', 'database', 'db', 'inline database'],
        group: 'Database',
        icon: <Icon name="table" size={18} />,
        onItemClick: () => void commands()?.createDatabase('table'),
      },
      {
        title: 'List view',
        subtext: 'A database of pages shown as a list',
        aliases: ['list view', 'database', 'db'],
        group: 'Database',
        icon: <Icon name="list" size={18} />,
        onItemClick: () => void commands()?.createDatabase('list'),
      },
      {
        title: migration ? 'Turn migration paste off' : 'Turn migration paste on',
        subtext: 'Pasted blocks get stable IDs from their source, so separate pastes stay linked',
        aliases: ['migration', 'migrate', 'paste'],
        group: 'Paste',
        icon: <span aria-hidden="true">⇄</span>,
        onItemClick: () => setMigrationPaste(!migration),
      },
      ...(import.meta.env.DEV
        ? [
            {
              title: 'Capture next paste',
              subtext: 'Development: save the next paste as a sanitized clipboard sample',
              aliases: ['capture', 'clipboard', 'sample'],
              group: 'Development',
              icon: <span aria-hidden="true">⧉</span>,
              onItemClick: () => captureNextPaste(),
            },
          ]
        : []),
    ];
    // The Journal holds no pages or databases (§14.3).
    const allowed = pageFree ? own.filter((item) => !CREATES_PAGES.has(item.title)) : own;
    return filterSuggestionItems(
      [
        ...withMyNoteItems(editor, getDefaultReactSlashMenuItems(editor)).map((item) =>
          newBlockFromSlash(editor, item),
        ),
        ...allowed,
      ],
      query,
    );
  };

  // Menus are stable components: a re-render (the block selection changing) must not remount an
  // open menu. They reach the commands through the ref.
  const sideMenu = useMemo(() => {
    const DragMenu = () => (
      <DragHandleMenu>
        <TurnIntoMenu
          turnInto={(id, target) => commandsRef.current?.turnInto(id, target)}
          turnIntoPage={pageFree ? undefined : (id) => void commandsRef.current?.turnIntoPage(id)}
        />
        <BlockActionItem
          label="Unwrap columns"
          testId="block-unwrap-columns"
          when={(block) => editor.getParentBlock(block.id)?.type === 'column'}
          run={(block) => editor.isEditable && unwrapColumnsAround(editor, block.id)}
        />
        <BlockActionItem
          label="Duplicate"
          testId="block-duplicate"
          run={(block) =>
            void commandsRef.current?.duplicate(commandsRef.current.targets(block.id))
          }
        />
        <BlockActionItem
          label="Delete"
          testId="block-delete"
          run={(block) => commandsRef.current?.remove(block.id)}
        />
        <SelectionColorsItem
          setColor={(id, kind, color) => commandsRef.current?.setColor(id, kind, color)}
        />
        <BlockActionItem
          label="Topics…"
          testId="block-topics"
          when={(block) => 'topics' in block.props}
          run={(block) => commandsRef.current?.topics(block.id)}
        />
        <CopyLinkItem run={(id) => commandsRef.current?.copyLink(id)} />
        <BlockActionItem
          label="Move to…"
          testId="block-move-to"
          run={(block) => void commandsRef.current?.moveTo(block)}
        />
      </DragHandleMenu>
    );
    // A locked page's handle only selects its block and offers its link (§6.3).
    const LockedMenu = () => (
      <DragHandleMenu>
        <CopyLinkItem run={(id) => commandsRef.current?.copyLink(id)} />
      </DragHandleMenu>
    );
    return function MyNoteSideMenu() {
      // A Journal day has no handle: days are set up with the week and never moved (§14.3).
      const block = useMenuBlock();
      if (block?.type === 'journalDay') return null;
      if (locked) {
        return (
          <SideMenu>
            <DragHandleButton dragHandleMenu={LockedMenu} />
          </SideMenu>
        );
      }
      return <SideMenu dragHandleMenu={DragMenu} />;
    };
    // None changes while a menu is open (locking happens from the page menu), so the menu is
    // still made once per lock state.
  }, [editor, pageFree, locked]);
  const tableHandle = useMemo(
    () =>
      function MyNoteTableHandle(props: TableHandleProps) {
        return (
          <TableHandle
            {...props}
            tableHandleMenu={props.orientation === 'row' ? RowMenu : ColumnMenu}
          />
        );
      },
    [],
  );

  return (
    <div
      ref={containerRef}
      className={styles.editor}
      data-role={role}
      data-revealed={revealed ?? undefined}
      data-locked={locked || undefined}
      tabIndex={-1}
    >
      <div ref={tintLayerRef} className={styles.selectionTint} aria-hidden="true" />
      {chipRules && <style>{chipRules}</style>}
      {revealed && (
        <style>{`[data-role="${role}"] .bn-block-outer[data-id="${CSS.escape(revealed)}"] > .bn-block { background: var(--highlight); border-radius: 4px; }`}</style>
      )}
      {migration && (
        <div className={styles.migration} data-testid="migration-paste">
          Migration paste is on: pasted blocks keep stable IDs from their source.
          <button type="button" onClick={() => setMigrationPaste(false)}>
            Turn off
          </button>
        </div>
      )}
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
        tableHandles={false}
        // A locked page offers no formatting (§6.3); its text is still selected and copied.
        formattingToolbar={!locked}
      >
        {!locked && (
          <SuggestionMenuController
            triggerCharacter="/"
            getItems={getSlashItems}
            floatingUIOptions={suggestionMenuOptions}
          />
        )}
        <SideMenuController sideMenu={sideMenu} />
        {!locked && <TableHandlesController tableHandle={tableHandle} />}
      </BlockNoteView>
      <CodeBlockControls editor={editor} containerRef={containerRef} />
      <LinkContextMenu containerRef={containerRef} />
      {pastedLink && (
        <LinkMenu link={pastedLink} editor={editor} onClose={() => setPastedLink(null)} />
      )}
      {chipMenu && (
        <MenuPopup
          at={chipMenu.at}
          testId="topic-chip-menu"
          items={[
            ...topicOutline(currentTopics())
              .filter(({ topic }) =>
                decodeTopicsProp(
                  (editor.getBlock(chipMenu.id)?.props as { topics?: unknown } | undefined)?.topics,
                ).includes(topic.id),
              )
              .map(({ topic }) => ({
                label: `# ${topicLabel(currentTopics(), topic.id)}`,
                testId: 'topic-chip-open',
                run: () =>
                  nav.openJournal(
                    { mode: { kind: 'topic' as const, topicId: topic.id } },
                    'replace',
                  ),
              })),
            {
              label: 'Edit topics…',
              icon: 'hash' as const,
              hint: 'Ctrl+Shift+D',
              separated: true,
              testId: 'topic-chip-edit',
              run: () => setTopicPicker({ ids: [chipMenu.id], at: chipMenu.at, back: 'text' }),
            },
          ]}
          onClose={() => setChipMenu(null)}
        />
      )}
      {topicPicker && (
        <TopicPicker
          at={topicPicker.at}
          targets={topicPicker.ids
            .map((id) => editor.getBlock(id))
            .filter((block) => block !== undefined)
            .map((block) => decodeTopicsProp((block.props as { topics?: unknown }).topics))}
          onSet={(topicId, on) => setBlockTopic(topicPicker.ids, topicId, on)}
          onClose={closeTopicPicker}
        />
      )}
    </div>
  );
}

/**
 * BlockNote's items with MyNote's own block types beside their neighbours, in the same groups:
 * the callout after the quote, the equations after the code block.
 */
function withMyNoteItems(
  editor: MyNoteEditor,
  items: DefaultReactSuggestionItem[],
): DefaultReactSuggestionItem[] {
  const index = items.findIndex((item) => (item as { key?: string }).key === 'quote');
  const callout: DefaultReactSuggestionItem = {
    title: 'Callout',
    subtext: 'Make writing stand out, with an icon and blocks inside',
    aliases: ['callout', 'note', 'tip', 'info', 'warning', 'aside'],
    group: items[index]?.group ?? 'Basic blocks',
    icon: <span aria-hidden="true">{DEFAULT_CALLOUT_ICON}</span>,
    onItemClick: () => {
      insertOrUpdateBlockForSlashMenu(editor, { type: 'callout' } as never);
    },
  };
  const withCalloutItem = [...items.slice(0, index + 1), callout, ...items.slice(index + 1)];
  const code = withCalloutItem.findIndex((item) => (item as { key?: string }).key === 'code_block');
  const group = withCalloutItem[code]?.group ?? 'Basic blocks';
  const equations: DefaultReactSuggestionItem[] = [
    {
      title: 'Block equation',
      subtext: 'A centred formula written in TeX',
      aliases: ['equation', 'math', 'tex', 'latex', 'katex', 'formula', 'block equation'],
      group,
      icon: <span aria-hidden="true">∑</span>,
      onItemClick: () => {
        insertOrUpdateBlockForSlashMenu(editor, { type: 'equation' } as never);
        // After the slash command has settled (it may re-create the block with a new ID).
        requestAnimationFrame(() => openBlockEquation(editor));
      },
    },
    {
      title: 'Inline equation',
      subtext: 'A formula inside the line (Ctrl+Shift+E)',
      aliases: ['inline equation', 'inline math', 'equation', 'math', 'tex', 'latex'],
      group,
      icon: <span aria-hidden="true">√x</span>,
      onItemClick: () => {
        const view = editor.prosemirrorView;
        const tr = inlineEquationFromSelection(view.state);
        if (tr) view.dispatch(tr.scrollIntoView());
      },
    },
  ];
  return [...withCalloutItem.slice(0, code + 1), ...equations, ...withCalloutItem.slice(code + 1)];
}

/**
 * B9 (§3.1): a slash command on an empty line creates a new block with a new ID; Turn into keeps
 * the ID. BlockNote's items update an empty block in place, so the result is re-created with a
 * new ID in the same transaction (one undo step). On a non-empty line they insert a new block.
 */
function newBlockFromSlash(
  editor: MyNoteEditor,
  item: DefaultReactSuggestionItem,
): DefaultReactSuggestionItem {
  if ((item as { key?: string }).key === 'emoji') return item;
  return {
    ...item,
    onItemClick: () => {
      const before = editor.getTextCursorPosition().block as unknown as EditorBlock;
      const wasEmpty = isEmptyText(before);
      let replacement: string | null = null;
      editor.transact(() => {
        item.onItemClick();
        if (!wasEmpty) return;
        const after = editor.getBlock(before.id) as unknown as EditorBlock | undefined;
        if (!after) return;
        if (
          after.type === before.type &&
          JSON.stringify(after.props) === JSON.stringify(before.props)
        )
          return;
        const [created] = editor.replaceBlocks(
          [before.id],
          [
            {
              type: after.type,
              props: after.props,
              content: after.content,
              children: after.children,
            } as never,
          ],
        ).insertedBlocks;
        replacement = created?.id ?? null;
      });
      if (replacement) {
        const block = editor.getBlock(replacement) as unknown as EditorBlock | undefined;
        // Text blocks take the caret at the end, a table in its first cell.
        if (block && block.content !== undefined) {
          editor.setTextCursorPosition(replacement, block.type === 'table' ? 'start' : 'end');
        }
      }
    },
  };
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

const RowMenu = () => <MyTableHandleMenu orientation="row" />;
const ColumnMenu = () => <MyTableHandleMenu orientation="column" />;

/** Copy link to block (§9.1). */
function CopyLinkItem({ run }: { run(id: string): void }) {
  const block = useMenuBlock();
  if (!block) return null;
  return <MenuItem onClick={() => run(block.id)}>Copy link to block</MenuItem>;
}
