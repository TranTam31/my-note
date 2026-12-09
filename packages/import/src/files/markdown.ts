// Markdown files → an import plan (ARCHITECTURE.md §11.2). Pages nest by folder; links between
// files become mentions; images and attachments next to the files are stored as assets.
// Page IDs derive from the run and each file's path, so links resolve in any order. Parsing is
// marked's lexer (CommonMark and GitHub's tables, task lists and strikethrough); its tokens are
// only read here.
import { posix } from 'node:path';
import { Marked, type Token, type Tokens } from 'marked';
import {
  alertCalloutProps,
  codeContent,
  MAX_EQUATION_LENGTH,
  parseWebUrl,
  youTubeVideoId,
  type Inline,
  type TextStyles,
} from '@mynote/model';
import { blockMath, inlineMath, type MathToken } from './markdown-math';
import {
  deriveId,
  ReportBuilder,
  type ExportSource,
  type ImportBlock,
  type ImportOrigin,
  type ImportPlan,
} from './plan';

export interface MarkdownImportOptions {
  runId: string;
  /** Title of the page that holds the import when it has more than one top-level page. */
  title: string;
  /** Stores an attachment and returns its asset ID, or null when it cannot be stored. */
  storeAsset(bytes: Uint8Array, name: string): Promise<string | null> | string | null;
}

/** A source that can also find files it does not list (images next to loose files). */
export type MarkdownSource = ExportSource & { has?(name: string): Promise<boolean> };

export const MARKDOWN_LIMITS = {
  maxPages: 20_000,
  maxBlocks: 500_000,
  /** Bigger files are skipped and reported: the lexer holds a whole file in memory. */
  maxFileBytes: 8 * 1024 * 1024,
  maxDepth: 64,
};

