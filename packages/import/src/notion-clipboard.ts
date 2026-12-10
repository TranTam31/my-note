// Notion's clipboard formats → a MyNote fragment (ARCHITECTURE.md §3.5, §11.1). The formats are
// internal to Notion and unversioned, so everything is read defensively: limits first, unknown
// shapes ignored, and the parser never throws. What cannot be kept exactly is reported as an issue.
import {
  calloutIcon,
  codeContent,
  columnWidthsFromShares,
  DEFAULT_CALLOUT_ICON,
  MAX_EQUATION_LENGTH,
  newId,
  notionRecordWebBlock,
  type FragmentBlock,
  type Inline,
  type TableGrid,
} from '@mynote/model';

export const NOTION_FORMATS = {
  blocks: 'text/_notion-blocks-v3-production',
  text: 'text/_notion-text-production',
  pageSource: 'text/_notion-page-source-production',
} as const;

export const NOTION_LIMITS = {
  maxPayloadChars: 8 * 1024 * 1024,
  maxRoots: 2_000,
  maxRecords: 20_000,
  maxDepth: 64,
} as const;

export type PasteIssueCode =
  'reference-only' | 'missing-child' | 'missing-asset' | 'unsupported-type' | 'invalid-payload';

export interface PasteIssue {
  code: PasteIssueCode;
  message: string;
  sourceType?: string;
}

/** A file the source only links to; stored locally once media import exists (§3.5, P6). */
export interface AssetRequest {
  sourceId: string;
  url: string;
}

