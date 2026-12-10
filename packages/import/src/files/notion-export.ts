// Notion HTML export → an import plan (ARCHITECTURE.md §11.2). Two passes:
//   1. Inventory: every page file gives its Notion ID, title, icon, subpages, databases (with
//      their record IDs) and, for records, its property cells.
//   2. Conversion: pages from the roots down, with links, subpages, records and attachments
//      resolved against the inventory.
// Local IDs derive from the import run and the Notion ID, so references resolve in any order.
// Nothing here writes: the plan goes to the store's `writeImport` in one transaction.
import { posix } from 'node:path';
import {
  calloutIcon,
  checkValueForWrite,
  codeContent,
  columnWidthsFromShares,
  COLORS,
  databasePropsSchema,
  DEFAULT_CALLOUT_ICON,
  imageWidth,
  MAX_EQUATION_LENGTH,
  isCalendarDate,
  parseWebUrl,
  webLinkBlock,
  youTubeVideoId,
  type Color,
  type DatabaseProperty,
  type DatabaseProps,
  type Inline,
  type PropertyType,
  type RecordValues,
  type SelectOption,
  type StatusGroup,
} from '@mynote/model';
import { normalizeNotionId } from '../notion-clipboard';
import {
  childElements,
  classesOf,
  findAll,
  findFirst,
  hasClass,
  HtmlLimitError,
  parseHtml,
  textOf,
  type HtmlElement,
} from './html';
import { notionIconEmoji } from './notion-icons';
import { inlineOf, linkedNotionId, notionColor, type InlineContext } from './notion-inline';
import {
  deriveId,
  parseNumberText,
  ReportBuilder,
  type ExportSource,
  type ImportBlock,
  type ImportOrigin,
  type ImportPlan,
} from './plan';

export type NotionImportPlan = ImportPlan;

export interface NotionImportOptions {
  /** The import run's ID: local IDs derive from it. */
  runId: string;
  /** Stores an attachment and returns its asset ID, or null when it cannot be stored. */
  storeAsset(bytes: Uint8Array, name: string): Promise<string | null> | string | null;
}

export const NOTION_EXPORT_LIMITS = {
  maxPages: 20_000,
  maxBlocks: 500_000,
  maxDepth: 64,
};

const SOURCE = 'notion';
const decoder = new TextDecoder('utf-8');

// ---------------------------------------------------------------------------------------------
// Pass 1: inventory

interface PropertyCell {
  name: string;
  /** Notion's type, from `property-row-<type>`. */
  type: string;
  text: string;
  options: { name: string; color: Color }[];
  datetime: string[];
  checked: boolean;
  href: string | null;
}

interface DatabaseInfo {
  notionId: string;
  title: string;
  columns: string[];
  titleColumn: number;
  recordIds: string[];
  /** Title cell text by record ID, for records whose page file is missing. */
  rowTitles: Map<string, string>;
}

interface PageInfo {
  notionId: string;
  entry: string;
  title: string;
  icon?: string;
  /** The page's icon is an image MyNote cannot keep (reported once the page is written). */
  iconDropped?: boolean;
  subpages: string[];
  databases: DatabaseInfo[];
  properties: PropertyCell[];
  /** Notion IDs of the blocks in the body, so links to them can become mentions. */
  blockIds: string[];
}

const HEX_ID_AT_END = /([0-9a-f]{32})(?:\.[a-z0-9]+)?$/i;

function idFromName(name: string): string | null {
  const match = HEX_ID_AT_END.exec(name);
  return match ? normalizeNotionId(match[1]) : null;
}

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

function colorFromClasses(element: HtmlElement, prefix: string): Color {
  const name = classesOf(element)
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
  return name && (COLORS as readonly string[]).includes(name) ? (name as Color) : 'default';
}

function readPropertyCells(header: HtmlElement): PropertyCell[] {
  const table = findFirst(header, (e) => e.tag === 'table' && hasClass(e, 'properties'));
  if (!table) return [];
  return findAll(table, (e) => e.tag === 'tr' && hasClass(e, 'property-row')).map((row) => {
    const type =
      classesOf(row)
        .find((c) => c.startsWith('property-row-'))
        ?.slice('property-row-'.length) ?? 'text';
    const th = findFirst(row, (e) => e.tag === 'th');
    const td = findFirst(row, (e) => e.tag === 'td');
    const options = td
      ? findAll(td, (e) => hasClass(e, 'selected-value') || hasClass(e, 'status-value')).map(
          (span) => ({
            name: collapse(textOf(span)),
            color: colorFromClasses(span, 'select-value-color-'),
          }),
        )
      : [];
    const link = td ? findFirst(td, (e) => e.tag === 'a') : undefined;
    return {
      name: th ? collapse(textOf(th)) : '',
      type,
      text: td ? collapse(textOf(td)) : '',
      options,
      datetime: td ? findAll(td, (e) => e.tag === 'time').map((t) => t.attrs.datetime ?? '') : [],
      checked: td
        ? findFirst(td, (e) => e.tag === 'input' && hasClass(e, 'checkbox-on')) !== undefined
        : false,
      href: link?.attrs.href ?? null,
    };
  });
}

