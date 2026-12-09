// Text blocks used as BlockNote ships them: paragraph, headings, list items, toggles (§7.4).
import { z } from 'zod';
import {
  colorSchema,
  richTextLinks,
  richTextSchema,
  richTextToMarkdown,
  richTextToPlain,
  type Color,
  type Inline,
} from '../inline';
import type { BlockTypeDefinition, Containment, EditorBlock } from '../registry';
import { decodeInline, encodeInline } from './inline-codec';

const ALIGNMENTS = ['center', 'right', 'justify'] as const;

/** Props every text block has. Defaults (`default` colors, left alignment) are not stored. */
export interface TextBlockProps {
  textColor?: Exclude<Color, 'default'>;
  backgroundColor?: Exclude<Color, 'default'>;
  textAlignment?: (typeof ALIGNMENTS)[number];
}

const nonDefault = colorSchema.exclude(['default']);

const textBlockShape = {
  textColor: nonDefault.optional(),
  backgroundColor: nonDefault.optional(),
  textAlignment: z.enum(ALIGNMENTS).optional(),
};

const TEXT_CONTENT_PROPS = ['textColor', 'backgroundColor', 'textAlignment'] as const;

function encodeTextProps(props: Record<string, unknown>): TextBlockProps {
  const out: Record<string, unknown> = {};
  for (const key of ['textColor', 'backgroundColor'] as const) {
    const value = props[key];
    if (typeof value === 'string' && value !== 'default') out[key] = value;
  }
  const alignment = props.textAlignment;
  if (typeof alignment === 'string' && alignment !== 'left') out.textAlignment = alignment;
  return out as TextBlockProps;
}

function decodeTextProps(props: TextBlockProps): Record<string, unknown> {
  return {
    textColor: props.textColor ?? 'default',
    backgroundColor: props.backgroundColor ?? 'default',
    textAlignment: props.textAlignment ?? 'left',
  };
}

interface TextTypeOptions<Extra extends object> {
  type: string;
  editorType: string;
  extra: z.ZodRawShape;
  contentProps: readonly (keyof Extra & string)[];
  matches?: (block: EditorBlock) => boolean;
  encodeExtra(props: Record<string, unknown>): Extra;
  decodeExtra(props: Extra): Record<string, unknown>;
  markdownPrefix(props: Extra): string;
  /** Children indent under the block in Markdown (list items) or follow it (headings). */
  indentChildren: boolean;
  /** Toggles may also hold pages (§6.5); other text blocks hold ordinary blocks. */
  canContain?: Containment;
}

function textType<Extra extends object>(
  options: TextTypeOptions<Extra>,
): BlockTypeDefinition<TextBlockProps & Extra, Inline[]> {
  return {
    type: options.type,
    version: 1,
    props: z.object({ ...textBlockShape, ...options.extra }).strict() as unknown as z.ZodType<
      TextBlockProps & Extra
    >,
    content: richTextSchema,
    contentProps: [...TEXT_CONTENT_PROPS, ...options.contentProps],
    text: ({ content }) => richTextToPlain(content ?? []),
    links: ({ content }) => richTextLinks(content ?? []),
    markdown: ({ props, content }, children) => {
      const line = options.markdownPrefix(props) + richTextToMarkdown(content ?? []);
      if (!children) return line;
      if (!options.indentChildren) return `${line}\n\n${children}`;
      const indented = children
        .split('\n')
        .map((l) => (l ? `    ${l}` : l))
        .join('\n');
      return `${line}\n${indented}`;
    },
    canContain: options.canContain ?? 'blocks',
    loadChildrenWithParent: true,
    editor: {
      editorType: options.editorType,
      ...(options.matches ? { matches: options.matches } : {}),
      encode: (block) => ({
        props: { ...encodeTextProps(block.props), ...options.encodeExtra(block.props) },
        content: encodeInline(block.content),
      }),
      decode: ({ props, content }) => ({
        props: { ...decodeTextProps(props), ...options.decodeExtra(props) },
        content: decodeInline(content ?? []),
      }),
    },
  };
}

const levelSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
type Level = 1 | 2 | 3;

function encodeLevel(value: unknown): Level {
  return value === 2 || value === 3 ? value : 1;
}

export const paragraph = textType<object>({
  type: 'paragraph',
  editorType: 'paragraph',
  extra: {},
  contentProps: [],
  encodeExtra: () => ({}),
  decodeExtra: () => ({}),
  markdownPrefix: () => '',
  indentChildren: true,
});

export const heading = textType<{ level: Level }>({
  type: 'heading',
  editorType: 'heading',
  extra: { level: levelSchema },
  contentProps: ['level'],
  matches: (block) => block.props.isToggleable !== true,
  encodeExtra: (props) => ({ level: encodeLevel(props.level) }),
  decodeExtra: (props) => ({ level: props.level, isToggleable: false }),
  markdownPrefix: (props) => `${'#'.repeat(props.level)} `,
  indentChildren: false,
});

/**
 * `open` is UI state: saved, but it never bumps `updated_at` (§6.8). BlockNote does not keep it
 * in the block, so the renderer adds it to `props` before encoding and applies it after decoding.
 */
