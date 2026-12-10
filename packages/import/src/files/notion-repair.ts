// What a Notion export says about its blocks, for repairing an earlier import of it (PLAN.md
// P11.10, P11.12): the inline equations in each block's own text (an earlier importer stored them
// as inline code), the width of each image, the address of each embed (imported as plain text)
// and each page's built-in Notion icon (dropped). Blocks are named by their Notion ID, which the
// workspace kept as each imported block's origin; the store applies the facts.
import { imageWidth, parseWebUrl } from '@mynote/model';
import { normalizeNotionId } from '../notion-clipboard';
import {
  classesOf,
  findFirst,
  hasClass,
  HtmlLimitError,
  parseHtml,
  type HtmlElement,
} from './html';
import { figureSource, headerIcon } from './notion-export';
import type { ExportSource } from './plan';

/** What the export says about one block (the store's `NotionBlockFacts`). */
export interface NotionBlockFacts {
  sourceId: string;
  equations?: string[];
  imageWidth?: number;
  /** An embed's address (Google Docs, Sheets…), which an earlier importer kept as plain text. */
  webUrl?: string;
  /** The page's icon, for a page imported without one. */
  pageIcon?: string;
}

export interface NotionExportFacts {
  blocks: NotionBlockFacts[];
  /** HTML files read, and those left out (too large or not readable). */
  pages: number;
  skipped: number;
}

/** Facts from one page's markup. */
export function factsFromHtml(html: string): NotionBlockFacts[] {
  const found = new Map<string, NotionBlockFacts>();
  const fact = (id: string) => {
    let entry = found.get(id);
    if (!entry) found.set(id, (entry = { sourceId: id }));
    return entry;
  };
  const body = parseHtml(html).body;
  const article = findFirst(body, (e) => e.tag === 'article');
  const pageId = normalizeNotionId(article?.attrs.id);
  const header = article ? findFirst(article, (e) => e.tag === 'header') : undefined;
  const iconElement = header
    ? findFirst(header, (e) => hasClass(e, 'page-header-icon'))
    : undefined;
  const icon = iconElement ? headerIcon(iconElement).icon : undefined;
  if (pageId && icon) fact(pageId).pageIcon = icon;
  const walk = (element: HtmlElement, block: string | null, inLink: boolean) => {
    const own = normalizeNotionId(element.attrs.id);
    const here = own ?? block;
    if (own && element.tag === 'figure' && classesOf(element).includes('image')) {
      const img = findFirst(element, (e) => e.tag === 'img');
      const width = imageWidth(Number(/width:\s*([\d.]+)px/.exec(img?.attrs.style ?? '')?.[1]));
      if (width !== undefined) fact(own).imageWidth = width;
    }
    if (
      own &&
      element.tag === 'figure' &&
      classesOf(element).length === 0 &&
      !findFirst(element, (e) => e.tag === 'a')
    ) {
      const url = figureSource(element);
      if (parseWebUrl(url)) fact(own).webUrl = url;
    }
    const tex = element.attrs['data-notion-inline-equation'];
    // An equation inside a link stays code (a link holds text only), as the importer keeps it.
    if (tex !== undefined && here && !inLink) {
      (fact(here).equations ??= []).push(tex);
      return;
    }
    for (const child of element.children) {
      if (typeof child !== 'string') walk(child, here, inLink || element.tag === 'a');
    }
  };
  walk(body, null, false);
  return [...found.values()];
}

/** Reads every page of an export (in pieces: one file at a time). */
export async function readNotionExportFacts(source: ExportSource): Promise<NotionExportFacts> {
  const decoder = new TextDecoder();
  const blocks: NotionBlockFacts[] = [];
  let pages = 0;
  let skipped = 0;
  for (const name of source.names.filter((n) => /\.html?$/i.test(n))) {
    try {
      blocks.push(...factsFromHtml(decoder.decode(await source.read(name))));
      pages += 1;
    } catch (error) {
      if (!(error instanceof HtmlLimitError)) throw error;
      skipped += 1;
    }
  }
  return { blocks, pages, skipped };
}