function readDatabase(div: HtmlElement): DatabaseInfo | null {
  const notionId = normalizeNotionId(div.attrs.id);
  if (!notionId) return null;
  const titleElement = findFirst(div, (e) => hasClass(e, 'collection-title'));
  const table = findFirst(div, (e) => e.tag === 'table');
  const head = table ? findFirst(table, (e) => e.tag === 'thead') : undefined;
  const columns = head
    ? findAll(head, (e) => e.tag === 'th').map((th) => collapse(textOf(th)))
    : [];
  const body = table ? findFirst(table, (e) => e.tag === 'tbody') : undefined;
  const rows = body ? childElements(body).filter((e) => e.tag === 'tr') : [];
  let titleColumn = 0;
  const recordIds: string[] = [];
  const rowTitles = new Map<string, string>();
  for (const row of rows) {
    const id = normalizeNotionId(row.attrs.id);
    if (!id) continue;
    const cells = childElements(row).filter((e) => e.tag === 'td');
    const index = cells.findIndex((c) => hasClass(c, 'cell-title'));
    if (index >= 0) titleColumn = index;
    recordIds.push(id);
    rowTitles.set(
      id,
      collapse(textOf(cells[index >= 0 ? index : 0] ?? { tag: 'td', attrs: {}, children: [] })),
    );
  }
  return {
    notionId,
    title: titleElement ? collapse(textOf(titleElement)) : '',
    columns,
    titleColumn,
    recordIds,
    rowTitles,
  };
}

function inventoryPage(entry: string, html: string): PageInfo | null {
  const doc = parseHtml(html);
  const article = findFirst(doc.body, (e) => e.tag === 'article');
  const notionId =
    normalizeNotionId(article?.attrs.id) ?? idFromName(entry.replace(/\.html$/i, ''));
  if (!notionId) return null;
  const header = article ? findFirst(article, (e) => e.tag === 'header') : undefined;
  const titleElement = header ? findFirst(header, (e) => hasClass(e, 'page-title')) : undefined;
  const iconElement = header
    ? findFirst(header, (e) => hasClass(e, 'page-header-icon'))
    : undefined;
  const pageIcon = iconElement ? headerIcon(iconElement) : null;
  const body = article ? findFirst(article, (e) => hasClass(e, 'page-body')) : undefined;
  const subpages: string[] = [];
  const databases: DatabaseInfo[] = [];
  const blockIds: string[] = [];
  if (body) {
    for (const element of findAll(body, (e) => e.attrs.id !== undefined)) {
      const id = normalizeNotionId(element.attrs.id);
      if (id) blockIds.push(id);
    }
    for (const figure of findAll(body, (e) => e.tag === 'figure' && hasClass(e, 'link-to-page'))) {
      const link = findFirst(figure, (e) => e.tag === 'a');
      const target = link ? linkedNotionId(link).pageId : null;
      // A subpage's block has the page's own ID; a "link to page" block has an ID of its own.
      if (target && target === normalizeNotionId(figure.attrs.id)) subpages.push(target);
    }
    for (const div of findAll(body, (e) => e.tag === 'div' && hasClass(e, 'collection-content'))) {
      const database = readDatabase(div);
      if (database) databases.push(database);
    }
  }
  const info: PageInfo = {
    notionId,
    entry,
    title: (titleElement ? collapse(textOf(titleElement)) : '') || doc.title,
    subpages,
    databases,
    properties: header ? readPropertyCells(header) : [],
    blockIds,
  };
  if (pageIcon?.icon) info.icon = pageIcon.icon;
  else if (pageIcon?.dropped) info.iconDropped = true;
  return info;
}

/**
 * A page header's icon: its emoji, or the emoji for one of Notion's built-in icons (PLAN.md
 * P11.12); `dropped` when the icon is an image MyNote cannot keep (page icons are text).
 */
export function headerIcon(iconElement: HtmlElement): { icon?: string; dropped: boolean } {
  const emoji = findFirst(iconElement, (e) => e.attrs['data-emoji'] !== undefined);
  const text = emoji?.attrs['data-emoji'] ?? collapse(textOf(iconElement));
  if (text && [...text].length <= 8) return { icon: text, dropped: false };
  const img = findFirst(iconElement, (e) => e.tag === 'img');
  if (!img) return { dropped: false };
  const icon = notionIconEmoji(img.attrs.src);
  return icon ? { icon, dropped: false } : { dropped: true };
}

// ---------------------------------------------------------------------------------------------
// Databases

const NOTION_TYPES: Record<string, PropertyType> = {
  text: 'text',
  number: 'number',
  select: 'select',
  multi_select: 'multiSelect',
  status: 'status',
  date: 'date',
  checkbox: 'checkbox',
  url: 'url',
};

/** Notion's export has no Status groups; its default colours say which group an option is in. */
function statusGroup(color: Color): StatusGroup {
  if (color === 'default' || color === 'gray') return 'todo';
  if (color === 'green') return 'complete';
  return 'inProgress';
}

interface BuiltDatabase {
  props: DatabaseProps;
  /** Property by column name. */
  byName: Map<string, DatabaseProperty>;
}

