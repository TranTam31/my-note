// Notion export HTML → MyNote rich text (ARCHITECTURE.md §6.3, §11.2). Styles come from the tags
// Notion writes (strong, em, del, code, an underline span, `mark.highlight-*`); links to pages in
// the export become mentions, other web links stay links, and anything else keeps its text.
import {
  COLORS,
  MAX_EQUATION_LENGTH,
  parseWebUrl,
  type Color,
  type Inline,
  type TextInline,
  type TextStyles,
} from '@mynote/model';
import { classesOf, textOf, type HtmlElement, type HtmlNode } from './html';
import { normalizeNotionId } from '../notion-clipboard';

export interface InlineContext {
  /** The local ID of a page or block in this import, by Notion ID, or null when it is not in the export. */
  pageId(notionId: string): string | null;
  /** Called for a link to a Notion page outside the export (kept as its text). */
  unresolved(label: string): void;
}

const NON_DEFAULT = new Set<string>(COLORS.filter((c) => c !== 'default'));

/** `red` → text colour, `red_background` → background colour, as Notion names them. */
export function notionColor(
  name: string,
): Partial<Pick<TextStyles, 'textColor' | 'backgroundColor'>> {
  const background = name.endsWith('_background');
  const base = background ? name.slice(0, -'_background'.length) : name;
  if (!NON_DEFAULT.has(base)) return {};
  const color = base as Exclude<Color, 'default'>;
  return background ? { backgroundColor: color } : { textColor: color };
}

/** The Notion page ID a link points at: `data-notion-page-id`, or the 32-hex ID ending a file name. */
export function linkedNotionId(a: HtmlElement): { pageId: string | null; blockId: string | null } {
  const href = a.attrs.href ?? '';
  const hash = href.includes('#') ? href.slice(href.indexOf('#') + 1) : '';
  const blockId = normalizeNotionId(hash);
  const attr = normalizeNotionId(a.attrs['data-notion-page-id']);
  if (attr) return { pageId: attr, blockId };
  if (parseWebUrl(href)) {
    // A link to notion.so / notion.com names the page by the ID that ends its path.
    try {
      const url = new URL(href);
      if (/(^|\.)notion\.(so|site|com)$/.test(url.hostname)) {
        const match = /([0-9a-f]{32})$/i.exec(url.pathname);
        return { pageId: match ? normalizeNotionId(match[1]) : null, blockId };
      }
    } catch {
      // Not a URL after all.
    }
    return { pageId: null, blockId: null };
  }
  let path = href.split('#')[0]!.split('?')[0]!;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep it as written.
  }
  const match = /([0-9a-f]{32})\.html$/i.exec(path);
  return { pageId: match ? normalizeNotionId(match[1]) : null, blockId };
}

const sameStyles = (a: TextStyles, b: TextStyles) => {
  const ka = Object.keys(a);
  return (
    ka.length === Object.keys(b).length &&
    ka.every((k) => a[k as keyof TextStyles] === b[k as keyof TextStyles])
  );
};

function pushText(out: Inline[], text: string, styles: TextStyles): void {
  if (text === '') return;
  const last = out[out.length - 1];
  if (last?.type === 'text' && sameStyles(last.styles, styles)) last.text += text;
  else out.push({ type: 'text', text, styles: { ...styles } });
}

function stylesFor(element: HtmlElement, styles: TextStyles): TextStyles {
  const next: TextStyles = { ...styles };
  switch (element.tag) {
    case 'strong':
    case 'b':
      next.bold = true;
      break;
    case 'em':
    case 'i':
      next.italic = true;
      break;
    case 'del':
    case 's':
    case 'strike':
      next.strike = true;
      break;
    case 'u':
      next.underline = true;
      break;
    case 'code':
      next.code = true;
      break;
  }
  if (/border-bottom\s*:/.test(element.attrs.style ?? '')) next.underline = true;
  const highlight =
    element.attrs['data-notion-highlight'] ??
    classesOf(element)
      .find((c) => c.startsWith('highlight-'))
      ?.slice('highlight-'.length);
  if (highlight) Object.assign(next, notionColor(highlight));
  return next;
}

/** The rich text of an element's children (or of a list of nodes). */
export function inlineOf(nodes: readonly HtmlNode[], ctx: InlineContext): Inline[] {
  const out: Inline[] = [];
  const walk = (list: readonly HtmlNode[], styles: TextStyles, inLink: TextInline[] | null) => {
    for (const node of list) {
      if (typeof node === 'string') {
        if (inLink) {
          const holder: Inline[] = inLink;
          pushText(holder, node, styles);
        } else pushText(out, node, styles);
        continue;
      }
      const classes = classesOf(node);
      if (node.tag === 'br') {
        if (inLink) pushText(inLink as Inline[], '\n', styles);
        else pushText(out, '\n', styles);
        continue;
      }
      // Emoji and images inside mentions and text: the page's own icon is shown by MyNote.
      if (node.tag === 'img' || (node.tag === 'span' && classes.includes('icon'))) continue;
      if (node.attrs['data-notion-inline-equation'] !== undefined) {
        const tex = node.attrs['data-notion-inline-equation'].slice(0, MAX_EQUATION_LENGTH);
        // A link holds text only: an equation inside one keeps its source as code.
        if (inLink) pushText(inLink as Inline[], tex, { ...styles, code: true });
        else out.push({ type: 'equation', expression: tex });
        continue;
      }
      if (node.tag === 'a' && !inLink) {
        const label = textOf(node);
        const { pageId, blockId } = linkedNotionId(node);
        if (pageId) {
          // A link to a block (`#id`) points at the block when it is in the export.
          const local = (blockId ? ctx.pageId(blockId) : null) ?? ctx.pageId(pageId);
          if (local) {
            out.push({ type: 'mention', targetId: local });
            continue;
          }
          ctx.unresolved(label);
          walk(node.children, styles, null);
          continue;
        }
        const href = node.attrs.href ?? '';
        if (parseWebUrl(href)) {
          const content: TextInline[] = [];
          walk(node.children, stylesFor(node, styles), content);
          if (content.length > 0) out.push({ type: 'link', href, content });
          continue;
        }
        walk(node.children, styles, null);
        continue;
      }
      walk(node.children, stylesFor(node, styles), inLink);
    }
  };
  walk(nodes, {}, null);
  return out;
}
