// A week's days stay whatever is edited (PLAN.md P14.1, ARCHITECTURE.md §14.3). A day is a
// BlockNote layout block, and BlockNote removes a layout block with its last child, and unwraps
// it when Backspace is pressed at the start of its first block (as it does for a column). Days
// are set up with the week and never go away from the editor:
// - Backspace at the start of a day's first block, and Delete at the end of its last block, do
//   nothing (they would move writing to another date or drop the day);
// - a day an edit removed anyway (its last block deleted, cut or dragged out) comes back with its
//   ID and date and one empty block, appended to the same transaction, so it is the same undo
//   step and the store never sees the day deleted.
import { createExtension } from '@blocknote/core';
import { newId } from '@mynote/model';
import type { Node as PmNode } from 'prosemirror-model';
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
      appendTransaction: (transactions, old, state) =>
        transactions.some((tr) => tr.docChanged) ? restoreDays(old, state) : null,
    }),
  ],
});