function buildDatabase(
  runId: string,
  info: DatabaseInfo,
  records: PageInfo[],
  report: ReportBuilder,
): BuiltDatabase {
  const cellsByName = new Map<string, PropertyCell[]>();
  for (const record of records) {
    for (const cell of record.properties) {
      const list = cellsByName.get(cell.name) ?? [];
      list.push(cell);
      cellsByName.set(cell.name, list);
    }
  }
  const names = info.columns.length > 0 ? info.columns : ['Name', ...cellsByName.keys()];
  const titleIndex = info.columns.length > 0 ? info.titleColumn : 0;
  const properties: DatabaseProperty[] = [];
  const byName = new Map<string, DatabaseProperty>();
  const used = new Set<string>();
  names.forEach((rawName, index) => {
    let name = rawName.slice(0, 200) || (index === titleIndex ? 'Name' : `Property ${index + 1}`);
    while (used.has(name)) name = `${name} (2)`.slice(0, 200);
    used.add(name);
    const id = deriveId(runId, `${info.notionId}/property/${index}`);
    if (index === titleIndex) {
      const property: DatabaseProperty = { id, name, type: 'title' };
      properties.push(property);
      byName.set(rawName, property);
      return;
    }
    const cells = cellsByName.get(rawName) ?? [];
    const notionType = cells[0]?.type ?? 'text';
    const type = NOTION_TYPES[notionType] ?? 'text';
    if (!NOTION_TYPES[notionType] && cells.length > 0) {
      report.add(
        'property-as-text',
        'Properties of types MyNote does not have yet were kept as text.',
        `${name} (${notionType.replace(/_/g, ' ')})`,
      );
    }
    const property: DatabaseProperty = { id, name, type };
    if (type === 'select' || type === 'multiSelect' || type === 'status') {
      const options: SelectOption[] = [];
      const seen = new Set<string>();
      for (const cell of cells) {
        for (const option of cell.options) {
          if (option.name === '' || seen.has(option.name)) continue;
          seen.add(option.name);
          const entry: SelectOption = {
            id: deriveId(runId, `${info.notionId}/property/${index}/option/${option.name}`),
            name: option.name.slice(0, 200),
            color: option.color,
          };
          if (type === 'status') entry.group = statusGroup(option.color);
          options.push(entry);
        }
      }
      property.options = options;
    }
    properties.push(property);
    byName.set(rawName, property);
  });
  const view = {
    id: deriveId(runId, `${info.notionId}/view`),
    name: 'Table view',
    layout: 'table' as const,
    filters: [],
    sorts: [],
    columns: properties.map((p) => ({ propertyId: p.id, visible: true })),
  };
  const props: DatabaseProps = { title: info.title.slice(0, 10_000), properties, views: [view] };
  return { props, byName };
}

function recordValues(
  built: BuiltDatabase,
  record: PageInfo,
  report: ReportBuilder,
): { values: RecordValues; createdAt?: number } {
  const values: RecordValues = {};
  let createdAt: number | undefined;
  for (const cell of record.properties) {
    if (cell.type === 'created_time' && createdAt === undefined && cell.datetime[0]) {
      const time = Date.parse(cell.datetime[0]);
      if (Number.isFinite(time)) createdAt = time;
    }
    const property = built.byName.get(cell.name);
    if (!property || property.type === 'title') continue;
    let value: unknown = null;
    switch (property.type) {
      case 'text':
        value = cell.text;
        break;
      case 'url':
        value = cell.href && parseWebUrl(cell.href) ? cell.href : cell.text;
        break;
      case 'number':
        value = cell.text === '' ? null : parseNumberText(cell.text);
        if (value === null && cell.text !== '')
          report.add(
            'invalid-value',
            'Some numbers could not be read and were left empty.',
            record.title,
          );
        break;
      case 'checkbox':
        value = cell.checked ? true : null;
        break;
      case 'date': {
        const start = cell.datetime[0] ?? '';
        const day = start.slice(0, 10);
        value = isCalendarDate(day) ? day : null;
        if (
          value !== null &&
          (start.length > 10 || cell.datetime.length > 1 || cell.text.includes('→'))
        ) {
          report.add(
            'value-simplified',
            'Dates with a time or an end date kept their first day only.',
            record.title,
          );
        }
        break;
      }
      case 'select':
      case 'status': {
        const name = cell.options[0]?.name;
        value = property.options?.find((o) => o.name === name)?.id ?? null;
        break;
      }
      case 'multiSelect': {
        const ids = cell.options
          .map((o) => property.options?.find((p) => p.name === o.name)?.id)
          .filter((id): id is string => id !== undefined);
        value = ids.length > 0 ? ids : null;
        break;
      }
    }
    const checked = checkValueForWrite(property, value);
    if (!checked.ok) {
      report.add(
        'invalid-value',
        'Some values did not fit their property and were left empty.',
        record.title,
      );
      continue;
    }
    if (checked.value !== null) values[property.id] = checked.value;
  }
  return createdAt === undefined ? { values } : { values, createdAt };
}

// ---------------------------------------------------------------------------------------------
// Pass 2: conversion

const BLOCK_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'details',
  'blockquote',
  'aside',
  'hr',
  'pre',
  'figure',
  'table',
  'div',
  'nav',
]);

class Converter {
  private readonly pages = new Map<string, PageInfo>();
  private readonly parentOf = new Map<string, string>();
  private readonly converting = new Set<string>();
  private readonly converted = new Set<string>();
  private readonly assets = new Map<string, string | null>();
  private readonly usedFiles = new Set<string>();
  private readonly origins: ImportOrigin[] = [];
  private readonly names: Map<string, string>;
  /** Every block ID in the export's page bodies. */
  private readonly blocks = new Set<string>();
  readonly report = new ReportBuilder();
  private blockCount = 0;

  constructor(
    private readonly source: ExportSource,
    private readonly options: NotionImportOptions,
  ) {
    this.names = new Map(source.names.map((n) => [n.normalize('NFC'), n]));
  }

  private local(notionId: string): string {
    return deriveId(this.options.runId, notionId);
  }

  private origin(notionId: string | null, localId: string): void {
    if (notionId) this.origins.push({ sourceSystem: SOURCE, sourceId: notionId, localId });
  }

