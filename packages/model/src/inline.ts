// Rich text as stored in `blocks.content` (ARCHITECTURE.md §6.3). Independent of BlockNote:
// the codecs translate between this format and the editor's.
import { z } from 'zod';

export const COLORS = [
  'default',
  'gray',
  'brown',
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
] as const;
export type Color = (typeof COLORS)[number];
export const colorSchema = z.enum(COLORS);

/** Only styles that are set are stored; `false` and `default` are never written. */
export interface TextStyles {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  code?: true;
  textColor?: Exclude<Color, 'default'>;
  backgroundColor?: Exclude<Color, 'default'>;
}

export interface TextInline {
  type: 'text';
  text: string;
  styles: TextStyles;
}

/** A link wraps styled text only: a mention inside a link has no meaning. */
export interface LinkInline {
  type: 'link';
  href: string;
  content: TextInline[];
}

/** Link to a page or block by ID; the label is resolved when rendering (§6.3). */
export interface MentionInline {
  type: 'mention';
  targetId: string;
}

export interface WebMentionInline {
  type: 'webMention';
  url: string;
  title: string;
  author?: string;
  provider?: string;
  description?: string;
  thumbnailAssetId?: string;
  /** The site's icon (PLAN.md P11.11), stored as an asset like the thumbnail. */
  iconAssetId?: string;
}

/** An inline equation (PLAN.md P11.5): LaTeX source, drawn with KaTeX; its text is the source. */
export interface EquationInline {
  type: 'equation';
  expression: string;
}

export type Inline = TextInline | LinkInline | MentionInline | WebMentionInline | EquationInline;

const nonDefaultColor = z.enum(COLORS.filter((c) => c !== 'default') as [string, ...string[]]);

export const textStylesSchema = z
  .object({
    bold: z.literal(true).optional(),
    italic: z.literal(true).optional(),
    underline: z.literal(true).optional(),
    strike: z.literal(true).optional(),
    code: z.literal(true).optional(),
    textColor: nonDefaultColor.optional(),
    backgroundColor: nonDefaultColor.optional(),
  })
  .strict();

/** Generous limits: they stop runaway payloads, not real notes. */
export const MAX_TEXT_LENGTH = 1_000_000;
const MAX_URL_LENGTH = 8_192;

export const idSchema = z.uuid();

const textInlineSchema = z
  .object({
    type: z.literal('text'),
    text: z.string().max(MAX_TEXT_LENGTH),
    styles: textStylesSchema,
  })
  .strict();

const linkInlineSchema = z
  .object({
    type: z.literal('link'),
    href: z.string().min(1).max(MAX_URL_LENGTH),
    content: z.array(textInlineSchema).max(10_000),
  })
  .strict();

const mentionInlineSchema = z.object({ type: z.literal('mention'), targetId: idSchema }).strict();

const webMentionInlineSchema = z
  .object({
    type: z.literal('webMention'),
    url: z.string().min(1).max(MAX_URL_LENGTH),
    title: z.string().max(10_000),
    author: z.string().max(10_000).optional(),
    provider: z.string().max(10_000).optional(),
    description: z.string().max(10_000).optional(),
    thumbnailAssetId: idSchema.optional(),
    iconAssetId: idSchema.optional(),
  })
  .strict();

/** The longest equation source kept, inline or as a block. */
export const MAX_EQUATION_LENGTH = 100_000;

const equationInlineSchema = z
  .object({ type: z.literal('equation'), expression: z.string().max(MAX_EQUATION_LENGTH) })
  .strict();

export const inlineSchema: z.ZodType<Inline> = z.discriminatedUnion('type', [
  textInlineSchema,
  linkInlineSchema,
  mentionInlineSchema,
  webMentionInlineSchema,
  equationInlineSchema,
]) as z.ZodType<Inline>;

export const richTextSchema = z.array(inlineSchema).max(100_000);

