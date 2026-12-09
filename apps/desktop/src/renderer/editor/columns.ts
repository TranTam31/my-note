// Making and changing column layouts in the editor (PLAN.md P11.6–P11.7, ARCHITECTURE.md §7.4).
// BlockNote's layout blocks keep the structure valid: a column list with one column left dissolves
// into its blocks, and a column with no blocks goes away. Each command is one transaction, so one
// undo step reverts it.
import { createExtension } from '@blocknote/core';
import { allowsChild, blockTypes } from '@mynote/model';
import type { DropCursorOptions } from '@blocknote/core/extensions';
import { Plugin, PluginKey } from 'prosemirror-state';
import type { MyNoteEditor } from './schema';

type EditorView = MyNoteEditor['prosemirrorView'];

/** The most columns one row holds, as in Notion. */
export const MAX_COLUMNS = 5;

interface Block {
  id: string;
  type: string;
  props: Record<string, unknown>;
  content?: unknown;
  children: Block[];
}

const block = (editor: MyNoteEditor, id: string) =>
  editor.getBlock(id) as unknown as Block | undefined;
const parentOf = (editor: MyNoteEditor, id: string) =>
  editor.getParentBlock(id) as unknown as Block | undefined;

function isEmptyParagraph(b: Block): boolean {
  return (
    b.type === 'paragraph' &&
    b.children.length === 0 &&
    Array.isArray(b.content) &&
    b.content.length === 0
  );
}

/**
 * Slash menu "N columns": the empty line at the caret becomes N empty columns (any other line keeps
 * its text and gets them after it); the caret goes to the first column.
 */
export function insertColumns(editor: MyNoteEditor, count: number): void {
  const n = Math.min(MAX_COLUMNS, Math.max(2, Math.round(count)));
  const current = editor.getTextCursorPosition().block as unknown as Block;
  const list = {
    type: 'columnList',
    children: Array.from({ length: n }, () => ({
      type: 'column',
      children: [{ type: 'paragraph' }],
    })),
  } as never;
  let inserted: Block | undefined;
  editor.transact(() => {
    inserted = (isEmptyParagraph(current)
      ? editor.replaceBlocks([current.id], [list]).insertedBlocks
      : editor.insertBlocks([list], current.id, 'after'))[0] as unknown as Block | undefined;
  });
  const first = inserted?.children[0]?.children[0];
  if (first) editor.setTextCursorPosition(first.id, 'start');
}

/**
 * Ctrl+Shift+←/→ on selected blocks in a column: they move to the column on that side, at the same
 * place in it (or at its end). Nothing happens without a column there.
 */
export function moveToColumn(
  editor: MyNoteEditor,
  ids: readonly string[],
  direction: -1 | 1,
): boolean {
  if (ids.length === 0) return false;
  const column = parentOf(editor, ids[0]!);
  if (column?.type !== 'column') return false;
  const list = parentOf(editor, column.id);
  if (!list) return false;
  const index = list.children.findIndex((c) => c.id === column.id);
  const target = list.children[index + direction];
  if (!target) return false;
  const at = column.children.findIndex((b) => b.id === ids[0]);
  const moving = ids.map((id) => block(editor, id)).filter((b): b is Block => b !== undefined);
  editor.transact(() => {
    const before = target.children[at];
    editor.removeBlocks(ids as string[]);
    if (before) editor.insertBlocks(moving as never[], before.id, 'before');
    else editor.insertBlocks(moving as never[], target.children.at(-1)!.id, 'after');
  });
  return true;
}

/**
 * Block handle → Unwrap columns, on a block in a column: the column list around it gives way to
 * its blocks, one column after another.
 */
export function unwrapColumnsAround(editor: MyNoteEditor, blockId: string): void {
  let list = parentOf(editor, blockId);
  while (list && list.type !== 'columnList') list = parentOf(editor, list.id);
  if (!list) return;
  const blocks = list.children.flatMap((c) => c.children);
  const listId = list.id;
  editor.transact(() => {
    editor.replaceBlocks([listId], blocks as never[]);
  });
}

// ---------------------------------------------------------------------------------------------
// Dropping a dragged block beside another (Notion's way of making columns, P11.7).

type Side = 'left' | 'right';
type DropHook = NonNullable<NonNullable<DropCursorOptions['hooks']>['computeDropPosition']>;

interface SideDrop {
  targetId: string;
  /** Position before the target block, where the drop cursor is drawn. */
  pos: number;
  side: Side;
}

/** The IDs of the blocks being dragged from this editor, or null for any other drag. */
function draggedIds(editor: MyNoteEditor, view: EditorView): string[] | null {
  const slice = view.dragging?.slice;
  if (!slice || slice.openStart > 0) return null;
  const ids: string[] = [];
  slice.content.forEach((node) => {
    if (node.type.name === 'blockGroup') node.forEach((inner) => ids.push(String(inner.attrs.id)));
    else if (node.type.isInGroup('bnBlock')) ids.push(String(node.attrs.id));
  });
  if (ids.length === 0 || !ids.every((id) => block(editor, id))) return null;
  return ids;
}

