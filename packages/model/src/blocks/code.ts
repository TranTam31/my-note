// A code block (PLAN.md P11.3), BlockNote's own: plain text (no styles, no links), the language
// it was written in (kept from Notion and Markdown as given), and whether long lines wrap.
import { z } from 'zod';
import { richTextToPlain, type Inline } from '../inline';
import type { BlockTypeDefinition } from '../registry';
import { codeLanguageId } from './code-languages';
import { encodeInline } from './inline-codec';

export interface CodeBlockProps {
  /** As the source named it (`typescript`, `Plain Text`); absent for none. */
  language?: string;
  /**
   * `false`: long lines scroll instead of folding onto the next line. Absent: they fold, Notion's
   * default (a real export marked all 3,985 code blocks `code-wrap`, none set by hand).
   */
  wrap?: false;
}

const MAX_CODE_LENGTH = 1_000_000;

const contentSchema = z
  .array(
    z
      .object({
        type: z.literal('text'),
        text: z.string().max(MAX_CODE_LENGTH),
        styles: z.object({}).strict(),
      })
      .strict(),
  )
  .max(1) as unknown as z.ZodType<Inline[]>;

/** Stored code: one unstyled text run, or none when empty. */
export function codeContent(text: string): Inline[] {
  return text === '' ? [] : [{ type: 'text', text, styles: {} }];
}

/** The longest run of backticks in the code, so a Markdown fence can be longer. */
function fenceFor(code: string): string {
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  return '`'.repeat(Math.max(3, longest + 1));
}

export const codeBlock: BlockTypeDefinition<CodeBlockProps, Inline[]> = {
  type: 'codeBlock',
  version: 1,
  props: z
    .object({ language: z.string().min(1).max(100).optional(), wrap: z.literal(false).optional() })
    .strict() as z.ZodType<CodeBlockProps>,
  content: contentSchema,
  contentProps: ['language', 'wrap'],
  text: ({ content }) => richTextToPlain(content ?? []),
  links: () => [],
  markdown: ({ props, content }) => {
    const code = richTextToPlain(content ?? []);
    const fence = fenceFor(code);
    return `${fence}${props.language ?? ''}\n${code}\n${fence}`;
  },
  canContain: 'none',
  loadChildrenWithParent: true,
  editor: {
    editorType: 'codeBlock',
    encode: (block) => {
      const language = block.props.language;
      return {
        // Plain text is the editor's default and stored as no language.
        props: {
          ...(typeof language === 'string' && language !== '' && language !== 'text'
            ? { language }
            : {}),
          ...(block.props.wrap === false ? { wrap: false as const } : {}),
        },
        // The editor may split the text into several runs; code keeps only the characters.
        content: codeContent(richTextToPlain(encodeInline(block.content))),
      };
    },
    decode: ({ props, content }) => ({
      // The editor knows languages by id ("typescript"); the stored name stays as given.
      props: {
        language: props.language === undefined ? 'text' : codeLanguageId(props.language),
        wrap: props.wrap !== false,
      },
      content: codeContent(richTextToPlain(content ?? [])),
    }),
  },
};