  async plan(): Promise<NotionImportPlan> {
    const htmlNames = this.source.names.filter((n) => /\.html?$/i.test(n));
    for (const name of htmlNames.slice(0, NOTION_EXPORT_LIMITS.maxPages)) {
      this.usedFiles.add(name);
      let info: PageInfo | null = null;
      try {
        info = inventoryPage(name, decoder.decode(await this.source.read(name)));
      } catch (error) {
        if (!(error instanceof HtmlLimitError)) throw error;
      }
      if (!info) {
        this.report.add(
          'page-unreadable',
          'Some files were not Notion pages and were skipped.',
          name,
        );
        continue;
      }
      if (this.pages.has(info.notionId)) continue;
      this.pages.set(info.notionId, info);
      for (const id of info.blockIds) this.blocks.add(id);
    }
    if (htmlNames.length > NOTION_EXPORT_LIMITS.maxPages) {
      this.report.add(
        'page-unreadable',
        `Only the first ${NOTION_EXPORT_LIMITS.maxPages} pages were imported.`,
      );
    }
    // Parents come from the pages themselves: subpage blocks and database rows; then folders.
    for (const page of this.pages.values()) {
      for (const child of page.subpages)
        if (!this.parentOf.has(child)) this.parentOf.set(child, page.notionId);
      for (const database of page.databases) {
        for (const record of database.recordIds)
          if (!this.parentOf.has(record)) this.parentOf.set(record, database.notionId);
      }
    }
    for (const page of this.pages.values()) {
      if (this.parentOf.has(page.notionId)) continue;
      const folder = posix.dirname(page.entry);
      const folderId = folder === '.' ? null : idFromName(posix.basename(folder));
      if (folderId && this.pages.has(folderId) && folderId !== page.notionId)
        this.parentOf.set(page.notionId, folderId);
    }
    const roots: ImportBlock[] = [];
    for (const page of this.pages.values()) {
      const parent = this.parentOf.get(page.notionId);
      const parentKnown =
        parent !== undefined && (this.pages.has(parent) || this.databaseOwner(parent) !== null);
      if (parentKnown) continue;
      const block = await this.convertPage(page.notionId, 0, null);
      if (block) roots.push(block);
    }
    // Pages left over (a cycle of parents): import them at the top level.
    for (const page of this.pages.values()) {
      if (this.converted.has(page.notionId)) continue;
      const block = await this.convertPage(page.notionId, 0, null);
      if (block) roots.push(block);
    }
    for (const name of this.source.names) {
      if (this.usedFiles.has(name) || /\.csv$/i.test(name)) continue;
      this.report.add(
        'file-skipped',
        'Some files in the export are not used by any page and were skipped.',
        posix.basename(name),
      );
    }
    return { roots, origins: this.origins, report: this.report.result() };
  }

  private databaseOwner(databaseId: string): PageInfo | null {
    for (const page of this.pages.values()) {
      if (page.databases.some((d) => d.notionId === databaseId)) return page;
    }
    return null;
  }

  private async convertPage(
    notionId: string,
    depth: number,
    database: BuiltDatabase | null,
  ): Promise<ImportBlock | null> {
    const info = this.pages.get(notionId);
    if (!info || this.converting.has(notionId) || this.converted.has(notionId)) return null;
    if (depth > NOTION_EXPORT_LIMITS.maxDepth) return null;
    this.converting.add(notionId);
    this.converted.add(notionId);
    try {
      const doc = parseHtml(decoder.decode(await this.source.read(info.entry)));
      const article = findFirst(doc.body, (e) => e.tag === 'article');
      const body = article ? findFirst(article, (e) => hasClass(e, 'page-body')) : undefined;
      const ctx: PageContext = { page: info, depth, placed: new Set() };
      const children = body ? await this.convertChildren(body, ctx, notionId) : [];
      // Subpages found only by folder: after the body.
      for (const child of this.pages.values()) {
        if (this.parentOf.get(child.notionId) === notionId && !ctx.placed.has(child.notionId)) {
          const block = await this.convertPage(child.notionId, depth + 1, null);
          if (block) children.push(block);
        }
      }
      const props: Record<string, unknown> = { title: info.title.slice(0, 10_000) };
      if (info.icon) props.icon = info.icon;
      if (info.iconDropped) {
        this.report.add(
          'icon-dropped',
          'Page icons that are images were left out (MyNote keeps emoji icons).',
          info.title,
        );
      }
      let createdAt: number | undefined;
      if (database) {
        const record = recordValues(database, info, this.report);
        if (Object.keys(record.values).length > 0) props.values = record.values;
        createdAt = record.createdAt;
        this.report.records++;
      } else {
        this.report.pages++;
      }
      const id = this.local(notionId);
      this.origin(notionId, id);
      return { id, type: 'page', props, content: null, children, createdAt };
    } finally {
      this.converting.delete(notionId);
    }
  }

  private inlineContext(ctx: PageContext): InlineContext {
    return {
      pageId: (notionId) =>
        this.pages.has(notionId) || this.blocks.has(notionId) ? this.local(notionId) : null,
      unresolved: (label) =>
        this.report.add(
          'unresolved-link',
          'Links to Notion pages outside the export were kept as text.',
          label || ctx.page.title,
        ),
    };
  }

  private nextId(
    notionId: string | null,
    fallbackKey: string,
  ): { id: string; notionId: string | null } {
    const id = notionId ? this.local(notionId) : deriveId(this.options.runId, fallbackKey);
    this.origin(notionId, id);
    return { id, notionId };
  }

  private textBlock(
    type: string,
    element: HtmlElement,
    content: Inline[],
    key: string,
    extra: Record<string, unknown> = {},
    children: ImportBlock[] = [],
  ): ImportBlock {
    const { id } = this.nextId(normalizeNotionId(element.attrs.id), key);
    if (content.every((item) => item.type === 'text' && item.text.trim() === '')) content = [];
    const props: Record<string, unknown> = { ...extra };
    const color = classesOf(element)
      .find((c) => c.startsWith('block-color-'))
      ?.slice('block-color-'.length);
    if (color) Object.assign(props, notionColor(color));
    this.blockCount++;
    return { id, type, props, content, children };
  }

