// The editor's block types: only those MyNote can store (ARCHITECTURE.md §7.3, §7.4).
// Video and audio blocks arrive with their model halves. Image and file are MyNote's
// own (stored assets, §6.9), not BlockNote's URL-based ones.
import {
  BlockNoteSchema,
  createCodeBlockSpec,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
} from '@blocknote/core';
import { codeBlockOptions } from '@blocknote/code-block';
import { databaseBlockSpec } from '../blocks/database/DatabaseBlock';
import { fallbackBlockSpec } from '../blocks/fallback/FallbackBlock';
import {
  bookmarkBlockSpec,
  embedBlockSpec,
  fileBlockSpec,
  imageBlockSpec,
} from '../blocks/media/MediaBlocks';
import { webMentionSpec } from '../blocks/media/WebMention';
import { mentionSpec } from '../blocks/mention/Mention';
import { pageBlockSpec } from '../blocks/page/PageBlock';

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: createHeadingBlockSpec({ levels: [1, 2, 3] }),
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
    toggleListItem: defaultBlockSpecs.toggleListItem,
    quote: defaultBlockSpecs.quote,
    divider: defaultBlockSpecs.divider,
    // Languages and highlighting from BlockNote's code-block package (Shiki, bundled: offline).
    codeBlock: createCodeBlockSpec({
      ...codeBlockOptions,
      defaultLanguage: 'text',
      indentLineWithTab: true,
    }),
    table: defaultBlockSpecs.table,
    page: pageBlockSpec(),
    database: databaseBlockSpec(),
    fallback: fallbackBlockSpec(),
    image: imageBlockSpec(),
    file: fileBlockSpec(),
    bookmark: bookmarkBlockSpec(),
    embed: embedBlockSpec(),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    mention: mentionSpec,
    webMention: webMentionSpec,
  },
});

export type MyNoteEditor = typeof schema.BlockNoteEditor;

/** Stored types whose open/closed state is UI state kept by BlockNote outside the block. */
export function isToggle(block: { type: string; props: Record<string, unknown> }): boolean {
  return (
    block.type === 'toggleListItem' ||
    (block.type === 'heading' && block.props.isToggleable === true)
  );
}
