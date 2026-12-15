// A week's days stay whatever is edited (PLAN.md P14.1, ARCHITECTURE.md §14.3). A day is a
// BlockNote layout block, and BlockNote removes a layout block with its last child, and unwraps
// it when Backspace is pressed at the start of its first block (as it does for a column). Days
// are set up with the week and never go away from the editor:
// - Backspace at the start of a day's first block, and Delete at the end of its last block, do
//   nothing (they would move writing to another date or drop the day);
// - a day an edit removed anyway (its last block deleted, cut or dragged out) comes back with its
//   ID and date and one empty block, appended to the same transaction, so it is the same undo
//   step and the store never sees the day deleted;
// - days stay in date order below the week's own blocks (P14.3): a day moved (selected and
//   dragged, moved with the keyboard) goes back to its place, a block left between or after days
//   goes to the end of the day above it, and a week left without a block of its own above the
//   days gets an empty one. Days have no handle (`PageEditor`'s side menu), so this is the guard
//   behind it. A week stored out of order is put right the first time its editor is used.
import { createExtension } from '@blocknote/core';
import { newId } from '@mynote/model';
import { Fragment, type Node as PmNode } from 'prosemirror-model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state';

const DAY = 'journalDay';

interface DayAt {
  node: PmNode;
  pos: number;
}

/** Every day in the document, wherever it sits, by block ID. */
function daysOf(doc: PmNode): Map<string, DayAt> {
  const days = new Map<string, DayAt>();
  doc.descendants((node, pos) => {
    if (node.type.name === DAY) {
      days.set(String(node.attrs.id), { node, pos });
      return false;
    }
    // Days sit at the top level of a week's editor; nothing below a block's content holds one.
    return node.type.name === 'doc' || node.type.name === 'blockGroup' || node.isBlock;
  });
  return days;
}

/** The days removed by these transactions, with their old nodes. */
function removedDays(old: EditorState, state: EditorState): PmNode[] {
  const before = daysOf(old.doc);
  if (before.size === 0) return [];
  const after = daysOf(state.doc);
  return [...before.entries()].filter(([id]) => !after.has(id)).map(([, day]) => day.node);
}

/** A day like `day` (same ID and date) holding one empty paragraph. */
function emptyDay(state: EditorState, day: PmNode): PmNode {
  const { schema } = state;
  const block = schema.nodes.blockContainer!.create(
    { id: newId() },
    schema.nodes.paragraph!.create(),
  );
  return day.type.create(day.attrs, block);
}

/**
 * Puts removed days back among the top-level blocks: before the first day with a later date,
 * else after the last day, else at the end.
 */
export function restoreDays(old: EditorState, state: EditorState): Transaction | null {
  const removed = removedDays(old, state);
  if (removed.length === 0) return null;
  const tr = state.tr;
  const dateOf = (node: PmNode) => String(node.attrs.date);
  for (const day of removed.sort((a, b) => (dateOf(a) < dateOf(b) ? -1 : 1))) {
    const group = tr.doc.firstChild;
    if (!group || group.type.name !== 'blockGroup') return null;
    let insertAt = 1 + group.content.size;
    let lastDayEnd: number | null = null;
    let found = false;
    group.forEach((child, offset) => {
      if (found || child.type.name !== DAY) return;
      const pos = 1 + offset;
      if (dateOf(child) > dateOf(day)) {
        insertAt = pos;
        found = true;
        return;
      }
      lastDayEnd = pos + child.nodeSize;
    });
    if (!found && lastDayEnd !== null) insertAt = lastDayEnd;
    tr.insert(insertAt, emptyDay(state, day));
  }
  return tr;
}

/** An empty paragraph block. */
function emptyBlock(state: EditorState): PmNode {
  const { schema } = state;
  return schema.nodes.blockContainer!.create({ id: newId() }, schema.nodes.paragraph!.create());
}

/**
 * The week's top-level blocks in their place: its own blocks first, then the days by date, each
 * holding the blocks that sat after it; null when they already are. Only in a week's editor (one
 * that holds days).
 */
