// Inserting image and file blocks for stored assets (ARCHITECTURE.md §10): all of one paste, drop
// or pick in one transaction, so one undo step removes them.
import type { MediaBlock } from '../../blocks/media/assets';
import type { InsertAnchor } from './fragment-insert';
import type { MyNoteEditor } from '../schema';

/** Inserts the blocks at the anchor (or at the end when it is gone) and returns their IDs. */
export function insertMediaBlocks(
  editor: MyNoteEditor,
  blocks: readonly MediaBlock[],
  anchor: InsertAnchor,
): string[] {
  if (blocks.length === 0) return [];
  const partial = blocks.map((b) => ({ type: b.type, props: b.props })) as never[];
  let ids: string[] = [];
  editor.transact(() => {
    const ref =
      'replace' in anchor ? anchor.replace : 'after' in anchor ? anchor.after : anchor.before;
    if (!editor.getBlock(ref)) {
      const last = editor.document.at(-1);
      ids = last ? editor.insertBlocks(partial, last, 'after').map((b) => b.id) : [];
    } else if ('replace' in anchor) {
      ids = editor.replaceBlocks([ref], partial).insertedBlocks.map((b) => b.id);
    } else {
      ids = editor
        .insertBlocks(partial, ref, 'after' in anchor ? 'after' : 'before')
        .map((b) => b.id);
    }
  });
  return ids;
}
