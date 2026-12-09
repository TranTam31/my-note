// A block equation (PLAN.md P11.5): LaTeX source drawn with KaTeX in the editor. Stored like a code
// block's text, one unstyled run, so the source is the block's searchable text.
import { z } from 'zod';
import { MAX_EQUATION_LENGTH, richTextToPlain, type Inline } from '../inline';
import type { BlockTypeDefinition } from '../registry';
import { codeContent } from './code';
import { encodeInline } from './inline-codec';

export type EquationProps = Record<string, never>;

const contentSchema = z
  .array(
    z
      .object({
        type: z.literal('text'),
        text: z.string().max(MAX_EQUATION_LENGTH),
        styles: z.object({}).strict(),
      })
      .strict(),
  )
  .max(1) as unknown as z.ZodType<Inline[]>;

export const equation: BlockTypeDefinition<EquationProps, Inline[]> = {
  type: 'equation',
  version: 1,
  props: z.object({}).strict() as unknown as z.ZodType<EquationProps>,
  content: contentSchema,
  contentProps: [],
  text: ({ content }) => richTextToPlain(content ?? []),
  links: () => [],
  markdown: ({ content }) => `$$\n${richTextToPlain(content ?? []).trim()}\n$$`,
  canContain: 'none',
  loadChildrenWithParent: true,
  editor: {
    editorType: 'equation',
    encode: (block) => ({
      props: {},
      content: codeContent(richTextToPlain(encodeInline(block.content))),
    }),
    decode: ({ content }) => ({
      props: {},
      content: codeContent(richTextToPlain(content ?? [])),
    }),
  },
};
