// Block selection in one editor (ARCHITECTURE.md §3.2, PLAN.md P4.1, P11.8). Escape selects the
// block at the caret as a block, a click on a block's handle selects that block, and Shift+click,
// Alt+Shift+click and a box dragged from empty space (`box-selection.ts`) select with the mouse.
// While blocks are selected the editor's container has the focus, so keys, copy, cut and paste
// come here instead of to ProseMirror. Keys pressed while an input method is composing (Telex,
// VNI) are never taken.
import { isToggleOpen } from '@blocknote/core';
import { SideMenuExtension, SuggestionMenu } from '@blocknote/core/extensions';
import type { EditorBlock } from '@mynote/model';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import {
  extend,
  isRun,
  normalize,
  rangeBetween,
  selectAll,
  selectedIds,
  single,
  step,
  toggleBlock,
  type BlockRange,
  type SelectionDoc,
} from './block-selection';
import { deleteBlocks, indentBlocks, moveBlocks, outdentBlocks } from '../block-commands';
import { moveToColumn } from '../columns';
import { isToggle, type MyNoteEditor } from '../schema';
import { inIsland } from '../../ui/islands';

export interface SelectionHandlers {
  copy(ids: string[], data: DataTransfer, cut: boolean): void;
  paste(event: ClipboardEvent, ids: string[]): void;
  duplicate(ids: string[]): void;
  /** Ctrl+Shift+D: the topic picker for these blocks (the selection, or the caret's block). */
  topics(ids: string[]): void;
  /** The page is locked (§6.3): blocks are selected and copied, never changed. */
  locked?(): boolean;
}

/**
 * The selected blocks (canonical, see `normalize`), with the block Shift+click and Shift+arrows
 * extend from (`anchor`) and the one they last reached (`head`).
 */
interface Selected {
  ids: string[];
  anchor: string;
  head: string;
}

export interface SelectOptions {
  /** Scroll the head block into view (keys do; the mouse already points at it). */
  scroll?: boolean;
}

export class BlockSelectionController {
  private state: Selected | null = null;
  private index: (Tree & { doc: unknown }) | null = null;
  /** The document `state.ids` was last made canonical against. */
  private checkedAgainst: unknown = null;
  /** A click on the handle that its mousedown already handled (Shift+click): no menu opens. */
  private swallowClick = false;
  private readonly listeners = new Set<() => void>();
  readonly doc: SelectionDoc;
  private readonly abort = new AbortController();

  constructor(
    private readonly editor: MyNoteEditor,
    readonly rootId: string,
    private readonly container: HTMLElement,
    private readonly handlers: SelectionHandlers,
  ) {
    // Read from the ProseMirror document, indexed once per document (BlockNote's getBlock builds
    // the whole subtree as blocks on every call, far too slow for a box drag redrawn each frame).
    this.doc = {
      childIds: (parentId) => this.tree().children.get(parentId) ?? [],
      parentId: (id) => this.tree().parent.get(id),
      isCollapsed: (id) => {
        if (!this.tree().parent.has(id)) return false;
        const block = editor.getBlock(id);
        return !!block && isToggle(block as never) && !isToggleOpen(block as never);
      },
      isLayout: (id) => this.tree().type.get(id) === 'column',
    };
    const signal = this.abort.signal;
    container.addEventListener('keydown', (e) => this.onKeyDown(e), { capture: true, signal });
    container.addEventListener('mousedown', (e) => this.onMouseDown(e), { capture: true, signal });
    container.addEventListener('click', (e) => this.onClick(e), { capture: true, signal });
    container.addEventListener('copy', (e) => this.onClipboard(e, false), {
      capture: true,
      signal,
    });
    container.addEventListener('cut', (e) => this.onClipboard(e, true), { capture: true, signal });
    container.addEventListener('paste', (e) => this.onPaste(e), { capture: true, signal });
    container.addEventListener('focusout', (e) => this.onFocusOut(e), { signal });
    // A menu that closed may leave the focus nowhere (its handle went away): keys still apply.
    window.addEventListener(
      'keydown',
      (e) => {
        // A kept tab's hidden editor is out of the document (PLAN.md P13.2): keys are not its.
        if (!this.active || !this.container.isConnected || !focusIsLost(e.target)) return;
        this.container.focus({ preventScroll: true });
        this.onKeyDown(e);
      },
      { capture: true, signal },
    );
  }

