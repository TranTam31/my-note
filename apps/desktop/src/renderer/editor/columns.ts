// Making and changing column layouts in the editor (PLAN.md P11.6–P11.7, ARCHITECTURE.md §7.4).
// BlockNote's layout blocks keep the structure valid: a column list with one column left dissolves
// into its blocks, and a column with no blocks goes away. Each command is one transaction, so one
// undo step reverts it.
import { allowsChild, blockTypes } from '@mynote/model';
import { siblingRuns } from './block-commands';
import type { MyNoteEditor } from './schema';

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
 * place in it (or at its end). Nothing happens without a column there. Each run of neighbouring
 * blocks moves on its own, all in one undo step.
 */
export function moveToColumn(
  editor: MyNoteEditor,
  ids: readonly string[],
  direction: -1 | 1,
): boolean {
  const runs = siblingRuns(editor, ids);
  let moved = false;
  editor.transact(() => {
    for (const run of runs) moved = moveRunToColumn(editor, run, direction) || moved;
  });
  return moved;
}

function moveRunToColumn(editor: MyNoteEditor, ids: readonly string[], direction: -1 | 1): boolean {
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
  const before = target.children[at];
  const last = target.children.at(-1)!;
  editor.removeBlocks(ids as string[]);
  if (before) editor.insertBlocks(moving as never[], before.id, 'before');
  else editor.insertBlocks(moving as never[], last.id, 'after');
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
// Where dragged blocks land (PLAN.md P11.7, P11.8): above or below a block, or beside one, which
// makes columns (Notion's way). `block-drag.ts` follows the mouse and draws the place.

export type Drop =
  | { kind: 'beside'; targetId: string; side: 'left' | 'right'; rect: DOMRect }
  | { kind: 'line'; targetId: string; placement: 'before' | 'after'; rect: DOMRect };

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

const BLOCK_ELEMENT = '.bn-block-outer[data-id], [data-node-type="columnList"][data-id]';

/** Whether a block is one of the dragged blocks or inside one. */
function withinDragged(editor: MyNoteEditor, ids: readonly string[], id: string): boolean {
  const dragged = new Set(ids);
  for (let at: string | undefined = id; at; at = parentOf(editor, at)?.id) {
    if (dragged.has(at)) return true;
  }
  return false;
}

/**
 * Beside a block: the pointer near its left edge or right edge. Not beside a dragged block, no
 * column list inside a column, and no sixth column.
 */
function besideDrop(
  editor: MyNoteEditor,
  ids: readonly string[],
  under: Element | null,
  x: number,
): Drop | null {
  const outer = rowBlock(editor, under);
  if (!outer) return null;
  const rect = outer.getBoundingClientRect();
  const leftZone = Math.min(48, rect.width * 0.2);
  const rightZone = Math.min(120, rect.width * 0.3);
  const side = x < rect.left + leftZone ? 'left' : x > rect.right - rightZone ? 'right' : null;
  if (!side) return null;
  const targetId = outer.dataset.id!;
  if (withinDragged(editor, ids, targetId)) return null;
  if (ids.some((id) => block(editor, id)?.type === 'columnList')) return null;
  const parent = parentOf(editor, targetId);
  if (parent?.type === 'column') {
    const list = parentOf(editor, parent.id);
    if (!list || list.children.length >= MAX_COLUMNS) return null;
  }
  return { kind: 'beside', targetId, side, rect };
}

/** A block's element by ID in this editor. */
function elementOf(editor: MyNoteEditor, id: string): HTMLElement | null {
  const escaped = CSS.escape(id);
  return editor.prosemirrorView.dom.querySelector<HTMLElement>(
    `.bn-block-outer[data-id="${escaped}"], [data-node-type="columnList"][data-id="${escaped}"]`,
  );
}

/**
 * Where blocks dragged to (x, y) on the screen would land, or null where they cannot go: beside
 * the block under the pointer near its edges, else above or below it by which half of its own line
 * the pointer is in. Left or right of the text the block at that height counts; above the first
 * block or below the last, the page's first or last block.
 */
export function dropAt(
  editor: MyNoteEditor,
  ids: readonly string[],
  x: number,
  y: number,
): Drop | null {
  const view = editor.prosemirrorView;
  const area = view.dom.getBoundingClientRect();
  const inside = x >= area.left && x <= area.right;
  const under = view.dom.ownerDocument.elementFromPoint(inside ? x : area.left + area.width / 2, y);
  const beside = inside ? besideDrop(editor, ids, under, x) : null;
  if (beside) return beside;

  let target = under?.closest<HTMLElement>(BLOCK_ELEMENT) ?? null;
  if (target && !view.dom.contains(target)) target = null;
  if (!target) {
    // In a gap between top-level blocks, above the first or below the last.
    const top = (editor.document as unknown as Block[])
      .map((b) => elementOf(editor, b.id))
      .filter((e): e is HTMLElement => e !== null);
    target = top.find((e) => e.getBoundingClientRect().bottom >= y) ?? top.at(-1) ?? null;
  }
  if (!target) return null;
  const targetId = target.dataset.id!;
  if (withinDragged(editor, ids, targetId)) return null;
  if (
    parentOf(editor, targetId)?.type === 'column' &&
    ids.some((id) => block(editor, id)?.type === 'columnList')
  ) {
    return null;
  }
  const line =
    target.querySelector(':scope > .bn-block > .bn-block-content')?.getBoundingClientRect() ??
    target.getBoundingClientRect();
  const placement = y < line.top + line.height / 2 ? 'before' : 'after';
  return { kind: 'line', targetId, placement, rect: target.getBoundingClientRect() };
}

/** Moves the dragged blocks to where `dropAt` said, in document order, in one undo step. */
export function applyDrop(editor: MyNoteEditor, ids: readonly string[], drop: Drop): void {
  const moving = ids.map((id) => block(editor, id)).filter((b): b is Block => b !== undefined);
  if (moving.length === 0) return;
  editor.transact(() => {
    editor.removeBlocks(ids as string[]);
    const target = block(editor, drop.targetId);
    if (!target) return;
    if (drop.kind === 'line') {
      editor.insertBlocks(moving as never[], target.id, drop.placement);
      return;
    }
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