  /** A block without rich text (divider, code): its ID and the block count, as for text blocks. */
  private plainBlock(
    type: string,
    element: HtmlElement,
    key: string,
    props: Record<string, unknown>,
    content: Inline[] | null,
  ): ImportBlock {
    const { id } = this.nextId(normalizeNotionId(element.attrs.id), key);
    this.blockCount++;
    return { id, type, props, content, children: [] };
  }

  /**
   * A Notion column list: its columns side by side, each holding its blocks. Widths come from
   * `data-notion-column-ratio` (else the inline `width:%`). A column that converts to no blocks is
   * left out; with fewer than two left, the blocks follow one another as plain blocks.
   */
  private async convertColumns(
    element: HtmlElement,
    ctx: PageContext,
    key: string,
  ): Promise<ImportBlock[]> {
    const parts = childElements(element).filter((e) => hasClass(e, 'column'));
    const converted: { element: HtmlElement; blocks: ImportBlock[] }[] = [];
    for (const [index, part] of parts.entries()) {
      const blocks = await this.convertChildren(part, ctx, `${key}/${index}`);
      if (blocks.length > 0) converted.push({ element: part, blocks });
    }
    if (converted.length < 2) {
      if (converted.length === 1 || parts.length > 1)
        this.report.add(
          'columns-flattened',
          'A column layout with fewer than two columns of content was imported as plain blocks.',
          ctx.page.title,
        );
      return converted.flatMap((c) => c.blocks);
    }
    const widths = columnWidthsFromShares(converted.map((c) => columnShare(c.element)));
    const list = this.plainBlock('columnList', element, key, {}, null);
    list.children = converted.map((c, index) => {
      const width = widths[index];
      const column = this.plainBlock(
        'column',
        c.element,
        `${key}/column/${index}`,
        width === undefined ? {} : { width },
        null,
      );
      column.children = c.blocks;
      return column;
    });
    return [list];
  }

  private fallback(
    element: HtmlElement,
    key: string,
    sourceType: string,
    text: string,
    source: Record<string, unknown> = {},
    children: ImportBlock[] = [],
  ): ImportBlock {
    const { id, notionId } = this.nextId(normalizeNotionId(element.attrs.id), key);
    this.blockCount++;
    return {
      id,
      type: 'fallback',
      props: {
        sourceSystem: SOURCE,
        sourceType,
        text: text.slice(0, 100_000),
        source: { id: notionId, ...source },
      },
      content: null,
      children,
    };
  }

  private async convertChildren(
    container: HtmlElement,
    ctx: PageContext,
    key: string,
  ): Promise<ImportBlock[]> {
    const out: ImportBlock[] = [];
    let index = 0;
    for (const node of container.children) {
      index++;
      if (this.blockCount >= NOTION_EXPORT_LIMITS.maxBlocks) break;
      if (typeof node === 'string') {
        if (node.trim() !== '') {
          const { id } = this.nextId(null, `${key}/${index}`);
          out.push({
            id,
            type: 'paragraph',
            props: {},
            content: [{ type: 'text', text: node.trim(), styles: {} }],
            children: [],
          });
        }
        continue;
      }
      out.push(...(await this.convertElement(node, ctx, `${key}/${index}`, out)));
    }
    return out;
  }