  dispose(): void {
    this.abort.abort();
    this.listeners.clear();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The selected block IDs, in document order (empty when nothing is selected as blocks). */
  ids(): string[] {
    if (!this.state) return [];
    const doc = this.currentDoc();
    if (doc !== this.checkedAgainst) {
      // Edits may have removed or moved selected blocks.
      this.state.ids = normalize(this.doc, this.rootId, this.state.ids);
      this.checkedAgainst = doc;
    }
    return [...this.state.ids];
  }

  /** The editor's document; inside a transaction the view still holds the one before it. */
  private currentDoc(): ProseMirrorNode {
    return this.editor.prosemirrorView.state.doc;
  }

  /** Parents, children and block types by ID, built once per document. */
  private tree(): Tree {
    const doc = this.currentDoc();
    if (this.index?.doc !== doc) this.index = { ...indexBlocks(doc, this.rootId), doc };
    return this.index;
  }

  get active(): boolean {
    return this.ids().length > 0;
  }

  /** Selects a run of siblings as blocks; the container takes the focus. */
  select(range: BlockRange | null, options: SelectOptions = {}): void {
    if (!range) this.set([], options);
    else this.set(selectedIds(this.doc, range), options, range.anchor, range.head);
  }

  /** Selects any set of blocks (made canonical); the container takes the focus. */
  selectIds(ids: readonly string[], options: SelectOptions = {}): void {
    this.set(ids, options);
  }

  private set(
    ids: readonly string[],
    { scroll = true }: SelectOptions = {},
    anchor?: string,
    head?: string,
  ): void {
    const clean = normalize(this.doc, this.rootId, ids);
    this.checkedAgainst = this.currentDoc();
    const pick = (id: string | undefined, fallback: string) =>
      id !== undefined && clean.includes(id) ? id : fallback;
    this.state =
      clean.length === 0
        ? null
        : { ids: clean, anchor: pick(anchor, clean[0]!), head: pick(head, clean.at(-1)!) };
    if (this.state) {
      if (document.activeElement !== this.container && !focusInMenu()) {
        this.container.focus({ preventScroll: true });
      }
      if (scroll) {
        this.container
          .querySelector(`.bn-block-outer[data-id="${CSS.escape(this.state.head)}"]`)
          ?.scrollIntoView({ block: 'nearest' });
      }
    }
    for (const listener of [...this.listeners]) listener();
  }

  /** The run the keyboard extends: the selection when it is one run, else its head alone. */
  private keyboardRange(): BlockRange {
    const ids = this.ids();
    const { anchor, head } = this.state!;
    if (!isRun(this.doc, ids)) return single(head);
    const ends = [ids[0]!, ids.at(-1)!];
    if (ends.includes(anchor) && ends.includes(head) && (anchor !== head || ids.length === 1)) {
      return { anchor, head };
    }
    return { anchor: ends[0]!, head: ends[1]! };
  }

  /**
   * Ctrl+/: the handle menu of the first selected block, acting on the whole selection. BlockNote
   * draws the handle beside the block under the mouse, so it is moved beside that block first.
   */
  private openMenu(): void {
    const first = this.ids()[0];
    const block = first ? this.editor.getBlock(first) : undefined;
    const element = first
      ? this.container.querySelector(`.bn-block-outer[data-id="${CSS.escape(first)}"]`)
      : null;
    const sideMenu = this.editor.getExtension(SideMenuExtension);
    if (!block || !element || !sideMenu) return;
    sideMenu.store.setState({
      show: true,
      referencePos: element.getBoundingClientRect(),
      block,
    } as never);
    window.requestAnimationFrame(() => {
      this.container.querySelector<HTMLElement>('.bn-side-menu [draggable="true"]')?.click();
    });
  }

  /** Back to editing: the caret at the end of the head block (or where the user clicked). */
  private edit(placeCaret: boolean): void {
    const head = this.state?.head;
    this.select(null);
    if (!placeCaret || !head) return;
    this.editor.focus();
    const block = this.editor.getBlock(head);
    if (block && (block as unknown as EditorBlock).content !== undefined) {
      this.editor.setTextCursorPosition(head, 'end');
    }
  }

  /** Escape while editing: the block at the caret, or the blocks a text selection spans. */
  private selectFromCaret(): void {
    const spanned = this.editor.getSelection()?.blocks ?? [];
    const first = spanned[0] ?? this.editor.getTextCursorPosition().block;
    const parent = this.doc.parentId(first.id);
    const siblings = spanned.filter((b) => this.doc.parentId(b.id) === parent);
    const last = siblings.at(-1) ?? first;
    this.select({ anchor: first.id, head: last.id });
  }

  /** The caret is in an inline equation's source, or a block equation's popup is open. */
  private editingEquationSource(): boolean {
    if (this.editor.prosemirrorState.selection.$from.parent.type.name === 'inlineEquation') {
      return true;
    }
    const popup = this.editor.getExtension('sourceBlockWithPreview') as
      { store: { state: { popupOpen?: string } } } | undefined;
    return popup?.store.state.popupOpen !== undefined;
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229 || inIsland(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    // Keys in an open block menu are the menu's (Escape closes it), even before it has the focus;
    // Delete and Backspace close it and delete the selected blocks, as in Notion.
    const target = event.target as HTMLElement | null;
    const menu =
      target?.closest?.<HTMLElement>('.bn-menu-dropdown') ??
      this.container.querySelector<HTMLElement>('.bn-menu-dropdown');
    const locked = this.handlers.locked?.() ?? false;
    if (menu) {
      if (
        !locked &&
        (event.key === 'Delete' || event.key === 'Backspace') &&
        !mod &&
        this.active &&
        !target?.closest?.('input, textarea')
      ) {
        event.preventDefault();
        event.stopPropagation();
        // Mantine closes its menu on Escape in the dropdown.
        menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        this.deleteSelected();
      }
      return;
    }
    if (!this.active) {
      if (mod && event.shiftKey && event.code === 'KeyD' && this.editor.isFocused() && !locked) {
        event.preventDefault();
        event.stopPropagation();
        this.handlers.topics([this.editor.getTextCursorPosition().block.id]);
        return;
      }
      if (mod && event.key === '/' && this.editor.isFocused()) {
        event.preventDefault();
        event.stopPropagation();
        this.selectFromCaret();
        this.openMenu();
        return;
      }
      // Escape selects the block, unless a menu (slash, mentions) is open and wants it, or it
      // closes an equation's source popup (BlockNote's preview extensions handle it then).
      if (
        event.key === 'Escape' &&
        !this.editingEquationSource() &&
        !event.shiftKey &&
        !mod &&
        !this.editor.getExtension(SuggestionMenu)?.shown()
      ) {
        if (!this.editor.isFocused()) return;
        event.preventDefault();
        event.stopPropagation();
        this.selectFromCaret();
      }
      return;
    }
    const ids = this.ids();
    const take = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    const range = this.keyboardRange();
    // A locked page keeps moving and widening the selection, its menu, Select all and Copy; the
    // keys below that would change blocks or edit them do nothing (app-wide keys still pass).
    if (locked) {
      const key = event.key.toLowerCase();
      const arrow = event.key.startsWith('Arrow');
      const edits =
        (event.key === 'Enter' && !mod) ||
        (arrow && mod && event.shiftKey) ||
        (event.key === 'Tab' && !mod) ||
        ((event.key === 'Delete' || event.key === 'Backspace') && !mod) ||
        (mod && ['d', 'z', 'y'].includes(key)) ||
        (event.key.length === 1 && !mod);
      if (edits) {
        take();
        return;
      }
    }
    switch (true) {
      case event.key === 'Escape':
        take();
        this.select(null);
        return;
      case event.key === 'Enter' && !mod:
        take();
        this.edit(true);
        return;
      case (event.key === 'ArrowUp' || event.key === 'ArrowDown') && mod && event.shiftKey:
        take();
        moveBlocks(this.editor, ids, event.key === 'ArrowUp' ? -1 : 1);
        this.selectIds(ids);
        return;
      case (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && mod && event.shiftKey:
        take();
        moveToColumn(this.editor, ids, event.key === 'ArrowLeft' ? -1 : 1);
        this.selectIds(ids);
        return;
      case (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !mod: {
        take();
        const direction = event.key === 'ArrowUp' ? -1 : 1;
        if (event.shiftKey) {
          this.select(extend(this.doc, this.rootId, range, direction));
        } else {
          // From the first selected block up, from the last one down.
          const from = isRun(this.doc, ids) ? range : single(direction < 0 ? ids[0]! : ids.at(-1)!);
          this.select(step(this.doc, this.rootId, from, direction));
        }
        return;
      }
      case mod && event.key === '/':
        take();
        this.openMenu();
        return;
      case event.key === 'Tab' && !mod:
        take();
        if (event.shiftKey) outdentBlocks(this.editor, ids);
        else indentBlocks(this.editor, ids);
        this.selectIds(ids);
        return;
      case (event.key === 'Delete' || event.key === 'Backspace') && !mod: {
        take();
        this.deleteSelected();
        return;
      }
      case mod && event.key.toLowerCase() === 'a':
        take();
        this.select(selectAll(this.doc, this.rootId));
        return;
      case mod && event.shiftKey && event.code === 'KeyD':
        take();
        this.handlers.topics(ids);
        return;
      case mod && event.key.toLowerCase() === 'd':
        take();
        this.handlers.duplicate(ids);
        return;
      case mod && !event.shiftKey && event.key.toLowerCase() === 'z':
        take();
        this.editor.undo();
        this.set(this.state?.ids ?? []);
        return;
      case mod &&
        (event.key.toLowerCase() === 'y' || (event.shiftKey && event.key.toLowerCase() === 'z')):
        take();
        this.editor.redo();
        this.set(this.state?.ids ?? []);
        return;
      case mod && ['c', 'x', 'v'].includes(event.key.toLowerCase()):
        // Copy, cut and paste arrive as clipboard events.
        return;
      case event.key.length === 1 && !mod:
        // Typing does not replace selected blocks.
        take();
        return;
      default:
        return;
    }
  }

  /**
   * Delete, Backspace, cut and the menu's Delete: the selected blocks go and nothing stays
   * selected, as in Notion. The editor takes the focus back, so Ctrl+Z undoes it at once.
   */
  deleteSelected(): void {
    const ids = this.ids();
    if (ids.length === 0) return;
    deleteBlocks(this.editor, ids);
    this.select(null);
    this.editor.prosemirrorView.focus();
  }

  private onMouseDown(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    // BlockNote portals its menus into the editor: a press on one acts on the selection.
    if (target?.closest('.bn-menu-dropdown')) return;
    if (target?.closest('.bn-side-menu')) {
      this.onHandleMouseDown(event, target);
      return;
    }
    if (event.button === 0 && event.shiftKey && !inIsland(target)) {
      const outer = target?.closest<HTMLElement>('.bn-block-outer[data-id]');
      const id = outer && this.container.contains(outer) ? outer.dataset.id : undefined;
      if (id && (event.altKey || this.active)) {
        event.preventDefault();
        event.stopPropagation();
        this.pick(id, event.altKey);
        return;
      }
    }
    if (this.active) this.select(null);
  }

  /** Shift+click extends from the anchor to the block; Alt+Shift+click adds or removes it. */
  private pick(id: string, toggle: boolean): void {
    const anchor = this.state?.anchor;
    if (toggle) this.set(toggleBlock(this.doc, this.rootId, this.ids(), id), {}, anchor, id);
    else if (anchor) this.set(rangeBetween(this.doc, this.rootId, anchor, id), {}, anchor, id);
    else this.set([id]);
  }

  /**
   * The handle (⋮⋮): a press selects its block and the click opens its menu; on a selected block
   * the whole selection stays, so the menu and a drag act on all of it. With Shift or Alt+Shift it
   * extends or toggles the selection instead, and no menu opens.
   */
  private onHandleMouseDown(event: MouseEvent, target: HTMLElement): void {
    if (event.button !== 0 || !target.closest('[draggable="true"]')) return;
    const block = this.editor.getExtension(SideMenuExtension)?.store.state?.block;
    if (!block) return;
    if (event.shiftKey && (event.altKey || this.active)) {
      event.preventDefault();
      event.stopPropagation();
      this.swallowClick = true;
      this.pick(block.id, event.altKey);
      return;
    }
    if (!this.ids().includes(block.id)) this.set([block.id], { scroll: false });
  }

  private onClick(event: MouseEvent): void {
    if (!this.swallowClick) return;
    this.swallowClick = false;
    event.preventDefault();
    event.stopPropagation();
  }

  private onFocusOut(event: FocusEvent): void {
    if (!this.active) return;
    const next = event.relatedTarget as Node | null;
    // Menus portal outside the container; keep the selection while one is used.
    if (
      next &&
      (this.container.contains(next) || (next as HTMLElement).closest?.('.bn-menu-dropdown'))
    )
      return;
    if (next) this.select(null);
  }

  private onClipboard(event: ClipboardEvent, cut: boolean): void {
    if (!this.active || !event.clipboardData || inIsland(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    this.handlers.copy(this.ids(), event.clipboardData, cut);
    if (cut) this.deleteSelected();
  }

  private onPaste(event: ClipboardEvent): void {
    if (!this.active || inIsland(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    this.handlers.paste(event, this.ids());
  }
}

interface Tree {
  children: Map<string, string[]>;
  parent: Map<string, string>;
  type: Map<string, string>;
}

/**
 * Every block in the document: block containers by their content's type, and BlockNote's layout
 * blocks (column lists, columns), which hold their blocks directly.
 */
function indexBlocks(doc: ProseMirrorNode, rootId: string): Tree {
  const tree: Tree = { children: new Map([[rootId, []]]), parent: new Map(), type: new Map() };
  const walk = (node: ProseMirrorNode, parentId: string) => {
    node.forEach((child) => {
      if (child.type.isInGroup('blockContent')) return;
      if (!child.type.isInGroup('bnBlock')) {
        walk(child, parentId);
        return;
      }
      const id = String(child.attrs.id);
      tree.children.get(parentId)?.push(id);
      tree.children.set(id, []);
      tree.parent.set(id, parentId);
      tree.type.set(
        id,
        child.type.name === 'blockContainer'
          ? (child.firstChild?.type.name ?? '')
          : child.type.name,
      );
      walk(child, id);
    });
  };
  walk(doc, rootId);
  return tree;
}

function focusInMenu(): boolean {
  return !!(document.activeElement as HTMLElement | null)?.closest?.('.bn-menu-dropdown');
}

function focusIsLost(target: EventTarget | null): boolean {
  return target === null || target === document.body || target === document.documentElement;
}
