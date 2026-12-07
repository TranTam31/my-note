// The editor's block types: only those MyNote can store (ARCHITECTURE.md §7.3, §7.4).
// Image, file, video, audio, code and quote blocks arrive with their model halves.
import { BlockNoteSchema, createHeadingBlockSpec, defaultBlockSpecs } from '@blocknote/core';

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: createHeadingBlockSpec({ levels: [1, 2, 3] }),
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
    toggleListItem: defaultBlockSpecs.toggleListItem,
    table: defaultBlockSpecs.table,
  },
});

/** Stored types whose open/closed state is UI state kept by BlockNote outside the block. */
export function isToggle(block: { type: string; props: Record<string, unknown> }): boolean {
  return (
    block.type === 'toggleListItem' ||
    (block.type === 'heading' && block.props.isToggleable === true)
  );
}