  private async convertElement(
    element: HtmlElement,
    ctx: PageContext,
    key: string,
    before: readonly ImportBlock[],
  ): Promise<ImportBlock[]> {
    const inline = (nodes: HtmlElement | readonly (HtmlElement | string)[]) =>
      inlineOf(
        Array.isArray(nodes) ? nodes : (nodes as HtmlElement).children,
        this.inlineContext(ctx),
      );
    const classes = classesOf(element);
    switch (element.tag) {
      case 'p':
        return [this.textBlock('paragraph', element, inline(element), key)];
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const level = Math.min(Number(element.tag[1]), 3);
        return [this.textBlock('heading', element, inline(element), key, { level })];
      }
      case 'ul':
      case 'ol':
        return this.convertList(element, ctx, key, before);
      case 'details': {
        const summary = childElements(element).find((e) => e.tag === 'summary');
        const indented = childElements(element).find((e) => hasClass(e, 'indented'));
        const children = indented ? await this.convertChildren(indented, ctx, key) : [];
        const heading = summary
          ? childElements(summary).find((e) => /^h[1-6]$/.test(e.tag))
          : undefined;
        if (heading) {
          const level = Math.min(Number(heading.tag[1]), 3);
          const props = { level };
          const block = this.textBlock(
            'toggleHeading',
            element,
            inline(heading),
            key,
            props,
            children,
          );
          if (!normalizeNotionId(element.attrs.id) && normalizeNotionId(heading.attrs.id)) {
            // Notion puts a toggle heading's ID on the heading inside the summary.
            block.id = this.local(normalizeNotionId(heading.attrs.id)!);
            this.origin(normalizeNotionId(heading.attrs.id), block.id);
          }
          return [block];
        }
        return [
          this.textBlock(
            'toggleListItem',
            element,
            summary ? inline(summary) : [],
            key,
            {},
            children,
          ),
        ];
      }
      case 'blockquote':
        return [this.textBlock('quote', element, inline(element), key)];
      case 'aside': {
        if (!classes.includes('callout')) break;
        const parts = childElements(element);
        const body = parts[parts.length - 1];
        const blocks = body ? await this.convertChildren(body, ctx, key) : [];
        // The first paragraph is the callout's own text; the rest are blocks inside it.
        const first = blocks[0];
        let content: Inline[] = [];
        if (first?.type === 'paragraph' && first.children.length === 0) {
          content = first.content as Inline[];
          blocks.shift();
        }
        const icon = calloutIcon(element.attrs['data-notion-callout-icon'] ?? '');
        const props = {
          ...notionColor(element.attrs['data-notion-callout-background'] ?? ''),
          ...(icon === null || icon === DEFAULT_CALLOUT_ICON ? {} : { icon }),
        };
        return [this.textBlock('callout', element, content, key, props, blocks)];
      }
      case 'hr':
        return [this.plainBlock('divider', element, key, {}, null)];
      case 'pre': {
        const code = findFirst(element, (e) => e.tag === 'code');
        const language = (element.attrs['data-notion-code-syntax'] ?? '').trim().slice(0, 100);
        // "Wrap code" is on unless the <pre> lacks Notion's `code-wrap` class.
        const noWrap = !classes.includes('code-wrap');
        return [
          this.plainBlock(
            'codeBlock',
            element,
            key,
            { ...(language ? { language } : {}), ...(noWrap ? { wrap: false } : {}) },
            codeContent(textOf(code ?? element).slice(0, 1_000_000)),
          ),
        ];
      }
      case 'nav':
        if (classes.includes('table_of_contents'))
          return [this.fallback(element, key, 'table_of_contents', '')];
        break;
      case 'table':
        if (classes.includes('simple-table')) return [this.convertTable(element, ctx, key)];
        break;
      case 'figure':
        return this.convertFigure(element, ctx, key);
      case 'div': {
        if (classes.includes('collection-content')) {
          const block = await this.convertDatabase(element, ctx, key);
          return block ? [block] : [];
        }
        if (classes.includes('column-list')) return this.convertColumns(element, ctx, key);
        // Wrappers (`indented`, unknown containers): their blocks, in order.
        return this.convertChildren(element, ctx, key);
      }
    }
    // Anything else keeps its text as a paragraph, or is left out when it has none.
    this.report.add(
      'unsupported-type',
      `Notion ${element.tag} blocks were imported as plain text.`,
      ctx.page.title,
    );
    if (textOf(element).trim() === '') return [];
    return [this.textBlock('paragraph', element, inline(element), key)];
  }

  private async convertList(
    list: HtmlElement,
    ctx: PageContext,
    key: string,
    before: readonly ImportBlock[],
  ): Promise<ImportBlock[]> {
    const classes = classesOf(list);
    const kind = classes.includes('to-do-list')
      ? 'checkListItem'
      : list.tag === 'ol'
        ? 'numberedListItem'
        : 'bulletListItem';
    const out: ImportBlock[] = [];
    const items = childElements(list).filter((e) => e.tag === 'li');
    for (const [i, item] of items.entries()) {
      const itemKey = `${key}/${i}`;
      const inlineNodes: (HtmlElement | string)[] = [];
      const blockNodes: HtmlElement[] = [];
      let checked = false;
      for (const child of item.children) {
        if (typeof child !== 'string' && child.tag === 'input') {
          checked = hasClass(child, 'checkbox-on');
          continue;
        }
        if (typeof child !== 'string' && BLOCK_TAGS.has(child.tag)) blockNodes.push(child);
        else inlineNodes.push(child);
      }
      // A to-do's text is in a span; leading spaces around the box are markup.
      const text =
        kind === 'checkListItem'
          ? inlineOf(trimEdges(inlineNodes), this.inlineContext(ctx))
          : inlineOf(inlineNodes, this.inlineContext(ctx));
      const children: ImportBlock[] = [];
      for (const [j, node] of blockNodes.entries()) {
        children.push(...(await this.convertElement(node, ctx, `${itemKey}/${j}`, children)));
      }
      const props: Record<string, unknown> = {};
      if (kind === 'checkListItem') props.checked = checked;
      if (kind === 'numberedListItem' && i === 0) {
        const start = Number(list.attrs.start ?? '1');
        const previous = before[before.length - 1];
        if (Number.isInteger(start) && start > 1 && previous?.type !== 'numberedListItem')
          props.start = start;
      }
      // The list element carries the item's ID when it has one item (Notion writes one list per item).
      const idSource = items.length === 1 ? list : item;
      out.push(this.textBlock(kind, idSource, text, itemKey, props, children));
    }
    return out;
  }

  private convertTable(table: HtmlElement, ctx: PageContext, key: string): ImportBlock {
    const { id } = this.nextId(normalizeNotionId(table.attrs.id), key);
    const head = childElements(table).find((e) => e.tag === 'thead');
    const body = childElements(table).find((e) => e.tag === 'tbody');
    const headRows = head ? childElements(head).filter((e) => e.tag === 'tr') : [];
    const bodyRows = body ? childElements(body).filter((e) => e.tag === 'tr') : [];
    const rows = [...headRows, ...bodyRows];
    const width = Math.max(
      0,
      ...rows.map((r) => childElements(r).filter((c) => c.tag === 'td' || c.tag === 'th').length),
    );
    const firstCells = rows.map((r) =>
      childElements(r).find((c) => c.tag === 'td' || c.tag === 'th'),
    );
    const headerCol =
      bodyRows.length > 0 &&
      bodyRows.every(
        (r) => childElements(r).find((c) => c.tag === 'td' || c.tag === 'th')?.tag === 'th',
      );
    const columns = Array.from({ length: width }, (_, c) => {
      const cell = firstCells[0]
        ? childElements(rows[0]!).filter((x) => x.tag === 'td' || x.tag === 'th')[c]
        : undefined;
      const px = /width:\s*([\d.]+)px/.exec(cell?.attrs.style ?? '');
      const column: { id: string; width?: number } = {
        id: deriveId(this.options.runId, `${id}/column/${c}`),
      };
      if (px && Number(px[1]) > 0) column.width = Math.round(Number(px[1]));
      return column;
    });
    const grid: Record<string, unknown> = {
      columns,
      rows: rows.map((row, r) => {
        const cells = childElements(row).filter((c) => c.tag === 'td' || c.tag === 'th');
        return {
          id: deriveId(this.options.runId, `${id}/row/${r}`),
          cells: Array.from({ length: width }, (_, c) => ({
            id: deriveId(this.options.runId, `${id}/cell/${r}/${c}`),
            content: cells[c] ? inlineOf(cells[c].children, this.inlineContext(ctx)) : [],
          })),
        };
      }),
    };
    if (headRows.length > 0) grid.headerRows = headRows.length;
    if (headerCol) grid.headerCols = 1;
    this.blockCount++;
    return { id, type: 'table', props: {}, content: grid, children: [] };
  }

  /** An export file a page links to, as its entry name, or null for web links and unknown files. */
  private resolveFile(href: string, ctx: PageContext): string | null {
    if (href === '' || parseWebUrl(href) || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
    let path = href.split('#')[0]!.split('?')[0]!;
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep it as written.
    }
    const joined = posix.normalize(
      posix.join(posix.dirname(ctx.page.entry), path.replace(/\\/g, '/')),
    );
    if (joined.startsWith('../') || joined === '..' || posix.isAbsolute(joined)) return null;
    return this.names.get(joined.normalize('NFC')) ?? null;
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
    this.assets.set(entry, id);
    return id;
  }

  private async convertFigure(
    figure: HtmlElement,
    ctx: PageContext,
    key: string,
  ): Promise<ImportBlock[]> {
    const classes = classesOf(figure);
    const captionElement = childElements(figure).find((e) => e.tag === 'figcaption');
    const caption = captionElement ? textOf(captionElement).trim().slice(0, 10_000) : '';
    const block = (type: string, props: Record<string, unknown>): ImportBlock => {
      const { id } = this.nextId(normalizeNotionId(figure.attrs.id), key);
      this.blockCount++;
      return { id, type, props, content: null, children: [] };
    };

    if (classes.includes('link-to-page')) {
      const link = findFirst(figure, (e) => e.tag === 'a');
      const target = link ? linkedNotionId(link).pageId : null;
      if (
        target &&
        target === normalizeNotionId(figure.attrs.id) &&
        this.parentOf.get(target) === ctx.page.notionId
      ) {
        ctx.placed.add(target);
        const page = await this.convertPage(target, ctx.depth + 1, null);
        if (page) return [page];
      }
      // A link to a page elsewhere: a paragraph holding a mention (or the title as text).
      return [
        this.textBlock(
          'paragraph',
          figure,
          link ? inlineOf([link], this.inlineContext(ctx)) : [],
          key,
        ),
      ];
    }
    if (classes.includes('equation')) {
      const tex = (figure.attrs['data-notion-equation'] ?? textOf(figure)).trim();
      return [
        this.plainBlock(
          'equation',
          figure,
          key,
          {},
          codeContent(tex.slice(0, MAX_EQUATION_LENGTH)),
        ),
      ];
    }
    if (classes.includes('image')) {
      const img = findFirst(figure, (e) => e.tag === 'img');
      const link = findFirst(figure, (e) => e.tag === 'a');
      const href = link?.attrs.href ?? img?.attrs.src ?? '';
      const entry = this.resolveFile(href, ctx);
      const assetId = entry ? await this.asset(entry) : null;
      if (assetId) {
        const props: Record<string, unknown> = {
          assetId,
          name: posix.basename(entry!).slice(0, 1_000),
        };
        if (caption) props.caption = caption;
        // Notion writes the width the image was resized to (or shown at) on the <img>.
        const width = imageWidth(Number(/width:\s*([\d.]+)px/.exec(img?.attrs.style ?? '')?.[1]));
        if (width !== undefined) props.width = width;
        return [block('image', props)];
      }
      this.report.add(
        'missing-file',
        'Some images were not in the export and were kept as links.',
        ctx.page.title,
      );
      return this.linkParagraph(figure, href, caption, ctx, key);
    }
    const bookmark = findFirst(figure, (e) => e.tag === 'a' && hasClass(e, 'bookmark'));
    if (bookmark) {
      const url = bookmark.attrs.href ?? '';
      if (parseWebUrl(url)) {
        const title = collapse(
          textOf(
            findFirst(bookmark, (e) => hasClass(e, 'bookmark-title')) ?? {
              tag: 'div',
              attrs: {},
              children: [],
            },
          ),
        );
        const description = collapse(
          textOf(
            findFirst(bookmark, (e) => hasClass(e, 'bookmark-description')) ?? {
              tag: 'div',
              attrs: {},
              children: [],
            },
          ),
        );
        const props: Record<string, unknown> = { url };
        if (title || caption) props.title = (title || caption).slice(0, 10_000);
        if (description) props.description = description.slice(0, 10_000);
        return [block('bookmark', props)];
      }
    }
    // Files, video, audio, PDFs and embeds: a link in `div.source`.
    const sourceLink = findFirst(figure, (e) => e.tag === 'a');
    if (sourceLink) {
      const href = sourceLink.attrs.href ?? '';
      const entry = this.resolveFile(href, ctx);
      if (entry) {
        const assetId = await this.asset(entry);
        if (assetId) {
          const name =
            (sourceLink.attrs['data-notion-file'] ?? posix.basename(entry)).slice(0, 1_000) ||
            posix.basename(entry);
          const props: Record<string, unknown> = { assetId, name };
          if (caption) props.caption = caption;
          return [block('file', props)];
        }
      }
      if (parseWebUrl(href)) {
        if (youTubeVideoId(href)) return [block('embed', { url: href })];
        const props: Record<string, unknown> = { url: href };
        if (caption) props.title = caption;
        return [block('bookmark', props)];
      }
      this.report.add(
        'missing-file',
        'Some files were not in the export and were kept as links.',
        ctx.page.title,
      );
      return this.linkParagraph(figure, href, caption, ctx, key);
    }
    // Embeds (Google Docs, Sheets, Maps…) export only their address, in `div.source`, with no
    // link: a bookmark, or an embed for a YouTube video (PLAN.md P11.12).
    const web = webLinkBlock(figureSource(figure), caption ? { title: caption } : {});
    if (web) return [block(web.type, web.props)];
    this.report.add(
      'unsupported-type',
      'Notion figure blocks were imported as plain text.',
      ctx.page.title,
    );
    const text = textOf(figure).trim();
    return text
      ? [this.textBlock('paragraph', figure, [{ type: 'text', text, styles: {} }], key)]
      : [];
  }

  private linkParagraph(
    figure: HtmlElement,
    href: string,
    caption: string,
    ctx: PageContext,
    key: string,
  ): ImportBlock[] {
    const label = caption || href;
    if (!label) return [];
    const content: Inline[] = parseWebUrl(href)
      ? [{ type: 'link', href, content: [{ type: 'text', text: label, styles: {} }] }]
      : [{ type: 'text', text: label, styles: {} }];
    void ctx;
    return [this.textBlock('paragraph', figure, content, key)];
  }

  private async convertDatabase(
    div: HtmlElement,
    ctx: PageContext,
    key: string,
  ): Promise<ImportBlock | null> {
    const info = readDatabase(div);
    if (!info) {
      this.report.add('unsupported-type', 'A database without an ID was left out.', ctx.page.title);
      return null;
    }
    const records = info.recordIds
      .map((id) => this.pages.get(id))
      .filter((p): p is PageInfo => p !== undefined);
    const built = buildDatabase(this.options.runId, info, records, this.report);
    if (!databasePropsSchema.safeParse(built.props).success) {
      this.report.add(
        'unsupported-type',
        'A database could not be read and was left out.',
        info.title || ctx.page.title,
      );
      return null;
    }
    const children: ImportBlock[] = [];
    for (const recordId of info.recordIds) {
      if (this.parentOf.get(recordId) !== info.notionId) continue;
      const page = this.pages.has(recordId)
        ? await this.convertPage(recordId, ctx.depth + 1, built)
        : null;
      if (page) {
        children.push(page);
        continue;
      }
      if (this.converted.has(recordId)) continue;
      // The record's own page is not in the export: keep its title from the table.
      this.report.add(
        'missing-page',
        'Some records had no page in the export; only their titles were imported.',
        info.title || ctx.page.title,
      );
      const id = this.local(recordId);
      this.origin(recordId, id);
      this.report.records++;
      children.push({
        id,
        type: 'page',
        props: { title: (info.rowTitles.get(recordId) ?? '').slice(0, 10_000) },
        content: null,
        children: [],
      });
    }
    const id = this.local(info.notionId);
    this.origin(info.notionId, id);
    this.report.databases++;
    void key;
    return { id, type: 'database', props: built.props, content: null, children };
  }

  finish(plan: NotionImportPlan): NotionImportPlan {
    this.report.blocks = this.blockCount;
    return { ...plan, report: this.report.result() };
  }
}

