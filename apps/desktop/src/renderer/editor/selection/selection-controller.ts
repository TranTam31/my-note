// Block selection in one editor (ARCHITECTURE.md §3.2, PLAN.md P4.1). Escape selects the block at
// the caret as a block; while blocks are selected the editor's container has the focus, so keys,
// copy, cut and paste come here instead of to ProseMirror. Keys pressed while an input method is
// composing (Telex, VNI) are never taken.
import { isToggleOpen } from '@blocknote/core';
import { SuggestionMenu } from '@blocknote/core/extensions';
import type { EditorBlock } from '@mynote/model';
import {
  afterDelete,
  extend,
  selectAll,
  selectedIds,
  single,
  step,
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
}

export class BlockSelectionController {
  private range: BlockRange | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly doc: SelectionDoc;
  private readonly abort = new AbortController();

  constructor(
    private readonly editor: MyNoteEditor,
    private readonly rootId: string,
    private readonly container: HTMLElement,
    private readonly handlers: SelectionHandlers,
  ) {
    this.doc = {
      childIds: (parentId) => {
        if (parentId === rootId) return editor.document.map((b) => b.id);
        return editor.getBlock(parentId)?.children.map((b) => b.id) ?? [];
      },
      parentId: (id) =>
        editor.getBlock(id) ? (editor.getParentBlock(id)?.id ?? rootId) : undefined,
      isCollapsed: (id) => {
        const block = editor.getBlock(id);
        return !!block && isToggle(block as never) && !isToggleOpen(block as never);
      },
      isLayout: (id) => editor.getBlock(id)?.type === 'column',
    };
    const signal = this.abort.signal;
    container.addEventListener('keydown', (e) => this.onKeyDown(e), { capture: true, signal });
    container.addEventListener('mousedown', (e) => this.onMouseDown(e), { capture: true, signal });
    container.addEventListener('copy', (e) => this.onClipboard(e, false), {
      capture: true,
      signal,
    });
    container.addEventListener('cut', (e) => this.onClipboard(e, true), { capture: true, signal });
    container.addEventListener('paste', (e) => this.onPaste(e), { capture: true, signal });
    container.addEventListener('focusout', (e) => this.onFocusOut(e), { signal });
  }

  dispose(): void {
    this.abort.abort();
    this.listeners.clear();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The selected block IDs, in order (empty when nothing is selected as blocks). */
  ids(): string[] {
    return this.range ? selectedIds(this.doc, this.range) : [];
  }

  get active(): boolean {
    return this.ids().length > 0;
  }

  /** Selects blocks as blocks; the container takes the focus. */
  select(range: BlockRange | null): void {
    this.range = range && selectedIds(this.doc, range).length > 0 ? range : null;
    if (this.range) {
      if (document.activeElement !== this.container) this.container.focus({ preventScroll: true });
      this.container
        .querySelector(`.bn-block-outer[data-id="${this.range.head}"]`)
        ?.scrollIntoView({ block: 'nearest' });
    }
    for (const listener of [...this.listeners]) listener();
  }

  selectIds(ids: readonly string[]): void {
    if (ids.length === 0) this.select(null);
    else this.select({ anchor: ids[0]!, head: ids.at(-1)! });
  }

  /** Back to editing: the caret at the end of the head block (or where the user clicked). */
  private edit(placeCaret: boolean): void {
    const head = this.range?.head;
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
    if (!this.active) {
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
    const range = this.range!;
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
      case (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !mod:
        take();
        this.select(
          (event.shiftKey ? extend : step)(
            this.doc,
            this.rootId,
            range,
            event.key === 'ArrowUp' ? -1 : 1,
          ),
        );
        return;
      case event.key === 'Tab' && !mod:
        take();
        if (event.shiftKey) outdentBlocks(this.editor, ids);
        else indentBlocks(this.editor, ids);
        this.selectIds(ids);
        return;
      case (event.key === 'Delete' || event.key === 'Backspace') && !mod: {
        take();
        const next = afterDelete(this.doc, this.rootId, ids);
        deleteBlocks(this.editor, ids);
        this.select(next ? single(next) : null);
        return;
      }
      case mod && event.key.toLowerCase() === 'a':
        take();
        this.select(selectAll(this.doc, this.rootId));
        return;
      case mod && event.key.toLowerCase() === 'd':
        take();
        this.handlers.duplicate(ids);
        return;
      case mod && !event.shiftKey && event.key.toLowerCase() === 'z':
        take();
        this.editor.undo();
        this.select(this.range);
        return;
      case mod &&
        (event.key.toLowerCase() === 'y' || (event.shiftKey && event.key.toLowerCase() === 'z')):
        take();
        this.editor.redo();
        this.select(this.range);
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

  private onMouseDown(event: MouseEvent): void {
    if (!this.active) return;
    // A drag from the handle of a selected block keeps the selection; anything else ends it.
    if ((event.target as HTMLElement | null)?.closest('.bn-side-menu')) return;
    this.select(null);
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
    const ids = this.ids();
    this.handlers.copy(ids, event.clipboardData, cut);
    if (cut) {
      const next = afterDelete(this.doc, this.rootId, ids);
      deleteBlocks(this.editor, ids);
      this.select(next ? single(next) : null);
    }
  }

  private onPaste(event: ClipboardEvent): void {
    if (!this.active || inIsland(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    this.handlers.paste(event, this.ids());
  }
}