export function arrangeDays(state: EditorState): Transaction | null {
  const group = state.doc.firstChild;
  if (!group || group.type.name !== 'blockGroup') return null;
  const own: PmNode[] = [];
  const days: { node: PmNode; after: PmNode[] }[] = [];
  group.forEach((child) => {
    if (child.type.name === DAY) days.push({ node: child, after: [] });
    else if (days.length === 0) own.push(child);
    else days.at(-1)!.after.push(child);
  });
  if (days.length === 0) return null;
  const dateOf = (node: PmNode) => String(node.attrs.date);
  const sorted = [...days].sort((a, b) => (dateOf(a.node) < dateOf(b.node) ? -1 : 1));
  const moved = sorted.some((day, index) => day !== days[index]);
  const strays = days.some((day) => day.after.length > 0);
  if (!moved && !strays && own.length > 0) return null;

  const placedDays = sorted.map(({ node, after }) => {
    if (after.length === 0) return node;
    try {
      return node.type.createChecked(node.attrs, node.content.append(Fragment.from(after)));
    } catch {
      // A block a day may not hold stays the week's own.
      own.push(...after);
      return node;
    }
  });
  if (own.length === 0) own.push(emptyBlock(state));

  // Where the caret was, by its block, to put it back after the blocks move.
  const { $from, empty } = state.selection;
  let caret: { id: string; offset: number } | null = null;
  if (state.selection instanceof TextSelection && empty && $from.parent.isTextblock) {
    const container = $from.node($from.depth - 1);
    if (container.type.name === 'blockContainer') {
      caret = { id: String(container.attrs.id), offset: $from.parentOffset };
    }
  }
  const tr = state.tr.replaceWith(
    1,
    1 + group.content.size,
    Fragment.from([...own, ...placedDays]),
  );
  if (caret) {
    let at: number | null = null;
    tr.doc.descendants((node, pos) => {
      if (at !== null) return false;
      if (node.type.name === 'blockContainer' && node.attrs.id === caret.id) {
        const text = node.firstChild;
        if (text?.isTextblock) at = pos + 2 + Math.min(caret.offset, text.content.size);
        return false;
      }
      return true;
    });
    if (at !== null) tr.setSelection(TextSelection.create(tr.doc, at));
  }
  return tr;
}

/** The day around the selection's block, and whether that block is the day's first or last. */
function dayEdge(state: EditorState): { first: boolean; last: boolean } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name !== 'blockContainer') continue;
    const parent = $from.node(depth - 1);
    if (parent.type.name !== DAY) return null;
    const index = $from.index(depth - 1);
    return { first: index === 0, last: index === parent.childCount - 1 };
  }
  return null;
}

/** What the key handler reads of ProseMirror's view (`prosemirror-view` is not a direct dependency). */
interface View {
  state: EditorState;
}

function handleKeyDown(view: View, event: KeyboardEvent): boolean {
  if (event.key !== 'Backspace' && event.key !== 'Delete') return false;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
  const { state } = view;
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return false;
  const edge = dayEdge(state);
  if (!edge) return false;
  const { $from } = selection;
  // The caret must be in the block's own content, not in a nested child block.
  if (!$from.parent.isTextblock) return false;
  if (event.key === 'Backspace') {
    if (!edge.first || $from.parentOffset !== 0) return false;
    // The block's own content must be the day's first, at the top of its tree.
    return isTopBlockOfDay(state);
  }
  if (!edge.last || $from.parentOffset !== $from.parent.content.size) return false;
  return isTopBlockOfDay(state) && !hasChildren(state);
}

/** Whether the caret's block is a direct child of a day (not nested inside another block). */
function isTopBlockOfDay(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if ($from.node(depth).type.name === 'blockContainer') {
      return $from.node(depth - 1).type.name === DAY;
    }
  }
  return false;
}

/** Whether the caret's block has child blocks (Delete at its end goes into them). */
function hasChildren(state: EditorState): boolean {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'blockContainer') return node.childCount > 1;
  }
  return false;
}

export const journalDaysExtension = createExtension({
  key: 'mynoteJournalDays',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteJournalDays'),
      props: { handleKeyDown },
      appendTransaction: (transactions, old, state) => {
        const edited = transactions.some((tr) => tr.docChanged);
        const restored = edited ? restoreDays(old, state) : null;
        // The next round arranges what the restore put back.
        if (restored) return restored;
        const arranged = arrangeDays(state);
        // Put right on a selection change (a week stored out of order): not an undo step.
        if (arranged && !edited) arranged.setMeta('addToHistory', false);
        return arranged;
      },
    }),
  ],
});