interface PageContext {
  page: PageInfo;
  depth: number;
  /** Subpages placed by their block in this page's body. */
  placed: Set<string>;
}

/** Nodes without the whitespace-only strings at either end. */
function trimEdges(nodes: (HtmlElement | string)[]): (HtmlElement | string)[] {
  let start = 0;
  let end = nodes.length;
  while (start < end && typeof nodes[start] === 'string' && (nodes[start] as string).trim() === '')
    start++;
  while (
    end > start &&
    typeof nodes[end - 1] === 'string' &&
    (nodes[end - 1] as string).trim() === ''
  )
    end--;
  return nodes.slice(start, end);
}

/** Reads a whole Notion HTML export and returns what to write, with its report. */
export async function planNotionImport(
  source: ExportSource,
  options: NotionImportOptions,
): Promise<NotionImportPlan> {
  const converter = new Converter(source, options);
  return converter.finish(await converter.plan());
}

/** A Notion column's share of its row: `data-notion-column-ratio`, else the inline `width:%`. */
function columnShare(column: HtmlElement): number | undefined {
  const ratio = Number(column.attrs['data-notion-column-ratio']);
  if (Number.isFinite(ratio) && ratio > 0) return ratio;
  const percent = /width:\s*([\d.]+)%/.exec(column.attrs.style ?? '');
  const value = percent ? Number(percent[1]) : NaN;
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/** The address an embed figure shows in its `div.source` (no link of its own), or ''. */
export function figureSource(figure: HtmlElement): string {
  const source = findFirst(figure, (e) => e.tag === 'div' && hasClass(e, 'source'));
  return source ? collapse(textOf(source)) : '';
}
