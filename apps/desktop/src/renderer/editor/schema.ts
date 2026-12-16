// The editor's block types: only those MyNote can store (ARCHITECTURE.md §7.3, §7.4).
// Video and audio blocks arrive with their model halves. Image and file are MyNote's
// own (stored assets, §6.9), not BlockNote's URL-based ones.
import {
  BlockNoteSchema,
  createCodeBlockSpec,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from '@blocknote/core';
import { calloutBlockSpec } from '../blocks/callout/CalloutBlock';
import { columnBlockSpec, columnListBlockSpec } from '../blocks/columns/ColumnBlocks';
import { databaseBlockSpec } from '../blocks/database/DatabaseBlock';
import { equationBlockSpec, inlineEquationSpec } from '../blocks/equation/EquationBlocks';
import { fallbackBlockSpec } from '../blocks/fallback/FallbackBlock';
import { journalDayBlockSpec } from '../blocks/journal/JournalDayBlock';
import {
  bookmarkBlockSpec,
  embedBlockSpec,
  fileBlockSpec,
  imageBlockSpec,
} from '../blocks/media/MediaBlocks';
import { webMentionSpec } from '../blocks/media/WebMention';
import { mentionSpec } from '../blocks/mention/Mention';
import { pageBlockSpec } from '../blocks/page/PageBlock';
import { supportedLanguages } from './code-highlighting';
import {
  blockWithoutSpellcheck,
  inlineWithoutSpellcheck,
  markWithoutSpellcheck,
} from './no-spellcheck';

/**
 * BlockNote's code block with one more prop, `wrap` (Notion's "Wrap code", on by default: long
 * lines fold). BlockNote builds the node's attributes from the config when the schema is created,
 * so the prop saves, undoes and copies like the language; turned off, it shows as
 * `data-wrap="false"` on the block content.
 */
function withWrapProp<T extends ReturnType<typeof createCodeBlockSpec>>(spec: T) {
  return {
    ...spec,
    config: {
      ...spec.config,
      propSchema: { ...spec.config.propSchema, wrap: { default: true as boolean } },
    },
  };
}

/**
 * Every block spec with the `topics` prop (§14.3): the topic IDs joined by spaces, empty for none.
 * Being a prop, it undoes, copies and splits with the block; BlockNote shows a non-empty value as
 * `data-topics` on the block's content, which the chips' style rules select (`topic-chips.ts`).
 * Pages and databases are placement only here: their topics are a page operation.
 */
function withTopicsProp<T extends Record<string, { config: { propSchema: object } }>>(specs: T): T {
  return Object.fromEntries(
    Object.entries(specs).map(([type, spec]) => [
      type,
      type === 'page' || type === 'database'
        ? spec
        : {
            ...spec,
            config: {
              ...spec.config,
              propSchema: { ...spec.config.propSchema, topics: { default: '' as string } },
            },
          },
    ]),
  ) as T;
}

export const schema = BlockNoteSchema.create({
  blockSpecs: withTopicsProp({
    paragraph: defaultBlockSpecs.paragraph,
    heading: createHeadingBlockSpec({ levels: [1, 2, 3] }),
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
    toggleListItem: defaultBlockSpecs.toggleListItem,
    quote: defaultBlockSpecs.quote,
    callout: calloutBlockSpec(),
    // Without BlockNote's `---` shortcut, which replaced the whole line: see divider-caret.ts.
    divider: { ...defaultBlockSpecs.divider, extensions: [] },
    // MyNote's languages; highlighting is the `codeHighlighter` extension (code-highlighting.ts).
    // Code and TeX are not prose: no spellcheck (PLAN.md P13.6).
    codeBlock: blockWithoutSpellcheck(
      withWrapProp(
        createCodeBlockSpec({
          supportedLanguages,
          defaultLanguage: 'text',
          indentLineWithTab: true,
        }),
      ),
    ),
    equation: blockWithoutSpellcheck(equationBlockSpec()),
    table: defaultBlockSpecs.table,
    columnList: columnListBlockSpec(),
    column: columnBlockSpec(),
    page: pageBlockSpec(),
    database: databaseBlockSpec(),
    fallback: fallbackBlockSpec(),
    image: imageBlockSpec(),
    file: fileBlockSpec(),
    bookmark: bookmarkBlockSpec(),
    embed: embedBlockSpec(),
    journalDay: journalDayBlockSpec(),
  }),
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    mention: mentionSpec,
    webMention: webMentionSpec,
    inlineEquation: inlineWithoutSpellcheck(inlineEquationSpec),
  },
  styleSpecs: {
    ...defaultStyleSpecs,
    code: markWithoutSpellcheck(defaultStyleSpecs.code),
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
