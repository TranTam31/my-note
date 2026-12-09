// Commands on whole blocks (PLAN.md P4.1, P4.2): each one is a single editor transaction, so one
// undo step reverts it. Pages moved where pages may not go are put back out by the page
// containment plugin in the same step.
import type { EditorBlock } from '@mynote/model';
import type { MyNoteEditor } from './schema';

/** Turn into targets for text blocks (§2.1). `page` is handled by the worker (same ID). */
export const TURN_INTO = [
  { key: 'paragraph', label: 'Text', type: 'paragraph', props: {} },
  {
    key: 'heading1',
    label: 'Heading 1',
    type: 'heading',
    props: { level: 1, isToggleable: false },
  },
  {
    key: 'heading2',
    label: 'Heading 2',
    type: 'heading',
    props: { level: 2, isToggleable: false },
  },
  {
    key: 'heading3',
    label: 'Heading 3',
    type: 'heading',
    props: { level: 3, isToggleable: false },
  },
  { key: 'bullet', label: 'Bulleted list', type: 'bulletListItem', props: {} },
  { key: 'numbered', label: 'Numbered list', type: 'numberedListItem', props: {} },
  { key: 'todo', label: 'To-do list', type: 'checkListItem', props: {} },
  { key: 'toggle', label: 'Toggle list', type: 'toggleListItem', props: {} },
  { key: 'quote', label: 'Quote', type: 'quote', props: {} },
  { key: 'callout', label: 'Callout', type: 'callout', props: {} },
  {
    key: 'toggleHeading1',
    label: 'Toggle heading 1',
    type: 'heading',
    props: { level: 1, isToggleable: true },
  },
  {
    key: 'toggleHeading2',
    label: 'Toggle heading 2',
    type: 'heading',
    props: { level: 2, isToggleable: true },
  },
  {
    key: 'toggleHeading3',
    label: 'Toggle heading 3',
    type: 'heading',
    props: { level: 3, isToggleable: true },
  },
] as const;

export type TurnIntoTarget = (typeof TURN_INTO)[number];

/** Whether a block already is this target (shown as checked in the menu). */
export function isTarget(block: EditorBlock, target: TurnIntoTarget): boolean {
  if (block.type !== target.type) return false;
  if (target.type !== 'heading') return true;
  return (
    block.props.level === target.props.level &&
    (block.props.isToggleable === true) === target.props.isToggleable
  );
}

/**
 * Turn into: same ID, content and children; props the new type does not have are dropped by
 * BlockNote, shared ones (colors, alignment) stay.
 */
export function turnInto(
  editor: MyNoteEditor,
  ids: readonly string[],
  target: TurnIntoTarget,
): void {
  editor.transact(() => {
    for (const id of ids) {
      if (!editor.getBlock(id)) continue;
      editor.updateBlock(id, { type: target.type, props: target.props } as never);
    }
  });
}

export function deleteBlocks(editor: MyNoteEditor, ids: readonly string[]): void {
  const present = ids.filter((id) => editor.getBlock(id));
  if (present.length > 0) editor.removeBlocks(present);
}

function blocksOf(editor: MyNoteEditor, ids: readonly string[]): EditorBlock[] {
  return ids
    .map((id) => editor.getBlock(id) as unknown as EditorBlock | undefined)
    .filter((b): b is EditorBlock => b !== undefined);
}

function siblings(editor: MyNoteEditor, id: string): EditorBlock[] {
  const parent = editor.getParentBlock(id) as unknown as EditorBlock | undefined;
  return parent ? parent.children : (editor.document as unknown as EditorBlock[]);
}

/** Re-inserts blocks (with their IDs and subtrees) at a new place, in one transaction. */
function relocate(
  editor: MyNoteEditor,
  ids: readonly string[],
  place: (blocks: never[]) => void,
): void {
  const blocks = blocksOf(editor, ids);
  if (blocks.length === 0) return;
  editor.transact(() => {
    editor.removeBlocks(ids as string[]);
    place(blocks as never[]);
  });
}

/** Ctrl+Shift+↑/↓ on selected siblings: past the neighbor, or out of the parent at the edge. */
export function moveBlocks(
  editor: MyNoteEditor,
  ids: readonly string[],
  direction: -1 | 1,
): boolean {
  if (ids.length === 0) return false;
  const list = siblings(editor, ids[0]!);
  const first = list.findIndex((b) => b.id === ids[0]);
  const last = list.findIndex((b) => b.id === ids.at(-1));
  const neighbor = direction < 0 ? list[first - 1] : list[last + 1];
  if (neighbor) {
    relocate(editor, ids, (blocks) =>
      editor.insertBlocks(blocks, neighbor.id, direction < 0 ? 'before' : 'after'),
    );
    return true;
  }
  let parent = editor.getParentBlock(ids[0]!);
  // A column's blocks leave the whole column list; a column itself stays in its list.
  if (parent?.type === 'column') parent = editor.getParentBlock(parent.id);
  if (!parent || editor.getBlock(ids[0]!)?.type === 'column') return false;
  const anchor = parent.id;
  relocate(editor, ids, (blocks) =>
    editor.insertBlocks(blocks, anchor, direction < 0 ? 'before' : 'after'),
  );
  return true;
}

/** Tab on selected siblings: they become the last children of the block above. */
export function indentBlocks(editor: MyNoteEditor, ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  const list = siblings(editor, ids[0]!);
  const index = list.findIndex((b) => b.id === ids[0]);
  const target = list[index - 1];
  // Pages, tables, dividers, code and media hold no children; fallback boxes none in the editor.
  if (
    !target ||
    ![
      'paragraph',
      'heading',
      'bulletListItem',
      'numberedListItem',
      'checkListItem',
      'toggleListItem',
      'quote',
      'callout',
    ].includes(target.type)
  ) {
    return false;
  }
  relocate(editor, ids, (blocks) => {
    const last = target.children.at(-1);
    if (last) editor.insertBlocks(blocks, last.id, 'after');
    else editor.updateBlock(target.id, { children: blocks } as never);
  });
  return true;
}

/** Shift+Tab on selected siblings: they move out, right after their parent. */
export function outdentBlocks(editor: MyNoteEditor, ids: readonly string[]): boolean {
  if (ids.length === 0) return false;
  const parent = editor.getParentBlock(ids[0]!);
  // The blocks of a column (or the columns of a list) cannot move out of it this way.
  if (!parent || parent.type === 'column' || parent.type === 'columnList') return false;
  relocate(editor, ids, (blocks) => editor.insertBlocks(blocks, parent.id, 'after'));
  return true;
}