/** Plain text of rich text, for search, labels and snippets. Mentions are resolved at render time. */
export function richTextToPlain(content: readonly Inline[]): string {
  let out = '';
  for (const item of content) {
    switch (item.type) {
      case 'text':
        out += item.text;
        break;
      case 'link':
        out += richTextToPlain(item.content);
        break;
      case 'webMention':
        out += item.title;
        break;
      case 'equation':
        out += item.expression;
        break;
      case 'mention':
        break;
    }
  }
  return out;
}

/** Block IDs mentioned in rich text, without duplicates, in order of appearance. */
export function richTextLinks(content: readonly Inline[]): string[] {
  const out = new Set<string>();
  for (const item of content) if (item.type === 'mention') out.add(item.targetId);
  return [...out];
}

const MARKDOWN_SPECIAL = /[\\`*_[\]<>#|~]/g;

/** Markdown for rich text. Mentions render as `mynote:` block references; labels are resolved later. */
export function richTextToMarkdown(content: readonly Inline[]): string {
  return content
    .map((item) => {
      switch (item.type) {
        case 'text':
          return styledMarkdown(item);
        case 'link':
          return `[${richTextToMarkdown(item.content)}](${item.href})`;
        case 'mention':
          return `[[${item.targetId}]]`;
        case 'webMention':
          return `[${escapeMarkdown(item.title || item.url)}](${item.url})`;
        case 'equation':
          return item.expression.trim() === '' ? '' : `$${item.expression.trim()}$`;
      }
    })
    .join('');
}

function escapeMarkdown(text: string): string {
  return text.replace(MARKDOWN_SPECIAL, (c) => `\\${c}`);
}

function styledMarkdown(item: TextInline): string {
  if (item.text === '') return '';
  if (item.styles.code) return `\`${item.text.replace(/`/g, '\\`')}\``;
  let text = escapeMarkdown(item.text);
  // Markdown cannot put emphasis markers around surrounding whitespace.
  const lead = /^\s*/.exec(text)![0];
  const trail = /\s*$/.exec(text)![0];
  let core = text.slice(lead.length, text.length - trail.length);
  if (core === '') return text;
  if (item.styles.strike) core = `~~${core}~~`;
  if (item.styles.italic) core = `_${core}_`;
  if (item.styles.bold) core = `**${core}**`;
  text = lead + core + trail;
  return text;
}

/**
 * `text` in NFC with Vietnamese đ/Đ folded to d/D; FTS5 folds the other diacritics (§6.2). NFC
 * keeps decomposed text (pasted from some sources) in whole words: FTS5 splits words at a lone
 * combining mark.
 */
export function foldForSearch(text: string): string {
  return text.normalize('NFC').replace(/đ/g, 'd').replace(/Đ/g, 'D');
}

/**
 * Addresses a block is found by without showing them: the URL of every web mention in its content,
 * wherever the content keeps it (paragraphs, table cells), in order, without duplicates. A link
 * turned into a mention shows its title, but searching for the address still finds it.
 */
export function hiddenSearchTerms(content: unknown): string[] {
  const out = new Set<string>();
  const visit = (value: unknown, depth: number) => {
    if (depth > 32 || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    if (record.type === 'webMention' && typeof record.url === 'string' && record.url !== '') {
      out.add(record.url);
      return;
    }
    for (const item of Object.values(record)) visit(item, depth + 1);
  };
  visit(content, 0);
  return [...out];
}

/**
 * A block's `search_text` (§6.2): its text folded for search, then on a line of their own the
 * hidden terms of its content (`hiddenSearchTerms`) and those its type adds (`extra`: a term's
 * meaning).
 */
export function blockSearchText(
  text: string,
  content: unknown,
  extra: readonly string[] = [],
): string {
  const hidden = [...hiddenSearchTerms(content), ...extra.filter((term) => term !== '')];
  return foldForSearch(hidden.length === 0 ? text : `${text}\n${hidden.join('\n')}`);
}

/**
 * Version of `blockSearchText`; rows written under an older one are refreshed at open. 3: web
 * mentions' addresses. 4: a term's meaning (§14.6).
 */
export const SEARCH_TEXT_VERSION = 4;