export interface NotionClipboardResult {
  /** `blocks`: a block selection; `text`: a text selection inside one block; `none`: use HTML/text. */
  kind: 'blocks' | 'text' | 'none';
  blocks: FragmentBlock[];
  inline: Inline[];
  issues: PasteIssue[];
  assets: AssetRequest[];
  /** Titles of pages the paste mentions, by Notion ID (for mentions that become text). */
  labels: Record<string, string>;
  /** The Notion workspace the content came from, when the payload names it (migration IDs). */
  spaceId?: string;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const HEX32 = /^[0-9a-f]{32}$/i;
const DASHED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Notion IDs, dashed or not, in lowercase dashed form; anything else is null. */
export function normalizeNotionId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (DASHED.test(value)) return value.toLowerCase();
  if (HEX32.test(value)) {
    const v = value.toLowerCase();
    return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20)}`;
  }
  return null;
}

function empty(issues: PasteIssue[] = []): NotionClipboardResult {
  return { kind: 'none', blocks: [], inline: [], issues, assets: [], labels: {} };
}

function parseJson(raw: string | undefined, issues: PasteIssue[], what: string): unknown {
  if (raw === undefined || raw === '') return undefined;
  if (raw.length > NOTION_LIMITS.maxPayloadChars) {
    issues.push({ code: 'invalid-payload', message: `The Notion ${what} is larger than 8 MiB.` });
    return undefined;
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    issues.push({ code: 'invalid-payload', message: `The Notion ${what} is not valid JSON.` });
    return undefined;
  }
}

/**
 * Reads Notion's clipboard data, given as MIME type → string. Prefers the block payload, then the
 * text payload; `kind: 'none'` tells the caller to fall back to sanitized HTML, then plain text.
 */
export function parseNotionClipboard(
  formats: Readonly<Record<string, string>>,
): NotionClipboardResult {
  try {
    const issues: PasteIssue[] = [];
    const blocks = parseJson(formats[NOTION_FORMATS.blocks], issues, 'block data');
    if (blocks !== undefined) {
      const result = parseBlocksPayload(blocks, issues);
      if (result) return result;
    }
    const text = parseJson(formats[NOTION_FORMATS.text], issues, 'text data');
    if (text !== undefined) {
      const inline = parseTextPayload(text);
      if (inline) return { ...empty(issues), kind: 'text', inline };
    }
    return empty(issues);
  } catch {
    return empty([
      { code: 'invalid-payload', message: 'The Notion clipboard data could not be read.' },
    ]);
  }
}

// ---------------------------------------------------------------------------------------------
// Records

/**
 * A record map entry, unwrapped. Notion has wrapped block values as `{ value }` and, more
 * recently, `{ value: { value, role } }`; both are accepted.
 */
function unwrapRecord(entry: unknown): Json | null {
  let current = entry;
  for (let i = 0; i < 3 && isObject(current); i += 1) {
    if (typeof current.type === 'string' && 'id' in current) return current;
    current = current.value;
  }
  return null;
}

interface Context {
  records: Map<string, Json>;
  issues: PasteIssue[];
  assets: AssetRequest[];
  labels: Record<string, string>;
  /** Reported once per source type. */
  reported: Set<string>;
}

function report(ctx: Context, issue: PasteIssue, key = `${issue.code}:${issue.sourceType ?? ''}`) {
  if (ctx.reported.has(key)) return;
  ctx.reported.add(key);
  ctx.issues.push(issue);
}

function collectRecords(payload: Json, ctx: Context): void {
  const roots = Array.isArray(payload.blocks) ? payload.blocks : [];
  const add = (map: unknown) => {
    if (!isObject(map)) return;
    for (const [key, entry] of Object.entries(map)) {
      if (ctx.records.size >= NOTION_LIMITS.maxRecords) return;
      const id = normalizeNotionId(key);
      const record = unwrapRecord(entry);
      if (id && record) ctx.records.set(id, record);
    }
  };
  for (const root of roots.slice(0, NOTION_LIMITS.maxRoots)) {
    if (!isObject(root)) continue;
    const subtree = root.blockSubtree;
    if (isObject(subtree)) add(subtree.block);
  }
  // Some payloads carry a top-level record map instead.
  if (isObject(payload.recordMap)) add(payload.recordMap.block);
}

function parseBlocksPayload(payload: unknown, issues: PasteIssue[]): NotionClipboardResult | null {
  if (!isObject(payload) || !Array.isArray(payload.blocks)) {
    issues.push({
      code: 'invalid-payload',
      message: 'The Notion block data has an unknown shape.',
    });
    return null;
  }
  const ctx: Context = {
    records: new Map(),
    issues,
    assets: [],
    labels: {},
    reported: new Set(),
  };
  collectRecords(payload, ctx);
  if (payload.blocks.length > NOTION_LIMITS.maxRoots) {
    issues.push({
      code: 'invalid-payload',
      message: `Only the first ${NOTION_LIMITS.maxRoots} copied blocks were pasted.`,
    });
  }
  if (ctx.records.size >= NOTION_LIMITS.maxRecords) {
    issues.push({
      code: 'invalid-payload',
      message: `The copied blocks have more than ${NOTION_LIMITS.maxRecords} records; the rest were left out.`,
    });
  }
  for (const record of ctx.records.values()) {
    const id = normalizeNotionId(record.id);
    const title = plainTitle(record);
    if (id && title) ctx.labels[id] = title;
  }
  const out: FragmentBlock[] = [];
  for (const root of payload.blocks.slice(0, NOTION_LIMITS.maxRoots)) {
    const id = isObject(root) ? normalizeNotionId(root.blockId) : null;
    if (!id) continue;
    out.push(...convertBlock(id, ctx, 0));
  }
  if (out.length === 0 && issues.length === 0) return null;
  const spaceId = normalizeNotionId(payload.spaceId);
  return {
    kind: 'blocks',
    blocks: out,
    inline: [],
    issues,
    assets: ctx.assets,
    labels: ctx.labels,
    ...(spaceId ? { spaceId } : {}),
  };
}

/** A text selection inside one block: rich text in Notion's title format. */
function parseTextPayload(payload: unknown): Inline[] | null {
  const candidates: unknown[] = [payload];
  if (isObject(payload)) candidates.push(payload.text, payload.title, payload.value);
  for (const candidate of candidates) {
    if (Array.isArray(candidate) && candidate.every((s) => Array.isArray(s))) {
      const inline = richText(candidate);
      return inline.length > 0 ? inline : null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Blocks

const TEXT_TYPES: Record<string, { type: string; level?: 1 | 2 | 3 }> = {
  text: { type: 'paragraph' },
  header: { type: 'heading', level: 1 },
  sub_header: { type: 'heading', level: 2 },
  sub_sub_header: { type: 'heading', level: 3 },
  bulleted_list: { type: 'bulletListItem' },
  numbered_list: { type: 'numberedListItem' },
  to_do: { type: 'checkListItem' },
  toggle: { type: 'toggleListItem' },
  quote: { type: 'quote' },
  callout: { type: 'callout' },
};

const MEDIA_TYPES = new Set(['image', 'file', 'pdf', 'video', 'audio']);
const DATABASE_TYPES = new Set(['collection_view', 'collection_view_page']);
const REFERENCE_TYPES = new Set(['alias', 'link_to_page', 'transclusion_reference']);

function childIds(record: Json): string[] {
  return Array.isArray(record.content)
    ? record.content.map(normalizeNotionId).filter((id): id is string => id !== null)
    : [];
}

function titleOf(record: Json): unknown[] {
  const properties = isObject(record.properties) ? record.properties : {};
  return Array.isArray(properties.title) ? properties.title : [];
}

function plainTitle(record: Json): string {
  return richTextPlain(titleOf(record));
}

function richTextPlain(title: unknown[]): string {
  return title
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('');
}

function blockColor(record: Json): Record<string, string> {
  const format = isObject(record.format) ? record.format : {};
  const color = typeof format.block_color === 'string' ? format.block_color : '';
  const mapped = notionColor(color);
  return mapped ?? {};
}

/** Notion color names → MyNote colors, as text or background (`red_background`). */
function notionColor(name: string): Record<string, string> | null {
  const match = /^([a-z]+)(_background)?$/.exec(name);
  if (!match) return null;
  const base = match[1] === 'teal' ? 'green' : match[1]!;
  const known = ['gray', 'brown', 'red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'];
  if (!known.includes(base)) return null;
  return match[2] ? { backgroundColor: base } : { textColor: base };
}

function convertChildren(record: Json, ctx: Context, depth: number): FragmentBlock[] {
  const ids = childIds(record);
  const missing = ids.filter((id) => !ctx.records.has(id)).length;
  if (missing > 0) {
    report(
      ctx,
      {
        code: 'missing-child',
        message: `${missing} block${missing === 1 ? '' : 's'} inside a copied ${String(record.type)} did not come with the clipboard.`,
        sourceType: String(record.type),
      },
      `missing-child:${String(record.id)}`,
    );
  }
  return ids.filter((id) => ctx.records.has(id)).flatMap((id) => convertBlock(id, ctx, depth + 1));
}

function fallbackBlock(
  id: string,
  record: Json,
  text: string,
  children: FragmentBlock[],
): FragmentBlock {
  return {
    id,
    type: 'fallback',
    props: {
      sourceSystem: 'notion',
      sourceType: String(record.type).slice(0, 200),
      text: text.slice(0, 100_000),
      source: sourceSummary(record),
    },
    content: null,
    children,
  };
}

/** The parts of a Notion record worth keeping for a later conversion; no people or permissions. */
function sourceSummary(record: Json): Json {
  const out: Json = {};
  for (const key of ['id', 'type', 'properties', 'format', 'content'] as const) {
    if (record[key] !== undefined) out[key] = record[key];
  }
  const size = JSON.stringify(out).length;
  return size > 200_000 ? { id: record.id, type: record.type } : out;
}

function convertBlock(id: string, ctx: Context, depth: number): FragmentBlock[] {
  const record = ctx.records.get(id);
  if (!record) {
    report(ctx, {
      code: 'reference-only',
      message: 'A copied block came as an ID only, without its content.',
    });
    return [];
  }
  if (depth >= NOTION_LIMITS.maxDepth) {
    report(ctx, {
      code: 'invalid-payload',
      message: 'Blocks nested deeper than 64 levels were left out.',
    });
    return [];
  }
  if (record.alive === false) return [];
  const type = String(record.type);
  const format = isObject(record.format) ? record.format : {};
  const text = TEXT_TYPES[type];
  if (text) {
    const toggleable = text.type === 'heading' && format.toggleable === true;
    const props: Json = { ...blockColor(record) };
    if (text.level) props.level = text.level;
    if (text.type === 'callout') {
      // An icon MyNote cannot show (an uploaded image) becomes the default.
      const icon = calloutIcon(format.page_icon) ?? DEFAULT_CALLOUT_ICON;
      if (icon !== DEFAULT_CALLOUT_ICON) props.icon = icon;
    }
    if (text.type === 'checkListItem') {
      const properties = isObject(record.properties) ? record.properties : {};
      props.checked =
        richTextPlain(Array.isArray(properties.checked) ? properties.checked : []) === 'Yes';
    }
    return [
      {
        id,
        type: toggleable ? 'toggleHeading' : text.type,
        props,
        content: richText(titleOf(record)),
        children: convertChildren(record, ctx, depth),
      },
    ];
  }
  if (type === 'table') return [convertTable(id, record, ctx)];
  if (type === 'divider') return [{ id, type: 'divider', props: {}, content: null, children: [] }];
  if (type === 'equation') {
    const tex = plainTitle(record).trim().slice(0, MAX_EQUATION_LENGTH);
    return [{ id, type: 'equation', props: {}, content: codeContent(tex), children: [] }];
  }
  if (type === 'code') {
    const properties = isObject(record.properties) ? record.properties : {};
    const language = richTextPlain(Array.isArray(properties.language) ? properties.language : [])
      .trim()
      .slice(0, 100);
    // "Wrap code" is a format flag on the record; on unless it says false.
    const noWrap = isObject(record.format) && record.format.code_wrap === false;
    return [
      {
        id,
        type: 'codeBlock',
        props: { ...(language ? { language } : {}), ...(noWrap ? { wrap: false } : {}) },
        content: codeContent(plainTitle(record).slice(0, 1_000_000)),
        children: [],
      },
    ];
  }
  if (type === 'column_list') {
    // Columns side by side; a column with no blocks is left out, and with fewer than two left
    // their blocks follow one another.
    const columns = childIds(record)
      .map((columnId) => ({ columnId, column: ctx.records.get(columnId) }))
      .filter(({ column }) => column?.type === 'column' && column.alive !== false)
      .map(({ columnId, column }) => ({
        columnId,
        column: column!,
        blocks: convertChildren(column!, ctx, depth + 1),
      }))
      .filter(({ blocks }) => blocks.length > 0);
    if (columns.length < 2) return columns.flatMap(({ blocks }) => blocks);
    const widths = columnWidthsFromShares(
      columns.map(({ column }) =>
        isObject(column.format) && typeof column.format.column_ratio === 'number'
          ? column.format.column_ratio
          : undefined,
      ),
    );
    return [
      {
        id,
        type: 'columnList',
        props: {},
        content: null,
        children: columns.map(({ columnId, blocks }, index) => ({
          id: columnId,
          type: 'column',
          props: widths[index] === undefined ? {} : { width: widths[index] },
          content: null,
          children: blocks,
        })),
      },
    ];
  }
  // A column copied on its own: its blocks.
  if (type === 'column') return convertChildren(record, ctx, depth - 1);
  if (DATABASE_TYPES.has(type)) {
    report(ctx, {
      code: 'reference-only',
      message:
        'A Notion database was copied as a reference only (no properties, views or records). It was pasted as a placeholder; import the database from a Notion export instead.',
      sourceType: type,
    });
    const title = plainTitle(record);
    return [
      fallbackBlock(id, record, title ? `Database: ${title}` : 'Database (not imported)', []),
    ];
  }
  if (REFERENCE_TYPES.has(type)) {
    report(ctx, {
      code: 'reference-only',
      message: 'A link to another Notion page was pasted as a placeholder.',
      sourceType: type,
    });
    return [fallbackBlock(id, record, plainTitle(record), [])];
  }
  // Bookmarks, embeds, Google Drive files and YouTube videos: MyNote's own link blocks
  // (PLAN.md P11.12), with no fetch; a preview can be fetched later from the block.
  const web = notionRecordWebBlock(record);
  if (web) return [{ id, type: web.type, props: web.props, content: null, children: [] }];
  if (MEDIA_TYPES.has(type)) {
    const url = sourceUrl(record);
    if (url) ctx.assets.push({ sourceId: id, url });
    report(ctx, {
      code: 'missing-asset',
      message: `A ${type} was not copied as a file: Notion puts only its address on the clipboard. It was pasted as a placeholder.`,
      sourceType: type,
    });
    return [fallbackBlock(id, record, plainTitle(record) || url || '', [])];
  }
  report(ctx, {
    code: 'unsupported-type',
    message: `${type === 'page' ? 'A Notion page' : `A Notion ${type} block`} is not supported yet; it was pasted as a read-only box that keeps its content.`,
    sourceType: type,
  });
  return [fallbackBlock(id, record, plainTitle(record), convertChildren(record, ctx, depth))];
}

function sourceUrl(record: Json): string | null {
  const properties = isObject(record.properties) ? record.properties : {};
  const source = richTextPlain(Array.isArray(properties.source) ? properties.source : []);
  const format = isObject(record.format) ? record.format : {};
  const candidate =
    source || (typeof format.display_source === 'string' ? format.display_source : '');
  return /^https?:\/\//i.test(candidate) ? candidate.slice(0, 8_192) : null;
}

function convertTable(id: string, record: Json, ctx: Context): FragmentBlock {
  const format = isObject(record.format) ? record.format : {};
  const order = Array.isArray(format.table_block_column_order)
    ? format.table_block_column_order
        .filter((c): c is string => typeof c === 'string')
        .slice(0, 1_000)
    : [];
  const columnFormat = isObject(format.table_block_column_format)
    ? format.table_block_column_format
    : {};
  const rows = childIds(record);
  const missing = rows.filter((rowId) => !ctx.records.has(rowId)).length;
  if (missing > 0) {
    report(
      ctx,
      {
        code: 'missing-child',
        message: `${missing} table row${missing === 1 ? '' : 's'} did not come with the clipboard.`,
        sourceType: 'table',
      },
      `missing-child:${id}`,
    );
  }
  const grid: TableGrid = {
    columns: order.map((columnId) => {
      const width = isObject(columnFormat[columnId]) ? columnFormat[columnId].width : undefined;
      return {
        id: newId(),
        ...(typeof width === 'number' && width > 0 && width <= 100_000 ? { width } : {}),
      };
    }),
    rows: rows
      .map((rowId) => ctx.records.get(rowId))
      .filter((row): row is Json => row !== undefined && row.alive !== false)
      .slice(0, 1_000)
      .map((row) => {
        const properties = isObject(row.properties) ? row.properties : {};
        return {
          id: newId(),
          cells: order.map((columnId) => ({
            id: newId(),
            content: richText(Array.isArray(properties[columnId]) ? properties[columnId] : []),
          })),
        };
      }),
  };
  if (format.table_block_column_header === true) grid.headerRows = 1;
  if (format.table_block_row_header === true) grid.headerCols = 1;
  return {
    id,
    type: 'table',
    props: { ...pickTextColor(blockColor(record)) },
    content: grid,
    children: [],
  };
}

function pickTextColor(color: Record<string, string>): Record<string, string> {
  return color.textColor ? { textColor: color.textColor } : {};
}

// ---------------------------------------------------------------------------------------------
// Rich text: [[text, [annotation, ...]], ...]

function richText(title: unknown[]): Inline[] {
  const out: Inline[] = [];
  for (const segment of title.slice(0, 100_000)) {
    if (!Array.isArray(segment) || typeof segment[0] !== 'string') continue;
    const text = segment[0];
    const annotations = Array.isArray(segment[1]) ? segment[1].filter(Array.isArray) : [];
    const styles: Record<string, unknown> = {};
    let href: string | null = null;
    let special: Inline | null = null;
    for (const annotation of annotations as unknown[][]) {
      const [kind, value] = annotation;
      switch (kind) {
        case 'b':
          styles.bold = true;
          break;
        case 'i':
          styles.italic = true;
          break;
        case '_':
          styles.underline = true;
          break;
        case 's':
          styles.strike = true;
          break;
        case 'c':
          styles.code = true;
          break;
        case 'h':
          Object.assign(styles, typeof value === 'string' ? (notionColor(value) ?? {}) : {});
          break;
        case 'a':
          if (typeof value === 'string' && value.length <= 8_192) href = value;
          break;
        case 'p': {
          const target = normalizeNotionId(value);
          if (target) special = { type: 'mention', targetId: target };
          break;
        }
        case 'd':
          special = { type: 'text', text: dateText(value) || text, styles: {} };
          break;
        case 'u':
          // People are not copied: their names stay in Notion.
          special = { type: 'text', text: '@someone', styles: {} };
          break;
        case 'e':
          special = {
            type: 'equation',
            expression: (typeof value === 'string' ? value : text).slice(0, MAX_EQUATION_LENGTH),
          };
          break;
        case 'lm': {
          // A link mention (PLAN.md P11.11): a web mention from what Notion stored, with no
          // fetch; its icon and thumbnail come later, on request.
          const link = isObject(value) ? value : {};
          const url = typeof link.href === 'string' ? link.href : '';
          if (/^https?:\/\//i.test(url)) {
            const field = (...keys: string[]) => {
              for (const key of keys) {
                const found = link[key];
                if (typeof found === 'string' && found.trim() !== '') {
                  return found.trim().slice(0, 10_000);
                }
              }
              return undefined;
            };
            const mention: Inline = {
              type: 'webMention',
              url: url.slice(0, 8_192),
              title: field('title') ?? '',
            };
            const author = field('link_author', 'author');
            const provider = field('link_provider', 'provider');
            const description = field('description');
            if (author) mention.author = author;
            if (provider) mention.provider = provider;
            if (description) mention.description = description;
            special = mention;
          } else if (typeof link.title === 'string' && link.title.trim() !== '') {
            // Not a web address (never opened): its title as plain text.
            special = { type: 'text', text: link.title.slice(0, 10_000), styles: {} };
          }
          break;
        }
        default:
          break;
      }
    }
    if (special) {
      out.push(special);
      continue;
    }
    if (text === '') continue;
    const item: Inline = { type: 'text', text, styles };
    out.push(href ? { type: 'link', href, content: [item] } : item);
  }
  return out;
}

function dateText(value: unknown): string {
  if (!isObject(value)) return '';
  const start = typeof value.start_date === 'string' ? value.start_date : '';
  const end = typeof value.end_date === 'string' ? value.end_date : '';
  return end ? `${start} → ${end}` : start;
}