export const toggleHeading = textType<{ level: Level; open?: true }>({
  type: 'toggleHeading',
  editorType: 'heading',
  extra: { level: levelSchema, open: z.literal(true).optional() },
  contentProps: ['level'],
  matches: (block) => block.props.isToggleable === true,
  encodeExtra: (props) => ({
    level: encodeLevel(props.level),
    ...(props.open === true ? { open: true as const } : {}),
  }),
  // BlockNote keeps open/closed outside the document; the renderer applies `open` itself.
  decodeExtra: (props) => ({ level: props.level, isToggleable: true }),
  markdownPrefix: (props) => `${'#'.repeat(props.level)} `,
  indentChildren: false,
  canContain: 'pages-and-blocks',
});

export const bulletListItem = textType<object>({
  type: 'bulletListItem',
  editorType: 'bulletListItem',
  extra: {},
  contentProps: [],
  encodeExtra: () => ({}),
  decodeExtra: () => ({}),
  markdownPrefix: () => '- ',
  indentChildren: true,
});

export const numberedListItem = textType<{ start?: number }>({
  type: 'numberedListItem',
  editorType: 'numberedListItem',
  extra: { start: z.number().int().min(0).max(1_000_000_000).optional() },
  contentProps: ['start'],
  encodeExtra: (props) =>
    typeof props.start === 'number' && Number.isInteger(props.start) ? { start: props.start } : {},
  decodeExtra: (props) => (props.start === undefined ? {} : { start: props.start }),
  markdownPrefix: (props) => `${props.start ?? 1}. `,
  indentChildren: true,
});

export const checkListItem = textType<{ checked: boolean }>({
  type: 'checkListItem',
  editorType: 'checkListItem',
  extra: { checked: z.boolean() },
  contentProps: ['checked'],
  encodeExtra: (props) => ({ checked: props.checked === true }),
  decodeExtra: (props) => ({ checked: props.checked }),
  markdownPrefix: (props) => (props.checked ? '- [x] ' : '- [ ] '),
  indentChildren: true,
});

/** BlockNote's quote (PLAN.md P11.4); like Notion's, it may hold blocks under it. */
export const quote = textType<object>({
  type: 'quote',
  editorType: 'quote',
  extra: {},
  contentProps: [],
  encodeExtra: () => ({}),
  decodeExtra: () => ({}),
  markdownPrefix: () => '> ',
  indentChildren: false,
});

/** A new callout's icon, as in Notion. */
export const DEFAULT_CALLOUT_ICON = '\u{1F4A1}';

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

/**
 * The icon a source names, if MyNote can show it: one emoji (sequences included, at most 32 code
 * units), `''` for none, or null for anything else (Notion's image icons, words, addresses).
 */
export function calloutIcon(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const icon = raw.trim();
  if (icon === '') return '';
  if (icon.length > 32 || /[\s/:.<>a-z]/i.test(icon)) return null;
  return EMOJI.test(icon) ? icon : null;
}

/**
 * MyNote's callout (PLAN.md P11.4): text beside an emoji in a coloured box, holding blocks under
 * it as Notion's does. `icon` is stored only when it is not the default; `''` means no icon.
 */
export const callout = textType<{ icon?: string }>({
  type: 'callout',
  editorType: 'callout',
  extra: {
    icon: z
      .string()
      .max(32)
      .refine((value) => calloutIcon(value) === value, { message: 'Not an emoji.' })
      .optional(),
  },
  contentProps: ['icon'],
  encodeExtra: (props) => {
    const icon = calloutIcon(props.icon) ?? DEFAULT_CALLOUT_ICON;
    return icon === DEFAULT_CALLOUT_ICON ? {} : { icon };
  },
  decodeExtra: (props) => ({ icon: props.icon ?? DEFAULT_CALLOUT_ICON }),
  markdownPrefix: (props) => {
    const icon = props.icon ?? DEFAULT_CALLOUT_ICON;
    return icon ? `> ${icon} ` : '> ';
  },
  indentChildren: false,
});

/** GitHub's Markdown alerts (`> [!NOTE]`) as callouts: an icon and a background each. */
export const MARKDOWN_ALERTS: Readonly<
  Record<string, { icon: string; backgroundColor: Exclude<Color, 'default'> }>
> = {
  note: { icon: 'ℹ️', backgroundColor: 'blue' },
  tip: { icon: DEFAULT_CALLOUT_ICON, backgroundColor: 'green' },
  important: { icon: '❗', backgroundColor: 'purple' },
  warning: { icon: '⚠️', backgroundColor: 'yellow' },
  caution: { icon: '\u{1F6D1}', backgroundColor: 'red' },
};

/** Callout props for a Markdown alert kind (`note`, `warning`, …); `{}` for an unknown kind. */
export function alertCalloutProps(kind: string): { icon?: string; backgroundColor?: Color } {
  const alert = MARKDOWN_ALERTS[kind.toLowerCase()];
  if (!alert) return {};
  return {
    ...(alert.icon === DEFAULT_CALLOUT_ICON ? {} : { icon: alert.icon }),
    backgroundColor: alert.backgroundColor,
  };
}

export const toggleListItem = textType<{ open?: true }>({
  type: 'toggleListItem',
  editorType: 'toggleListItem',
  extra: { open: z.literal(true).optional() },
  contentProps: [],
  encodeExtra: (props) => (props.open === true ? { open: true as const } : {}),
  decodeExtra: () => ({}),
  markdownPrefix: () => '- ',
  indentChildren: true,
  canContain: 'pages-and-blocks',
});