/** Whether a column list may sit under this block (toggles, callouts, quotes, list items…). */
function holdsColumns(parent: Block): boolean {
  const definition = blockTypes.forEditorBlock(parent as never);
  const list = blockTypes.get('columnList');
  return !!definition && !!list && allowsChild(definition, list);
}

/**
 * The block a drag beside would make columns with: the block under the pointer, or the nearest
 * block around it that stands at the top of the page, directly in a column, or under a block that
 * may hold a column list (a toggle's child gets columns inside the toggle, as in Notion).
 */
function rowBlock(editor: MyNoteEditor, element: Element | null): HTMLElement | null {
  let outer = element?.closest<HTMLElement>('.bn-block-outer[data-id]') ?? null;
  while (outer) {
    const parent = parentOf(editor, outer.dataset.id!);
    if (!parent || parent.type === 'column' || holdsColumns(parent)) return outer;
    outer = outer.parentElement?.closest<HTMLElement>('.bn-block-outer[data-id]') ?? null;
  }
  return null;
}

function sideDrop(editor: MyNoteEditor, view: EditorView, event: DragEvent): SideDrop | null {
  const ids = draggedIds(editor, view);
  if (!ids) return null;
  const doc = view.dom.ownerDocument;
  const outer = rowBlock(editor, doc.elementFromPoint(event.clientX, event.clientY));
  if (!outer) return null;
  const rect = outer.getBoundingClientRect();
  const leftZone = Math.min(48, rect.width * 0.2);
  const rightZone = Math.min(120, rect.width * 0.3);
  const side: Side | null =
    event.clientX < rect.left + leftZone
      ? 'left'
      : event.clientX > rect.right - rightZone
        ? 'right'
        : null;
  if (!side) return null;
  const targetId = outer.dataset.id!;
  // Not beside itself or a block inside what is dragged, and no column list inside a column.
  const dragged = new Set(ids);
  for (let id: string | undefined = targetId; id; id = parentOf(editor, id)?.id) {
    if (dragged.has(id)) return null;
  }
  if (ids.some((id) => block(editor, id)?.type === 'columnList')) return null;
  const parent = parentOf(editor, targetId);
  if (parent?.type === 'column') {
    const list = parentOf(editor, parent.id);
    if (!list || list.children.length >= MAX_COLUMNS) return null;
  }
  const pos = view.posAtDOM(outer, 0) - 1;
  if (view.state.doc.nodeAt(pos)?.attrs.id !== targetId) return null;
  return { targetId, pos, side };
}

/** Puts the dragged blocks in a column beside the target, making a column list when needed. */
function dropBeside(editor: MyNoteEditor, ids: readonly string[], drop: SideDrop): void {
  const moving = ids.map((id) => block(editor, id)).filter((b): b is Block => b !== undefined);
  editor.transact(() => {
    editor.removeBlocks(ids as string[]);
    const target = block(editor, drop.targetId);
    if (!target) return;
    const parent = parentOf(editor, target.id);
    if (parent?.type === 'column') {
      editor.insertBlocks(
        [{ type: 'column', children: moving } as never],
        parent.id,
        drop.side === 'left' ? 'before' : 'after',
      );
      return;
    }
    const columns = [
      { type: 'column', children: [target] },
      { type: 'column', children: moving },
    ];
    if (drop.side === 'left') columns.reverse();
    editor.replaceBlocks([target.id], [{ type: 'columnList', children: columns } as never]);
  });
}

/** The drop cursor beside a block, for BlockNote's `dropCursor.hooks`. */
export const columnDropPosition: DropHook = (context) => {
  const drop = sideDrop(context.editor as MyNoteEditor, context.view, context.event);
  if (!drop) return context.defaultPosition;
  return {
    pos: drop.pos,
    orientation: drop.side === 'left' ? 'block-vertical-left' : 'block-vertical-right',
  };
};

export const columnDropExtension = createExtension(({ editor }) => ({
  key: 'mynoteColumnDrop',
  // Before BlockNote's drop handling, which would place the blocks above or below the target.
  runsBefore: ['dropCursor'],
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteColumnDrop'),
      props: {
        handleDrop: (view, event, _slice, moved) => {
          const mine = editor as unknown as MyNoteEditor;
          if (!moved || !view.editable) return false;
          const ids = draggedIds(mine, view);
          const drop = ids ? sideDrop(mine, view, event) : null;
          if (!ids || !drop) return false;
          event.preventDefault();
          dropBeside(mine, ids, drop);
          return true;
        },
      },
    }),
  ],
}));
