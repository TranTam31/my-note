// BlockNote inline content ⇄ stored rich text.
import type { Inline, TextInline, TextStyles } from '../inline';

const FLAG_STYLES = ['bold', 'italic', 'underline', 'strike', 'code'] as const;
const COLOR_STYLES = ['textColor', 'backgroundColor'] as const;

interface EditorStyledText {
  type: 'text';
  text: string;
  styles: Record<string, unknown>;
}

export class UnsupportedContentError extends Error {}

function encodeStyles(styles: Record<string, unknown> | undefined): TextStyles {
  const out: Record<string, unknown> = {};
  for (const key of FLAG_STYLES) if (styles?.[key] === true) out[key] = true;
  for (const key of COLOR_STYLES) {
    const value = styles?.[key];
    if (typeof value === 'string' && value !== 'default') out[key] = value;
  }
  return out as TextStyles;
}

function encodeText(item: EditorStyledText): TextInline {
  return { type: 'text', text: item.text, styles: encodeStyles(item.styles) };
}

/** Editor inline content → stored rich text. */
export function encodeInline(content: unknown): Inline[] {
  if (content === undefined || content === null) return [];
  if (typeof content === 'string') return [{ type: 'text', text: content, styles: {} }];
  if (!Array.isArray(content)) throw new UnsupportedContentError('Inline content is not a list.');
  return content.map((item: unknown): Inline => {
    const node = item as { type?: unknown } & Record<string, unknown>;
    switch (node.type) {
      case 'text':
        return encodeText(node as unknown as EditorStyledText);
      case 'link': {
        const raw = node.content;
        const parts = typeof raw === 'string' ? [{ type: 'text', text: raw, styles: {} }] : raw;
        return {
          type: 'link',
          href: String(node.href),
          content: (parts as EditorStyledText[]).map(encodeText),
        };
      }
      case 'mention':
        return {
          type: 'mention',
          targetId: String((node.props as { targetId: unknown }).targetId),
        };
      case 'webMention': {
        // Editor props are strings with '' for "not set".
        const props = (node.props ?? {}) as Record<string, unknown>;
        const optional = (key: string) =>
          typeof props[key] === 'string' && props[key] !== '' ? { [key]: props[key] } : {};
        return {
          type: 'webMention',
          url: String(props.url ?? ''),
          title: String(props.title ?? ''),
          ...optional('author'),
          ...optional('provider'),
          ...optional('description'),
          ...optional('thumbnailAssetId'),
          ...optional('iconAssetId'),
        } as Inline;
      }
      case 'inlineEquation': {
        // Plain content: the editor gives the source as a string (or as text runs).
        const raw = node.content;
        const expression =
          typeof raw === 'string'
            ? raw
            : Array.isArray(raw)
              ? (raw as { text?: unknown }[]).map((part) => String(part.text ?? '')).join('')
              : '';
        return { type: 'equation', expression };
      }
      default:
        throw new UnsupportedContentError(`Unsupported inline content ${String(node.type)}.`);
    }
  });
}

/**
 * The editor's inline code mark excludes every other mark (links included), and text carrying
 * both makes the whole page fail to open. Notion and Markdown allow bold or linked code, so
 * stored text may have it: code wins over other styles, and a link wins over code.
 */
function decodeText(item: TextInline, inLink = false): EditorStyledText {
  const { code, ...rest } = item.styles;
  if (!code) return { type: 'text', text: item.text, styles: { ...rest } };
  return { type: 'text', text: item.text, styles: inLink ? rest : { code } };
}

/** Stored rich text → editor inline content. */
export function decodeInline(content: readonly Inline[]): unknown[] {
  return content.map((item) => {
    switch (item.type) {
      case 'text':
        return decodeText(item);
      case 'link':
        return {
          type: 'link',
          href: item.href,
          content: item.content.map((part) => decodeText(part, true)),
        };
      case 'mention':
        return { type: 'mention', props: { targetId: item.targetId } };
      case 'equation':
        return { type: 'inlineEquation', props: {}, content: item.expression };
      case 'webMention':
        return {
          type: 'webMention',
          props: {
            url: item.url,
            title: item.title,
            author: item.author ?? '',
            provider: item.provider ?? '',
            description: item.description ?? '',
            thumbnailAssetId: item.thumbnailAssetId ?? '',
            iconAssetId: item.iconAssetId ?? '',
          },
        };
    }
  });
}