const SOURCE = 'markdown';
const MARKDOWN_FILE = /\.(md|markdown|mdown|mkd)$/i;
const decoder = new TextDecoder('utf-8');
/** Notion's Markdown export ends names with the page ID: "Plans 0123…cdef.md". */
const NOTION_ID_SUFFIX = /\s+[0-9a-f]{32}$/i;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Marked leaves entities in text as written; MyNote stores the characters. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** Front matter at the top of a file: removed, and its `title` read when it has one. */
export function splitFrontMatter(text: string): { body: string; title: string | null } {
  const match = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { body: text, title: null };
  const line = /^title:[ \t]*(.+?)[ \t]*$/m.exec(match[1]!);
  const title = line ? line[1]!.replace(/^(['"])(.*)\1$/, '$2').trim() : null;
  return { body: text.slice(match[0].length), title: title || null };
}

/** "Plans 0123…cdef.md" → "Plans". */
export function titleFromFileName(name: string): string {
  const stem = posix.basename(name).replace(/\.[^.]+$/, '');
  return stem.replace(NOTION_ID_SUFFIX, '').trim() || stem;
}

/** "Plans 0123…cdef" → "Plans" (folders keep dots: "v1.2" stays). */
function folderTitle(path: string): string {
  const name = posix.basename(path);
  return name.replace(NOTION_ID_SUFFIX, '').trim() || name;
}

interface PageContext {
  path: string;
  title: string;
}

/** A page or folder in the import's tree. */
interface TreeNode {
  /** Path of the file, or of the folder (no trailing slash; '' for the top). */
  path: string;
  kind: 'page' | 'folder';
  children: TreeNode[];
}

const sameStyles = (a: TextStyles, b: TextStyles) => JSON.stringify(a) === JSON.stringify(b);

/** Adjacent text with the same styles as one item; nothing empty. */
function mergeText(items: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const item of items) {
    if (item.type === 'text' && item.text === '') continue;
    const last = out[out.length - 1];
    if (item.type === 'text' && last?.type === 'text' && sameStyles(last.styles, item.styles)) {
      out[out.length - 1] = { ...last, text: last.text + item.text };
    } else {
      out.push(item);
    }
  }
  return out;
}

function plainText(content: readonly Inline[]): string {
  return content
    .map((item) =>
      item.type === 'text'
        ? item.text
        : item.type === 'link'
          ? item.content.map((c) => c.text).join('')
          : '',
    )
    .join('');
}

class MarkdownConverter {
  private readonly pages: string[];
  private readonly pageSet: Set<string>;
  /** File name without folders or extension, lowercased → paths: for `[[wiki links]]`. */
  private readonly byStem = new Map<string, string[]>();
  private readonly names: Set<string>;
  private readonly assets = new Map<string, string | null>();
  private readonly usedFiles = new Set<string>();
  private readonly origins: ImportOrigin[] = [];
  readonly report = new ReportBuilder();
  private blockCount = 0;
  private serial = 0;

  constructor(
    private readonly source: MarkdownSource,
    private readonly options: MarkdownImportOptions,
  ) {
    const all = source.names.filter((n) => MARKDOWN_FILE.test(n));
    this.pages = all.slice(0, MARKDOWN_LIMITS.maxPages);
    if (all.length > this.pages.length) {
      this.report.add(
        'page-unreadable',
        `Only the first ${MARKDOWN_LIMITS.maxPages} Markdown files were imported.`,
      );
    }
    this.pageSet = new Set(this.pages.map((p) => p.normalize('NFC')));
    this.names = new Set(source.names.map((n) => n.normalize('NFC')));
    for (const page of this.pages) {
      const stem = posix.basename(page).replace(MARKDOWN_FILE, '').toLowerCase();
      for (const key of new Set([stem, titleFromFileName(page).toLowerCase()])) {
        const list = this.byStem.get(key) ?? [];
        list.push(page.normalize('NFC'));
        this.byStem.set(key, list);
      }
    }
  }

  private pageId(path: string): string {
    return deriveId(this.options.runId, `page:${path.normalize('NFC')}`);
  }

  private nextId(path: string): string {
    return deriveId(this.options.runId, `block:${path}:${this.serial++}`);
  }

  /** Pages nest by folder; a folder next to a page of the same name holds that page's subpages. */
  private tree(): TreeNode {
    const top: TreeNode = { path: '', kind: 'folder', children: [] };
    const folders = new Map<string, TreeNode>([['', top]]);
    const folderNode = (path: string): TreeNode => {
      const existing = folders.get(path);
      if (existing) return existing;
      const node: TreeNode = { path, kind: 'folder', children: [] };
      folders.set(path, node);
      const parent = posix.dirname(path);
      folderNode(parent === '.' ? '' : parent).children.push(node);
      return node;
    };
    const pageNodes = new Map<string, TreeNode>();
    const sorted = [...this.pages].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }),
    );
    for (const page of sorted) {
      const node: TreeNode = { path: page, kind: 'page', children: [] };
      pageNodes.set(page.replace(MARKDOWN_FILE, ''), node);
      const dir = posix.dirname(page);
      folderNode(dir === '.' ? '' : dir).children.push(node);
    }
    // "Plans.md" with a folder "Plans/": the folder's pages belong to the page.
    for (const [stem, page] of pageNodes) {
      const folder = folders.get(stem);
      if (!folder) continue;
      page.children.push(...folder.children);
      folder.children = [];
      const parent = folders.get(posix.dirname(stem) === '.' ? '' : posix.dirname(stem));
      if (parent) parent.children = parent.children.filter((c) => c !== folder);
    }
    return top;
  }

  async plan(): Promise<ImportPlan> {
    const top = this.tree();
    const roots: ImportBlock[] = [];
    for (const node of top.children) {
      const block = await this.convertNode(node, 0);
      if (block) roots.push(block);
    }
    let result = roots;
    if (roots.length > 1) {
      // Many top-level pages arrive under one page named after the folder or archive.
      const id = deriveId(this.options.runId, 'top');
      this.report.pages++;
      result = [
        {
          id,
          type: 'page',
          props: { title: this.options.title.slice(0, 10_000) },
          content: null,
          children: roots,
        },
      ];
    }
    for (const name of this.source.names) {
      if (this.usedFiles.has(name.normalize('NFC')) || MARKDOWN_FILE.test(name)) continue;
      if (/\.csv$/i.test(name)) {
        this.report.add(
          'file-skipped',
          'CSV files were skipped; import each one with Import → CSV.',
          posix.basename(name),
        );
        continue;
      }
      this.report.add(
        'file-skipped',
        'Some files are not used by any page and were skipped.',
        posix.basename(name),
      );
    }
    this.report.blocks = this.blockCount;
    return { roots: result, origins: this.origins, report: this.report.result() };
  }

  private async convertNode(node: TreeNode, depth: number): Promise<ImportBlock | null> {
    if (depth > MARKDOWN_LIMITS.maxDepth) return null;
    const children: ImportBlock[] = [];
    if (node.kind === 'folder') {
      for (const child of node.children) {
        const block = await this.convertNode(child, depth + 1);
        if (block) children.push(block);
      }
      if (children.length === 0) return null;
      this.report.pages++;
      return {
        id: deriveId(this.options.runId, `folder:${node.path.normalize('NFC')}`),
        type: 'page',
        props: { title: folderTitle(node.path).slice(0, 10_000) },
        content: null,
        children,
      };
    }
    const id = this.pageId(node.path);
    this.usedFiles.add(node.path.normalize('NFC'));
    this.origins.push({ sourceSystem: SOURCE, sourceId: node.path, localId: id });
    const { title, blocks } = await this.convertFile(node.path);
    children.push(...blocks);
    for (const child of node.children) {
      const block = await this.convertNode(child, depth + 1);
      if (block) children.push(block);
    }
    this.report.pages++;
    return { id, type: 'page', props: { title: title.slice(0, 10_000) }, content: null, children };
  }

  private async convertFile(path: string): Promise<{ title: string; blocks: ImportBlock[] }> {
    const fallbackTitle = titleFromFileName(path);
    let bytes: Uint8Array;
    try {
      bytes = await this.source.read(path);
    } catch {
      this.report.add('page-unreadable', 'Some files could not be read and were left empty.', path);
      return { title: fallbackTitle, blocks: [] };
    }
    if (bytes.length > MARKDOWN_LIMITS.maxFileBytes) {
      this.report.add(
        'page-unreadable',
        'Some files were too large to read and were left empty.',
        path,
      );
      return { title: fallbackTitle, blocks: [] };
    }
    const { body, title: frontTitle } = splitFrontMatter(
      decoder.decode(bytes).replace(/^\ufeff/, ''),
    );
    let tokens: Token[];
    try {
      tokens = new Marked({ gfm: true, extensions: [blockMath, inlineMath] }).lexer(body);
    } catch {
      // Nesting deep enough to exhaust the stack, or anything else the lexer cannot read.
      this.report.add('page-unreadable', 'Some files could not be read and were left empty.', path);
      return { title: frontTitle ?? fallbackTitle, blocks: [] };
    }
    let title = frontTitle;
    const first = tokens.findIndex((t) => t.type !== 'space');
    const head = tokens[first];
    if (!title && head?.type === 'heading' && (head as Tokens.Heading).depth === 1) {
      // A leading "# Title" is the page's title, as Notion's and most tools' exports write it.
      title = plainText(this.inline((head as Tokens.Heading).tokens, { path, title: '' })).trim();
      tokens = tokens.slice(first + 1);
    }
    const ctx: PageContext = { path, title: title || fallbackTitle };
    return { title: ctx.title, blocks: await this.convertBlocks(tokens, ctx, 0) };
  }

  private async convertBlocks(
    tokens: readonly Token[],
    ctx: PageContext,
    depth: number,
  ): Promise<ImportBlock[]> {
    const out: ImportBlock[] = [];
    for (const token of tokens) {
      if (this.blockCount >= MARKDOWN_LIMITS.maxBlocks || depth > MARKDOWN_LIMITS.maxDepth) break;
      out.push(...(await this.convertBlock(token, ctx, depth, out)));
    }
    return out;
  }

  private textBlock(
    type: string,
    ctx: PageContext,
    content: Inline[],
    props: Record<string, unknown> = {},
    children: ImportBlock[] = [],
  ): ImportBlock {
    this.blockCount++;
    if (content.every((item) => item.type === 'text' && item.text.trim() === '')) content = [];
    return { id: this.nextId(ctx.path), type, props, content, children };
  }

  private fallback(
    ctx: PageContext,
    sourceType: string,
    text: string,
    source: Record<string, unknown> = {},
    children: ImportBlock[] = [],
  ): ImportBlock {
    this.blockCount++;
    return {
      id: this.nextId(ctx.path),
      type: 'fallback',
      props: { sourceSystem: SOURCE, sourceType, text: text.slice(0, 100_000), source },
      content: null,
      children,
    };
  }

  private async convertBlock(
    token: Token,
    ctx: PageContext,
    depth: number,
    before: readonly ImportBlock[],
  ): Promise<ImportBlock[]> {
    switch (token.type) {
      case 'space':
      case 'def':
        return [];
      case 'heading': {
        const t = token as Tokens.Heading;
        return [
          this.textBlock('heading', ctx, this.inline(t.tokens, ctx), {
            level: Math.min(t.depth, 3),
          }),
        ];
      }
      case 'paragraph':
        return this.convertParagraph((token as Tokens.Paragraph).tokens, ctx);
      case 'text': {
        // Text directly in a tight list item, or a run the lexer did not wrap.
        const t = token as Tokens.Text;
        return this.convertParagraph(
          t.tokens ?? [{ type: 'text', raw: t.raw, text: t.text } as Tokens.Text],
          ctx,
        );
      }
      case 'list':
        return this.convertList(token as Tokens.List, ctx, depth, before);
      case 'blockMath': {
        this.blockCount++;
        const tex = (token as unknown as MathToken).text.slice(0, MAX_EQUATION_LENGTH);
        return [
          {
            id: this.nextId(ctx.path),
            type: 'equation',
            props: {},
            content: codeContent(tex),
            children: [],
          },
        ];
      }
      case 'code': {
        const t = token as Tokens.Code;
        const language = (t.lang ?? '').trim().slice(0, 100);
        this.blockCount++;
        return [
          {
            id: this.nextId(ctx.path),
            type: 'codeBlock',
            props: language ? { language } : {},
            content: codeContent(t.text.slice(0, 1_000_000)),
            children: [],
          },
        ];
      }
      case 'blockquote':
        return this.convertQuote(token as Tokens.Blockquote, ctx, depth);
      case 'hr':
        this.blockCount++;
        return [
          { id: this.nextId(ctx.path), type: 'divider', props: {}, content: null, children: [] },
        ];
      case 'table':
        return [this.convertTable(token as Tokens.Table, ctx)];
      case 'html': {
        const text = decodeEntities((token as Tokens.HTML).text.replace(/<[^>]*>/g, '')).trim();
        this.report.add(
          'unsupported-type',
          'HTML in Markdown files was imported as plain text.',
          ctx.title,
        );
        return text === ''
          ? []
          : [this.textBlock('paragraph', ctx, [{ type: 'text', text, styles: {} }])];
      }
      default: {
        this.report.add('unsupported-type', 'Some Markdown was imported as plain text.', ctx.title);
        const text = 'text' in token && typeof token.text === 'string' ? token.text.trim() : '';
        return text === ''
          ? []
          : [this.textBlock('paragraph', ctx, [{ type: 'text', text, styles: {} }])];
      }
    }
  }

  /**
   * A paragraph: images become image blocks between the text around them; a paragraph that is
   * only a link to a file next to the page becomes a file block, and one that is only a YouTube
   * link an embed.
   */
  private async convertParagraph(
    tokens: readonly Token[],
    ctx: PageContext,
  ): Promise<ImportBlock[]> {
    const meaningful = tokens.filter((t) => !(t.type === 'text' && t.raw.trim() === ''));
    const only = meaningful.length === 1 ? meaningful[0] : undefined;
    if (only?.type === 'link') {
      const link = only as Tokens.Link;
      const entry = await this.resolveFile(link.href, ctx);
      if (entry && !MARKDOWN_FILE.test(entry)) {
        const assetId = await this.asset(entry);
        if (assetId) {
          this.blockCount++;
          return [
            {
              id: this.nextId(ctx.path),
              type: 'file',
              props: { assetId, name: posix.basename(entry).slice(0, 1_000) },
              content: null,
              children: [],
            },
          ];
        }
      }
      if (parseWebUrl(link.href) && youTubeVideoId(link.href)) {
        this.blockCount++;
        return [
          {
            id: this.nextId(ctx.path),
            type: 'embed',
            props: { url: link.href },
            content: null,
            children: [],
          },
        ];
      }
    }
    const out: ImportBlock[] = [];
    let run: Token[] = [];
    const flush = () => {
      const content = this.inline(run, ctx);
      run = [];
      if (plainText(content).trim() === '' && !content.some((c) => c.type === 'mention')) return;
      out.push(this.textBlock('paragraph', ctx, trimInline(content)));
    };
    for (const token of tokens) {
      if (token.type !== 'image') {
        run.push(token);
        continue;
      }
      flush();
      out.push(...(await this.convertImage(token as Tokens.Image, ctx)));
    }
    flush();
    return out;
  }

  private async convertImage(image: Tokens.Image, ctx: PageContext): Promise<ImportBlock[]> {
    const entry = await this.resolveFile(image.href, ctx);
    const assetId = entry ? await this.asset(entry) : null;
    const caption = decodeEntities(image.text).trim().slice(0, 10_000);
    if (assetId) {
      this.blockCount++;
      const props: Record<string, unknown> = {
        assetId,
        name: posix.basename(entry!).slice(0, 1_000),
      };
      if (caption) props.caption = caption;
      return [{ id: this.nextId(ctx.path), type: 'image', props, content: null, children: [] }];
    }
    this.report.add(
      'missing-file',
      parseWebUrl(image.href)
        ? 'Images on the web were kept as links (MyNote makes no web requests).'
        : 'Some images were not found next to the files and were kept as links.',
      ctx.title,
    );
    const label = caption || posix.basename(image.href) || image.href;
    const content: Inline[] = parseWebUrl(image.href)
      ? [{ type: 'link', href: image.href, content: [{ type: 'text', text: label, styles: {} }] }]
      : [{ type: 'text', text: label, styles: {} }];
    return [this.textBlock('paragraph', ctx, content)];
  }

  private async convertList(
    list: Tokens.List,
    ctx: PageContext,
    depth: number,
    before: readonly ImportBlock[],
  ): Promise<ImportBlock[]> {
    const out: ImportBlock[] = [];
    for (const [i, item] of list.items.entries()) {
      const kind = item.task
        ? 'checkListItem'
        : list.ordered
          ? 'numberedListItem'
          : 'bulletListItem';
      let checked = item.checked === true;
      let content: Inline[] = [];
      let contentTaken = false;
      const rest: Token[] = [];
      for (const token of item.tokens) {
        if (token.type === 'checkbox') {
          checked = (token as Tokens.Checkbox).checked;
          continue;
        }
        if (!contentTaken && (token.type === 'text' || token.type === 'paragraph')) {
          const inner = (token as Tokens.Text | Tokens.Paragraph).tokens;
          content = trimInline(
            this.inline(inner ?? [{ type: 'text', raw: token.raw, text: token.raw }], ctx),
          );
          contentTaken = true;
          continue;
        }
        if (token.type !== 'space') rest.push(token);
      }
      const children = await this.convertBlocks(rest, ctx, depth + 1);
      const props: Record<string, unknown> = {};
      if (kind === 'checkListItem') props.checked = checked;
      if (kind === 'numberedListItem' && i === 0) {
        const start = Number(list.start);
        const previous = before[before.length - 1];
        if (Number.isInteger(start) && start > 1 && previous?.type !== 'numberedListItem')
          props.start = start;
      }
      out.push(this.textBlock(kind, ctx, content, props, children));
    }
    return out;
  }

  /** A quote's first paragraph is its text, the rest its children; `> [!NOTE]` alerts are callouts. */
  private async convertQuote(
    quote: Tokens.Blockquote,
    ctx: PageContext,
    depth: number,
  ): Promise<ImportBlock[]> {
    const blocks = await this.convertBlocks(quote.tokens, ctx, depth + 1);
    let text = '';
    let content: Inline[] = [];
    const first = blocks[0];
    if (first?.type === 'paragraph' && first.children.length === 0) {
      content = first.content as Inline[];
      text = plainText(content);
      blocks.shift();
    }
    const alert = /^\[!(note|tip|important|warning|caution)\][ \t]*\n?/i.exec(text);
    if (alert) {
      const kind = alert[1]!.toLowerCase();
      return [
        this.textBlock(
          'callout',
          ctx,
          dropLeadingText(content, alert[0].length),
          alertCalloutProps(kind),
          blocks,
        ),
      ];
    }
    return [this.textBlock('quote', ctx, content, {}, blocks)];
  }

  private convertTable(table: Tokens.Table, ctx: PageContext): ImportBlock {
    const id = this.nextId(ctx.path);
    const rows = [table.header, ...table.rows];
    const width = Math.max(1, ...rows.map((r) => r.length));
    this.blockCount++;
    return {
      id,
      type: 'table',
      props: {},
      content: {
        columns: Array.from({ length: width }, (_, c) => ({
          id: deriveId(this.options.runId, `${id}/column/${c}`),
        })),
        rows: rows.map((row, r) => ({
          id: deriveId(this.options.runId, `${id}/row/${r}`),
          cells: Array.from({ length: width }, (_, c) => ({
            id: deriveId(this.options.runId, `${id}/cell/${r}/${c}`),
            content: row[c] ? trimInline(this.inline(row[c].tokens, ctx)) : [],
          })),
        })),
        headerRows: 1,
      },
      children: [],
    };
  }

  // -------------------------------------------------------------------------------------------
  // Inline

  private inline(tokens: readonly Token[], ctx: PageContext, styles: TextStyles = {}): Inline[] {
    const out: Inline[] = [];
    for (const token of tokens) out.push(...this.inlineToken(token, ctx, styles));
    return mergeText(out);
  }

  private inlineToken(token: Token, ctx: PageContext, styles: TextStyles): Inline[] {
    const text = (value: string): Inline[] => [
      { type: 'text', text: value, styles: { ...styles } },
    ];
    switch (token.type) {
      case 'text': {
        const t = token as Tokens.Text;
        if (t.tokens && t.tokens.length > 0) return this.inline(t.tokens, ctx, styles);
        return this.wikiLinks(decodeEntities(t.text).replace(/\n/g, ' '), ctx, styles);
      }
      case 'escape':
        return text((token as Tokens.Escape).text);
      case 'strong':
        return this.inline((token as Tokens.Strong).tokens, ctx, { ...styles, bold: true });
      case 'em':
        return this.inline((token as Tokens.Em).tokens, ctx, { ...styles, italic: true });
      case 'del':
        return this.inline((token as Tokens.Del).tokens, ctx, { ...styles, strike: true });
      case 'codespan':
        return text((token as Tokens.Codespan).text).map((item) =>
          item.type === 'text' ? { ...item, styles: { ...item.styles, code: true } } : item,
        );
      case 'br':
        return text('\n');
      case 'inlineMath': {
        const tex = (token as unknown as MathToken).text.slice(0, MAX_EQUATION_LENGTH);
        return [{ type: 'equation', expression: tex }];
      }
      case 'link':
        return this.link(token as Tokens.Link, ctx, styles);
      case 'image': {
        // An image inside a link or a table cell: its description.
        const t = token as Tokens.Image;
        return text(decodeEntities(t.text) || posix.basename(t.href));
      }
      case 'html': {
        const raw = (token as Tokens.HTML).text;
        return /^<br\s*\/?>$/i.test(raw.trim()) ? text('\n') : [];
      }
      default:
        return 'text' in token && typeof token.text === 'string'
          ? text(decodeEntities(token.text))
          : [];
    }
  }

  private link(link: Tokens.Link, ctx: PageContext, styles: TextStyles): Inline[] {
    const label = this.inline(link.tokens, ctx, styles);
    const web = parseWebUrl(link.href);
    if (web) {
      const content = label.flatMap((item) =>
        item.type === 'text'
          ? [item]
          : item.type === 'link'
            ? item.content
            : [{ type: 'text' as const, text: link.href, styles: { ...styles } }],
      );
      if (content.length === 0) content.push({ type: 'text', text: link.href, styles: {} });
      return [{ type: 'link', href: link.href, content }];
    }
    const target = this.resolvePage(link.href, ctx);
    if (target) return [{ type: 'mention', targetId: this.pageId(target) }];
    if (!link.href.startsWith('#') && link.href !== '') {
      this.report.add(
        'unresolved-link',
        'Links to files that are not in the import were kept as text.',
        ctx.title,
      );
    }
    return label;
  }

  /** `[[Page]]`, `[[Page|label]]`, `[[Page#heading]]`: mentions when the page is in the import. */
  private wikiLinks(value: string, ctx: PageContext, styles: TextStyles): Inline[] {
    const out: Inline[] = [];
    const pattern = /\[\[([^\]|#\n]+)(#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/g;
    let last = 0;
    for (const match of value.matchAll(pattern)) {
      const index = match.index;
      if (index > last)
        out.push({ type: 'text', text: value.slice(last, index), styles: { ...styles } });
      last = index + match[0].length;
      const name = match[1]!.trim();
      const target =
        this.resolvePage(name.endsWith('.md') ? name : `${name}.md`, ctx) ??
        this.uniqueByStem(name);
      if (target) {
        out.push({ type: 'mention', targetId: this.pageId(target) });
      } else {
        this.report.add(
          'unresolved-link',
          'Links to files that are not in the import were kept as text.',
          ctx.title,
        );
        out.push({ type: 'text', text: (match[3] ?? name).trim(), styles: { ...styles } });
      }
    }
    if (last < value.length)
      out.push({ type: 'text', text: value.slice(last), styles: { ...styles } });
    return out;
  }

  private uniqueByStem(name: string): string | null {
    const list = this.byStem.get(posix.basename(name).replace(MARKDOWN_FILE, '').toLowerCase());
    return list && list.length === 1 ? list[0]! : null;
  }

  /** The path `href` names relative to the page, or null when it leaves the import. */
  private relativePath(href: string, ctx: PageContext): string | null {
    if (href === '' || href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
    let path = href.split('#')[0]!.split('?')[0]!;
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep it as written.
    }
    if (path.startsWith('<') && path.endsWith('>')) path = path.slice(1, -1);
    path = path.replace(/\\/g, '/');
    // A leading slash means the top of the import, as on Markdown sites.
    const joined = path.startsWith('/')
      ? posix.normalize(path.replace(/^\/+/, ''))
      : posix.normalize(posix.join(posix.dirname(ctx.path), path));
    if (joined.startsWith('../') || joined === '..' || posix.isAbsolute(joined)) return null;
    return joined.normalize('NFC');
  }

  private resolvePage(href: string, ctx: PageContext): string | null {
    const path = this.relativePath(href, ctx);
    if (!path || !MARKDOWN_FILE.test(path)) return null;
    return this.pageSet.has(path) ? path : null;
  }

  /** A file next to the pages that a link or image names, or null. */
  private async resolveFile(href: string, ctx: PageContext): Promise<string | null> {
    const path = this.relativePath(href, ctx);
    if (!path) return null;
    if (this.names.has(path)) return path;
    return this.source.has && (await this.source.has(path)) ? path : null;
  }

  private async asset(entry: string): Promise<string | null> {
    if (this.assets.has(entry)) return this.assets.get(entry)!;
    this.usedFiles.add(entry);
    let id: string | null;
    try {
      id = await this.options.storeAsset(await this.source.read(entry), posix.basename(entry));
    } catch {
      id = null;
    }
    if (id) this.report.files++;
    else
      this.report.add('missing-file', 'Some files could not be stored and were left out.', entry);
    this.assets.set(entry, id);
    return id;
  }
}

/** Inline content without the spaces and line breaks at either end. */
function trimInline(content: Inline[]): Inline[] {
  const out = [...content];
  const first = out[0];
  if (first?.type === 'text') out[0] = { ...first, text: first.text.replace(/^\s+/, '') };
  const lastIndex = out.length - 1;
  const last = out[lastIndex];
  if (last?.type === 'text') out[lastIndex] = { ...last, text: last.text.replace(/\s+$/, '') };
  return out.filter((item) => item.type !== 'text' || item.text !== '');
}

/** Reads Markdown files (a folder, an archive or a few files) and returns what to write. */
export async function planMarkdownImport(
  source: MarkdownSource,
  options: MarkdownImportOptions,
): Promise<ImportPlan> {
  return new MarkdownConverter(source, options).plan();
}

/** Inline content without its first `count` characters (an alert's `[!NOTE]` marker). */
function dropLeadingText(content: Inline[], count: number): Inline[] {
  const out: Inline[] = [];
  let left = count;
  for (const item of content) {
    if (left > 0 && item.type === 'text') {
      if (item.text.length <= left) {
        left -= item.text.length;
        continue;
      }
      out.push({ ...item, text: item.text.slice(left) });
      left = 0;
      continue;
    }
    out.push(item);
  }
  return out;
}
