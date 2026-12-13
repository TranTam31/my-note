// Which links become web mentions (PLAN.md P11.11). Notion's export writes a link mention exactly
// like a pasted address (`<a href="X">X</a>`), so imports cannot tell them apart; the user turns
// almost every pasted link into a mention, so a link whose text is its own address is taken for
// one, and a link with words of its own stays a link. Pure: the store works on stored rich text,
// the editor on its own inline content, and both have links of the same shape. A table's cells
// hold rich text too: its content (the stored grid, or the editor's `tableContent`) is read and
// replaced cell by cell, keeping its shape.
import type { WebMentionInline } from './inline';
import type { LinkPreview } from './media';

interface LinkShape {
  type?: unknown;
  href?: unknown;
  content?: unknown;
}

function linkText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      const text = (part as { text?: unknown } | null)?.text;
      return typeof text === 'string' ? text : '';
    })
    .join('');
}

const withoutTrailingSlash = (text: string) => text.replace(/\/+$/, '');

/** Whether a link's text is its address: as written, decoded, or without a final slash. */
function isOwnAddress(text: string, href: string): boolean {
  const forms = [href];
  try {
    forms.push(decodeURI(href));
  } catch {
    // A malformed escape: the address as written is the only form.
  }
  const shown = withoutTrailingSlash(text);
  return forms.some((form) => withoutTrailingSlash(form) === shown);
}

/** The address of a bare web link (its text is its own address), else null. */
export function bareLinkAddress(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null;
  const link = item as LinkShape;
  if (link.type !== 'link' || typeof link.href !== 'string') return null;
  if (!/^https?:\/\/[^/\s]/i.test(link.href)) return null;
  const text = linkText(link.content).trim();
  return text !== '' && isOwnAddress(text, link.href) ? link.href : null;
}

/** A table's content: rows of cells, each rich text or `{ content: rich text }`. */
interface TableShape {
  rows: { cells: unknown[] }[];
}

function isTable(content: unknown): content is TableShape {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return false;
  const rows = (content as { rows?: unknown }).rows;
  return (
    Array.isArray(rows) &&
    rows.every((row) => Array.isArray((row as { cells?: unknown } | null)?.cells))
  );
}

/** A cell's rich text: the cell itself (the editor's short form) or its `content`. */
function cellText(cell: unknown): unknown {
  return Array.isArray(cell) ? cell : (cell as { content?: unknown } | null)?.content;
}

/** Addresses of the bare links in rich text or a table, in order, repeats included. */
export function bareLinkAddresses(content: unknown): string[] {
  if (isTable(content)) {
    return content.rows.flatMap((row) =>
      row.cells.flatMap((cell) => bareLinkAddresses(cellText(cell))),
    );
  }
  if (!Array.isArray(content)) return [];
  const out: string[] = [];
  for (const item of content) {
    const address = bareLinkAddress(item);
    if (address !== null) out.push(address);
  }
  return out;
}

/**
 * Rich text (or a table) with each bare link for which `mention` gives a replacement replaced by
 * it; null when nothing changed. Other links, text and inline content stay as they are.
 */
export function replaceBareLinks<T>(
  content: unknown,
  mention: (address: string) => T | undefined,
): { content: unknown; count: number } | null {
  if (isTable(content)) {
    let count = 0;
    const rows = content.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => {
        const replaced = replaceBareLinks(cellText(cell), mention);
        if (!replaced) return cell;
        count += replaced.count;
        return Array.isArray(cell)
          ? replaced.content
          : { ...(cell as object), content: replaced.content };
      }),
    }));
    return count > 0 ? { content: { ...content, rows }, count } : null;
  }
  if (!Array.isArray(content)) return null;
  let count = 0;
  const next = content.map((item: unknown) => {
    const address = bareLinkAddress(item);
    if (address === null) return item;
    const replacement = mention(address);
    if (replacement === undefined) return item;
    count += 1;
    return replacement;
  });
  return count > 0 ? { content: next, count } : null;
}

/** A stored web mention from a fetched preview: only the fields the preview has. */
export function webMentionFromPreview(preview: LinkPreview): WebMentionInline {
  const mention: WebMentionInline = { type: 'webMention', url: preview.url, title: preview.title };
  for (const key of [
    'author',
    'provider',
    'description',
    'thumbnailAssetId',
    'iconAssetId',
  ] as const) {
    const value = preview[key];
    if (value) mention[key] = value;
  }
  return mention;
}
