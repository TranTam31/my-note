// Converting a Notion journal into the Journal (ARCHITECTURE.md §14.3, PLAN.md P14.8). Pure: it
// reads the imported pages (a year page or the root, month toggles, a database or pages of weeks,
// each week a table of days) and plans weeks and days without writing anything. The store writes
// the plan in one transaction and leaves the source pages as they were.
//
// Notion journals are written by hand, so the plan trusts structure before labels: a week table's
// rows are consecutive days, its date is the one most labels agree on, and a label far from its
// row's place is read as a slip. Every guess is a notice the user reviews before anything is
// written. Text is never rewritten: a day cell is cut at its line breaks only, and the plan checks
// that the pieces join back to the cell.
import { richTextToPlain, type Inline, type LinkInline, type TextInline } from '../inline';
import { compareSiblings, type BlockRow } from '../rows';
import { addDays, daysBetween, isIsoDate, isWeekStart, weekStartOf, type IsoDate } from './dates';

/** The user's answers to the review. */
export interface ConvertChoices {
  /** The week a week page without a dated table goes to, by the page's ID. */
  weekStarts?: Record<string, IsoDate>;
  /** Week-level blocks whose heading names a day, moved into that day, by the block's ID. */
  intoDay?: Record<string, IsoDate>;
}

export type ConvertNoticeKind =
  /** Month toggles outside a year page: the year is a guess. */
  | 'year'
  /** A row's label names another day than its place in the table: placed by its place. */
  | 'label'
  /** A row with writing but no date: placed by its place in the table. */
  | 'no-label'
  /** A week page without a dated table: its week is guessed from its neighbours. */
  | 'no-table'
  /** A week-level heading that names a day: it may belong in that day. */
  | 'date-heading'
  /** A week page whose rows are a copy of another week's: taken once. */
  | 'copy'
  /** A day or a block written twice with the same text: taken once. */
  | 'same'
  /** A day written in two places with different text: both kept, in source order. */
  | 'two-places'
  /** A block found only in a copied week page: placed in a week the user can change. */
  | 'only-in-copy'
  /** A week from two pages (a week cut by a month's end): merged, the earlier half first. */
  | 'merged'
  /** A date after today: probably a slip. */
  | 'future'
  /** Something under the journal that is not a year, a month or a week: left where it is. */
  | 'left';

export interface ConvertNotice {
  /** Stable across runs of the same source and choices. */
  key: string;
  kind: ConvertNoticeKind;
  /** The source block the notice is about (a week page, or the block left out). */
  sourceId: string;
  /** Where it is, e.g. "2025 › Tháng 7 › Tuần 1". */
  path: string;
  message: string;
  /** The day or week it was placed in. */
  date?: IsoDate;
  weekStart?: IsoDate;
  /** For `date-heading`: the block, and the day its heading names. */
  blockId?: string;
  /** What the user can change: the page's week (`no-table`, `only-in-copy`) or a block's day. */
  choice?: 'weekStart' | 'intoDay';
}

/** A block of the converted Journal: a copy of a source block and its subtree, or a new paragraph. */
export type PlannedBlock =
  { kind: 'copy'; sourceId: string } | { kind: 'paragraph'; content: Inline[] };

export interface PlannedDay {
  date: IsoDate;
  blocks: PlannedBlock[];
}

export interface PlannedWeek {
  weekStart: IsoDate;
  title?: string;
  /** The week pages it is made from, in source order. */
  sources: string[];
  /** The week's own blocks, read before the days. */
  items: PlannedBlock[];
  /** Days with writing, in date order. */
  days: PlannedDay[];
}

export interface ConversionPlan {
  weeks: PlannedWeek[];
  /**
   * Source blocks left out as repeats, each with the block kept in its place: a mention of either
   * points to the kept block's copy in the Journal.
   */
  aliases: Record<string, string>;
  notices: ConvertNotice[];
  stats: {
    weekPages: number;
    weeks: number;
    days: number;
    paragraphs: number;
    copiedBlocks: number;
    /** Characters of source text placed, and left out as an exact repeat of text placed. */
    placedChars: number;
    repeatedChars: number;
  };
}

export interface ConvertInput {
  /** The page the journal lives under (its year pages and month toggles are its children). */
  rootId: string;
  /** Its live subtree, the root included. */
  rows: readonly BlockRow[];
  /** The local day today: dates after it are reported. */
  today: IsoDate;
  choices?: ConvertChoices;
}

/** Thrown when the plan would not give back the source text exactly (a bug, never a guess). */
export class ConversionTextError extends Error {}

const YEAR = /^\s*(\d{4})\s*$/;
const MONTH = /^\s*(?:tháng|thang|month)\s*(\d{1,2})\s*$/i;
const WEEK = /^\s*(?:tuần|tuan|week)\s*(\d{1,2})\s*(?:[-–—:·|]\s*)?(.*)$/i;
/** A row label's date: `22/2`, `17//1` (a slip), `2/9/2025` or a bare day `19`. */
const LABEL_DATE = /^\s*(\d{1,2})(?:\s*\/+\s*(\d{1,2}))?(?:\s*\/\s*(\d{4}|\d{2}))?(?!\d)/;
const LABEL_SEPARATOR = /^[\s\-–—:,.]*/;
/** A date inside a heading: `16/10`. */
const HEADING_DATE = /(?<!\d)(\d{1,2})\/(\d{1,2})(?!\d)/;
const HEADING_TYPES = new Set(['heading', 'toggleHeading', 'toggleListItem']);
/** Blocks that never go in the Journal: a copy holds a mention of them instead. */
export const PAGE_TYPES: ReadonlySet<string> = new Set(['page', 'database']);
/** A label may differ from its row's place by this many days and still be read as written. */
const LABEL_SLACK = 3;

// ---------------------------------------------------------------------------------------------
// Inline content

/** Characters an item adds to the plain text (as `richTextToPlain` counts them). */
function plainLength(item: Inline): number {
  switch (item.type) {
    case 'text':
      return item.text.length;
    case 'link':
      return richTextToPlain(item.content).length;
    case 'webMention':
      return item.title.length;
    case 'equation':
      return item.expression.length;
    case 'mention':
      return 0;
  }
}

/** Joins neighbouring text items with the same styles; drops empty ones. */
function tidy(content: readonly Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const item of content) {
    if (item.type === 'text' && item.text === '') continue;
    if (item.type === 'link' && item.content.every((t) => t.text === '')) continue;
    const last = out.at(-1);
    if (
      item.type === 'text' &&
      last?.type === 'text' &&
      JSON.stringify(last.styles) === JSON.stringify(item.styles)
    ) {
      out[out.length - 1] = { ...last, text: last.text + item.text };
    } else {
      out.push(item);
    }
  }
  return out;
}

/** Cuts rich text at its line breaks; a link holding one is cut into two links. */
export function splitLines(content: readonly Inline[]): Inline[][] {
  const lines: Inline[][] = [[]];
  const pushText = (parts: string[], make: (text: string) => Inline) => {
    parts.forEach((part, i) => {
      if (i > 0) lines.push([]);
      if (part !== '') lines.at(-1)!.push(make(part));
    });
  };
  for (const item of content) {
    if (item.type === 'text') {
      pushText(item.text.split('\n'), (text) => ({ ...item, text }));
    } else if (item.type === 'link') {
      // Each line keeps its own piece of the link.
      let piece: TextInline[] = [];
      const flush = () => {
        if (piece.length > 0) lines.at(-1)!.push({ ...item, content: piece });
        piece = [];
      };
      for (const text of item.content) {
        text.text.split('\n').forEach((part, i) => {
          if (i > 0) {
            flush();
            lines.push([]);
          }
          if (part !== '') piece.push({ ...text, text: part });
        });
      }
      flush();
    } else {
      lines.at(-1)!.push(item);
    }
  }
  return lines;
}

/** Rich text without its first `count` plain characters (only text and link text is cut). */
function dropChars(content: readonly Inline[], count: number): Inline[] {
  let left = count;
  const out: Inline[] = [];
  for (const item of content) {
    if (left <= 0) {
      out.push(item);
      continue;
    }
    if (item.type === 'text') {
      if (item.text.length <= left) left -= item.text.length;
      else {
        out.push({ ...item, text: item.text.slice(left) });
        left = 0;
      }
    } else if (item.type === 'link') {
      const kept: TextInline[] = [];
      for (const text of item.content) {
        if (left <= 0) kept.push(text);
        else if (text.text.length <= left) left -= text.text.length;
        else {
          kept.push({ ...text, text: text.text.slice(left) });
          left = 0;
        }
      }
      if (kept.length > 0) out.push({ ...item, content: kept });
    } else if (plainLength(item) === 0) {
      out.push(item);
    } else {
      // An atomic item cannot be cut: keep it, and the text check reports the mismatch.
      out.push(item);
      left = 0;
    }
  }
  return out;
}

const NEWLINE: TextInline = { type: 'text', text: '\n', styles: {} };

function joinLines(lines: readonly (readonly Inline[])[]): Inline[] {
  return tidy(lines.flatMap((line, i) => (i === 0 ? [...line] : [NEWLINE, ...line])));
}

function italic(content: readonly Inline[]): Inline[] {
  const style = (t: TextInline): TextInline => ({ ...t, styles: { ...t.styles, italic: true } });
  return content.map((item) =>
    item.type === 'text'
      ? style(item)
      : item.type === 'link'
        ? ({ ...item, content: item.content.map(style) } satisfies LinkInline)
        : item,
  );
}

/** Whether rich text holds anything but white space. */
function hasWriting(content: readonly Inline[]): boolean {
  return content.some((item) => (item.type === 'text' ? item.text.trim() !== '' : true));
}

/**
 * A day cell as paragraphs: each line starting with "- " starts one (the dash kept), and any other
 * line joins the paragraph above with a line break, as it read in the cell.
 */
export function cellParagraphs(content: readonly Inline[]): Inline[][] {
  const paragraphs: Inline[][][] = [];
  for (const line of splitLines(content)) {
    const starts = richTextToPlain(line).startsWith('- ');
    if (starts || paragraphs.length === 0) paragraphs.push([line]);
    else paragraphs.at(-1)!.push(line);
  }
  return paragraphs.map(joinLines);
}

// ---------------------------------------------------------------------------------------------
// Keys and text

/**
 * JSON with sorted keys and without `id` keys (table rows and cells): equal for equal blocks. A
 * mention of a block inside the journal is written as what it points to, since a copied week
 * page's mentions point to its own copies of the same headings.
 */
function stableKey(value: unknown, mentioned: (targetId: string) => string | undefined): string {
  return JSON.stringify(value, (key, v: unknown) => {
    if (key === 'id') return undefined;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const record = v as Record<string, unknown>;
      if (record.type === 'mention' && typeof record.targetId === 'string') {
        const target = mentioned(record.targetId);
        if (target !== undefined) return { type: 'mention', target };
      }
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
      );
    }
    return v;
  });
}

/** The plain text a block holds, as the conversion counts it. */
export function rowPlain(row: BlockRow): string {
  if (Array.isArray(row.content)) return richTextToPlain(row.content as Inline[]);
  if (row.type === 'table' && row.content && typeof row.content === 'object') {
    const grid = row.content as { rows?: { cells: { content: Inline[] }[] }[] };
    return (grid.rows ?? [])
      .map((r) => r.cells.map((c) => richTextToPlain(c.content)).join('\t'))
      .join('\n');
  }
  const title = (row.props as { title?: unknown } | null)?.title;
  return typeof title === 'string' ? title : '';
}

// ---------------------------------------------------------------------------------------------
// The source

interface WeekPage {
  row: BlockRow;
  order: number;
  path: string;
  /** The month container it is in, and its place there. */
  container: string;
  place: number;
  year: number;
  month: number;
  number?: number;
  title?: string;
  table?: BlockRow;
  items: BlockRow[];
}

interface DayRow {
  index: number;
  date: IsoDate;
  /** The label's note (the text after the date), in italics, and the cell's paragraphs. */
  note: Inline[];
  paragraphs: Inline[][];
  /** Equal for two rows with the same writing. */
  key: string;
  chars: number;
  written: boolean;
}

interface ParsedRow {
  index: number;
  /** The label's first line, for messages. */
  labelText: string;
  labelDate: IsoDate | undefined;
  note: Inline[];
  paragraphs: Inline[][];
  key: string;
  chars: number;
  written: boolean;
}

interface DatedTable {
  page: WeekPage;
  rows: DayRow[];
  /** The week most of its rows fall in. */
  mainWeek: IsoDate;
  /** The page whose table this one copies, if any. */
  copyOf?: WeekPage;
}

function pageTitle(row: BlockRow): string {
  const title = (row.props as { title?: unknown } | null)?.title;
  return typeof title === 'string' ? title : '';
}

function blockText(row: BlockRow): string {
  return row.type === 'page' || row.type === 'database'
    ? pageTitle(row)
    : Array.isArray(row.content)
      ? richTextToPlain(row.content as Inline[])
      : '';
}

/** The year whose `month` lies nearest to `year`-`month` of the context. */
function nearestYear(month: number, context: { year: number; month: number }): number {
  let best = context.year;
  let distance = Infinity;
  for (const year of [context.year - 1, context.year, context.year + 1]) {
    const d = Math.abs(year * 12 + month - (context.year * 12 + context.month));
    if (d < distance) {
      distance = d;
      best = year;
    }
  }
  return best;
}

function isoOf(year: number, month: number, day: number): IsoDate | undefined {
  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return isIsoDate(date) ? date : undefined;
}

function monthOf(date: IsoDate): { year: number; month: number; day: number } {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return { year: y, month: m, day: d };
}

/** A friendly date for messages: "Tue 1 Jul 2025". */
function said(date: IsoDate): string {
  const d = new Date(`${date}T00:00:00Z`);
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function mode<T>(values: readonly T[]): T | undefined {
  const counts = new Map<T, number>();
  let best: T | undefined;
  let bestCount = 0;
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1;
    counts.set(value, count);
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/** Plans the conversion of the journal under `input.rootId`. Never writes. */
export function planJournalConversion(input: ConvertInput): ConversionPlan {
  const { rootId, today } = input;
  const choices = input.choices ?? {};
  const byId = new Map(input.rows.map((row) => [row.id, row]));
  const children = new Map<string, BlockRow[]>();
  for (const row of input.rows) {
    if (row.parentId === null || !byId.has(row.parentId)) continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row);
    children.set(row.parentId, list);
  }
  for (const list of children.values()) list.sort(compareSiblings);
  const kids = (id: string) => children.get(id) ?? [];

  const mentioned = (targetId: string): string | undefined => {
    const target = byId.get(targetId);
    return target ? `${target.type}:${blockText(target)}` : undefined;
  };
  const aliases: Record<string, string> = {};

  const notices: ConvertNotice[] = [];
  const notice = (n: Omit<ConvertNotice, 'key'> & { key?: string }) =>
    notices.push({ ...n, key: n.key ?? `${n.kind}:${n.sourceId}:${notices.length}` });

  // -- The structure: year pages, month containers, week pages ---------------------------------
  const rootChildren = kids(rootId);
  const years = rootChildren
    .filter((row) => row.type === 'page' && YEAR.test(pageTitle(row)))
    .map((row) => Number(YEAR.exec(pageTitle(row))![1]));
  const rootYear = years.length > 0 ? Math.max(...years) + 1 : Number(today.slice(0, 4));
  const rootTitle = pageTitle(byId.get(rootId) ?? ({} as BlockRow)) || 'Journal';

  const pages: WeekPage[] = [];
  const left = (row: BlockRow, path: string) =>
    notice({
      kind: 'left',
      sourceId: row.id,
      path,
      message: `Not a year, a month or a week (${row.type}${blockText(row) ? `: “${blockText(row).slice(0, 80)}”` : ''}); left where it is.`,
    });

  let rootMonths = 0;
  const readMonth = (container: BlockRow, year: number, month: number, path: string) => {
    let place = 0;
    const readWeek = (row: BlockRow) => {
      const title = pageTitle(row);
      const match = WEEK.exec(title);
      const own = kids(row.id);
      const table = own.find((b) => {
        if (b.type !== 'table') return false;
        const grid = b.content as { columns?: unknown[]; rows?: unknown[] } | null;
        return grid?.columns?.length === 2 && (grid.rows?.length ?? 0) > 0;
      });
      const suffix = match ? match[2]!.trim() : title.trim();
      pages.push({
        row,
        order: pages.length,
        path: `${path} › ${title || 'Untitled'}`,
        container: container.id,
        place: place++,
        year,
        month,
        ...(match ? { number: Number(match[1]) } : {}),
        ...(suffix ? { title: suffix } : {}),
        ...(table ? { table } : {}),
        items: own.filter((b) => b !== table),
      });
    };
    for (const child of kids(container.id)) {
      if (child.type === 'database') {
        for (const record of kids(child.id)) {
          if (record.type === 'page') readWeek(record);
          else left(record, path);
        }
      } else if (child.type === 'page') {
        readWeek(child);
      } else {
        left(child, path);
      }
    }
  };
  const readContainer = (parent: BlockRow, year: number | null, path: string) => {
    for (const child of kids(parent.id)) {
      const yearMatch = child.type === 'page' ? YEAR.exec(pageTitle(child)) : null;
      const monthMatch =
        child.type !== 'page' && child.type !== 'database' ? MONTH.exec(blockText(child)) : null;
      const month = monthMatch ? Number(monthMatch[1]) : 0;
      if (yearMatch && year === null) {
        readContainer(child, Number(yearMatch[1]), `${path} › ${yearMatch[1]}`);
      } else if (monthMatch && month >= 1 && month <= 12) {
        if (year === null) rootMonths += 1;
        readMonth(child, year ?? rootYear, month, `${path} › ${blockText(child).trim()}`);
      } else {
        left(child, path);
      }
    }
  };
  readContainer(byId.get(rootId) ?? ({ id: rootId } as BlockRow), null, rootTitle);
  if (rootMonths > 0) {
    notice({
      kind: 'year',
      sourceId: rootId,
      path: rootTitle,
      message:
        years.length > 0
          ? `${rootMonths} month toggles are outside a year page: read as ${rootYear}, the year after ${Math.max(...years)}.`
          : `${rootMonths} month toggles are outside a year page: read as ${rootYear}, this year.`,
    });
  }

  // -- Each week table's days ----------------------------------------------------------------
  const tables: DatedTable[] = [];
  const undated = new Map<string, ParsedRow[]>();
  const placedChars = { placed: 0, repeated: 0 };
  /** A table's rows as consecutive days from `anchor`; a label near its place is read as written. */
  const datedTable = (
    page: WeekPage,
    parsed: readonly ParsedRow[],
    anchor: IsoDate,
  ): DatedTable => {
    const taken = new Set<IsoDate>();
    const rows: DayRow[] = parsed.map((r) => {
      const byPlace = addDays(anchor, r.index);
      const near =
        r.labelDate !== undefined && Math.abs(daysBetween(byPlace, r.labelDate)) <= LABEL_SLACK;
      const date = near && !taken.has(r.labelDate!) ? r.labelDate! : byPlace;
      taken.add(date);
      if (r.written && date !== r.labelDate) {
        notice({
          kind: r.labelText ? 'label' : 'no-label',
          key: `label:${page.row.id}:${r.index}`,
          sourceId: page.row.id,
          path: page.path,
          date,
          message: r.labelText
            ? `Row ${r.index + 1} is labelled “${r.labelText}”${r.labelDate ? ` (${said(r.labelDate)})` : ''}; placed on ${said(date)} by its place in the table.`
            : `Row ${r.index + 1} has writing but no date; placed on ${said(date)} by its place in the table.`,
        });
      }
      return {
        index: r.index,
        date,
        note: r.note,
        paragraphs: r.paragraphs,
        key: r.key,
        chars: r.chars,
        written: r.written,
      };
    });
    return { page, rows, mainWeek: mode(rows.map((r) => weekStartOf(r.date)))! };
  };
  for (const page of pages) {
    if (!page.table) continue;
    const grid = page.table.content as {
      rows: { cells: { content: Inline[] }[] }[];
    };
    const context = { year: page.year, month: page.month };
    let previous: IsoDate | undefined;
    const parsed: ParsedRow[] = grid.rows.map((row, index) => {
      const label = row.cells[0]?.content ?? [];
      const body = row.cells[1]?.content ?? [];
      const labelText = richTextToPlain(label);
      const match = LABEL_DATE.exec(labelText);
      let date: IsoDate | undefined;
      let cut = 0;
      if (match) {
        const day = Number(match[1]);
        if (match[2] !== undefined) {
          const month = Number(match[2]);
          const year = match[3]
            ? Number(match[3].length === 2 ? `20${match[3]}` : match[3])
            : nearestYear(month, context);
          date = isoOf(year, month, day);
        } else if (previous) {
          const p = monthOf(previous);
          const next =
            day < p.day
              ? p.month === 12
                ? { y: p.year + 1, m: 1 }
                : { y: p.year, m: p.month + 1 }
              : { y: p.year, m: p.month };
          date = isoOf(next.y, next.m, day);
        } else {
          const early = page.number === 1 && day > 20;
          const m = early ? (context.month === 1 ? 12 : context.month - 1) : context.month;
          const y = early && context.month === 1 ? context.year - 1 : context.year;
          date = isoOf(y, m, day);
        }
        if (date) {
          cut = match[0].length;
          previous = date;
        }
      }
      cut += LABEL_SEPARATOR.exec(labelText.slice(cut))![0].length;
      const note = tidy(dropChars(label, cut));
      if (labelText.slice(cut) !== richTextToPlain(note)) {
        throw new ConversionTextError(`The label of row ${index + 1} in ${page.path} lost text.`);
      }
      const paragraphs = hasWriting(body) ? cellParagraphs(body) : [];
      if (
        paragraphs.length > 0 &&
        paragraphs.map(richTextToPlain).join('\n') !== richTextToPlain(body)
      ) {
        throw new ConversionTextError(`Row ${index + 1} in ${page.path} lost text.`);
      }
      const hasNote = hasWriting(note);
      return {
        index,
        labelText: labelText.split('\n')[0]!.trim(),
        labelDate: date,
        note: hasNote ? italic(note) : [],
        paragraphs,
        key: stableKey([hasNote ? note : [], paragraphs.length > 0 ? body : []], mentioned),
        // Counted as stored: the line breaks between paragraphs become block boundaries.
        chars:
          (hasNote ? richTextToPlain(note).length : 0) +
          paragraphs.reduce((n, p) => n + richTextToPlain(p).length, 0),
        written: hasNote || paragraphs.length > 0,
      };
    });
    // The table's first day: the one most labels agree on, counting each row's place. A table
    // with no date at all is dated with the pages without one, below.
    const anchor = mode(
      parsed.flatMap((r) => (r.labelDate ? [addDays(r.labelDate, -r.index)] : [])),
    );
    if (anchor) tables.push(datedTable(page, parsed, anchor));
    else undated.set(page.row.id, parsed);
  }

  // -- Copies: a table whose writing is all found, row for row, in another one ---------------
  for (const table of tables) {
    const mine = table.rows.filter((r) => r.written);
    if (mine.length === 0) continue;
    for (const other of tables) {
      if (other === table || other.copyOf) continue;
      const theirs = other.rows.filter((r) => r.written).length;
      const earlier = other.page.order < table.page.order;
      if (theirs < mine.length || (theirs === mine.length && !earlier)) continue;
      if (mine.every((r) => other.rows[r.index]?.written && other.rows[r.index]!.key === r.key)) {
        table.copyOf = other.page;
        notice({
          kind: 'copy',
          key: `copy:${table.page.row.id}`,
          sourceId: table.page.row.id,
          path: table.page.path,
          weekStart: other.mainWeek,
          message: `Its days are a copy of ${other.page.path}: taken once, from there. Its other blocks go to the week of ${said(other.mainWeek)} unless they are copies too.`,
        });
        break;
      }
    }
  }
  const tableOf = new Map(tables.map((t) => [t.page.row.id, t]));

  // -- Each page's week ------------------------------------------------------------------------
  const weekOf = new Map<string, IsoDate>();
  for (const table of tables) {
    const original = table.copyOf ? tableOf.get(table.copyOf.row.id)! : table;
    weekOf.set(table.page.row.id, original.mainWeek);
  }
  for (const page of pages) {
    if (weekOf.has(page.row.id)) continue;
    const chosen = choices.weekStarts?.[page.row.id];
    const guess = (pool: readonly WeekPage[], at: (p: WeekPage) => number) => {
      let best: { week: IsoDate; distance: number } | undefined;
      for (const other of pool) {
        const week = tableOf.has(other.row.id) ? weekOf.get(other.row.id) : undefined;
        if (!week || tableOf.get(other.row.id)!.copyOf) continue;
        const distance = at(page) - at(other);
        if (!best || Math.abs(distance) < Math.abs(best.distance))
          best = { week: addDays(week, 7 * distance), distance };
      }
      return best;
    };
    const sameMonth = guess(
      pages.filter((p) => p.container === page.container),
      (p) => p.place,
    );
    const anywhere = guess(pages, (p) => p.order);
    const first = isoOf(page.year, page.month, 1)!;
    const fallback = addDays(weekStartOf(addDays(first, 3)), 7 * ((page.number ?? 1) - 1));
    const guessed = sameMonth?.week ?? anywhere?.week ?? fallback;
    const week = chosen && isWeekStart(chosen) ? chosen : guessed;
    weekOf.set(page.row.id, week);
    notice({
      kind: 'no-table',
      key: `no-table:${page.row.id}`,
      sourceId: page.row.id,
      path: page.path,
      weekStart: week,
      choice: 'weekStart',
      message:
        chosen && isWeekStart(chosen)
          ? `No dated table; you chose the week of ${said(week)}.`
          : `No dated table; its blocks go to the week of ${said(week)}, guessed from the weeks around it.`,
    });
  }

  // Tables without a date: their rows are the days of the week guessed for the page.
  for (const [pageId, parsed] of undated) {
    const page = pages.find((p) => p.row.id === pageId)!;
    const table = datedTable(page, parsed, weekOf.get(pageId)!);
    tables.push(table);
    tableOf.set(pageId, table);
  }

  // -- The plan --------------------------------------------------------------------------------
  interface Building {
    weekStart: IsoDate;
    titles: string[];
    sources: string[];
    items: PlannedBlock[];
    itemKeys: Map<string, string>;
    days: Map<
      IsoDate,
      {
        blocks: PlannedBlock[];
        keys: Map<string, string>;
        items: Map<string, string>;
        from: Set<string>;
      }
    >;
  }
  const weeks = new Map<IsoDate, Building>();
  const weekFor = (weekStart: IsoDate): Building => {
    let week = weeks.get(weekStart);
    if (!week) {
      week = {
        weekStart,
        titles: [],
        sources: [],
        items: [],
        itemKeys: new Map(),
        days: new Map(),
      };
      weeks.set(weekStart, week);
    }
    return week;
  };
  const dayFor = (date: IsoDate, sourceId: string) => {
    const week = weekFor(weekStartOf(date));
    if (!week.sources.includes(sourceId)) week.sources.push(sourceId);
    let day = week.days.get(date);
    if (!day) {
      day = { blocks: [], keys: new Map(), items: new Map(), from: new Set() };
      week.days.set(date, day);
    }
    return day;
  };
  const subtreeKey = (id: string): string =>
    stableKey(
      [
        byId.get(id)!.type,
        byId.get(id)!.props,
        byId.get(id)!.content,
        kids(id).map((c) => subtreeKey(c.id)),
      ],
      mentioned,
    );
  /** Pairs each block of a subtree left out as a repeat with the one kept, for mentions. */
  const alias = (from: string, to: string) => {
    if (from === to) return;
    aliases[from] = to;
    const a = kids(from);
    const b = kids(to);
    a.forEach((child, i) => b[i] && alias(child.id, b[i]!.id));
  };
  // A page or database inside a copied block becomes a mention of it (none may go in the
  // Journal): its title counts, its own content stays in it.
  const subtreeChars = (id: string): number =>
    rowPlain(byId.get(id)!).length +
    (PAGE_TYPES.has(byId.get(id)!.type)
      ? 0
      : kids(id).reduce((sum, c) => sum + subtreeChars(c.id), 0));
  let copied = 0;
  let paragraphs = 0;

  for (const page of pages) {
    const table = tableOf.get(page.row.id);
    const weekStart = weekOf.get(page.row.id)!;
    const week = weekFor(weekStart);
    // A copied page's own blocks are compared with its original's week; those found only here go
    // to the week the user picks, or that week.
    const chosenForCopy = table?.copyOf ? choices.weekStarts?.[page.row.id] : undefined;
    const ownWeek = chosenForCopy && isWeekStart(chosenForCopy) ? weekFor(chosenForCopy) : week;
    const onlyHere: string[] = [];
    if (!week.sources.includes(page.row.id)) week.sources.push(page.row.id);
    if (page.title && !week.titles.includes(page.title)) week.titles.push(page.title);

    // Days.
    for (const row of table?.rows ?? []) {
      if (!row.written) continue;
      if (table!.copyOf) {
        placedChars.repeated += row.chars;
        continue;
      }
      const day = dayFor(row.date, page.row.id);
      const twin = day.keys.get(row.key);
      if (twin !== undefined) {
        placedChars.repeated += row.chars;
        notice({
          kind: 'same',
          key: `same:${page.row.id}:${row.index}`,
          sourceId: page.row.id,
          path: page.path,
          date: row.date,
          message: `${said(row.date)} is written the same in ${twin}: taken once.`,
        });
        continue;
      }
      if (day.from.size > 0 && !day.from.has(page.path)) {
        notice({
          kind: 'two-places',
          key: `two:${page.row.id}:${row.index}`,
          sourceId: page.row.id,
          path: page.path,
          date: row.date,
          message: `${said(row.date)} is also written in ${[...day.from].join(', ')}: both kept, that one first.`,
        });
      }
      day.keys.set(row.key, page.path);
      day.from.add(page.path);
      if (row.note.length > 0) day.blocks.push({ kind: 'paragraph', content: row.note });
      for (const content of row.paragraphs) day.blocks.push({ kind: 'paragraph', content });
      paragraphs += row.paragraphs.length + (row.note.length > 0 ? 1 : 0);
      placedChars.placed += row.chars;
    }

    // The page's other blocks: the week's own, unless one names a day the user moved it into.
    for (const item of page.items) {
      const key = subtreeKey(item.id);
      const chars = subtreeChars(item.id);
      const text = blockText(item);
      const headingDate = HEADING_TYPES.has(item.type) ? HEADING_DATE.exec(text) : null;
      let named: IsoDate | undefined;
      if (headingDate) {
        const month = Number(headingDate[2]);
        const context = monthOf(addDays(weekStart, 3));
        const date = isoOf(nearestYear(month, context), month, Number(headingDate[1]));
        if (date && Math.abs(daysBetween(addDays(weekStart, 3), date)) <= 10) named = date;
      }
      const into = choices.intoDay?.[item.id];
      const target = into && isIsoDate(into) ? into : undefined;
      if (target) {
        const day = dayFor(target, page.row.id);
        const kept = day.items.get(key);
        if (kept !== undefined) {
          alias(item.id, kept);
          placedChars.repeated += chars;
          continue;
        }
        day.items.set(key, item.id);
        day.blocks.push({ kind: 'copy', sourceId: item.id });
      } else {
        const kept = week.itemKeys.get(key);
        if (kept !== undefined) {
          alias(item.id, kept);
          placedChars.repeated += chars;
          if (!table?.copyOf) {
            notice({
              kind: 'same',
              key: `same-item:${item.id}`,
              sourceId: item.id,
              path: page.path,
              weekStart,
              message: `“${text.slice(0, 60) || item.type}” is already in this week, the same: taken once.`,
            });
          }
          continue;
        }
        week.itemKeys.set(key, item.id);
        if (table?.copyOf) {
          onlyHere.push(text.slice(0, 60) || item.type);
          if (ownWeek !== week) {
            ownWeek.itemKeys.set(key, item.id);
            if (!ownWeek.sources.includes(page.row.id)) ownWeek.sources.push(page.row.id);
          }
        }
        ownWeek.items.push({ kind: 'copy', sourceId: item.id });
      }
      copied += 1;
      placedChars.placed += chars;
      if (named) {
        notice({
          kind: 'date-heading',
          key: `heading:${item.id}`,
          sourceId: page.row.id,
          path: page.path,
          blockId: item.id,
          date: named,
          weekStart,
          choice: 'intoDay',
          message: target
            ? `“${text.slice(0, 80)}” moved into ${said(target)}, as you chose.`
            : `“${text.slice(0, 80)}” names ${said(named)}: kept with the week's own blocks; it can go into that day instead.`,
        });
      }
    }
    if (onlyHere.length > 0) {
      notice({
        kind: 'only-in-copy',
        key: `only-in-copy:${page.row.id}`,
        sourceId: page.row.id,
        path: page.path,
        weekStart: ownWeek.weekStart,
        choice: 'weekStart',
        message: `${onlyHere.length === 1 ? 'A block is' : `${onlyHere.length} blocks are`} only in this copy (${onlyHere.map((t) => `“${t}”`).join(', ')}): ${chosenForCopy ? 'in the week you chose' : 'with its original'}, the week of ${said(ownWeek.weekStart)}.`,
      });
    }
  }

  // Weeks made from pages of two months, and dates after today.
  const pageById = new Map(pages.map((p) => [p.row.id, p]));
  const planned: PlannedWeek[] = [...weeks.values()]
    .filter((w) => w.items.length > 0 || w.days.size > 0 || w.titles.length > 0)
    .sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1))
    .map((w) => {
      const originals = w.sources.filter((id) => !tableOf.get(id)?.copyOf);
      if (originals.length > 1) {
        notice({
          kind: 'merged',
          key: `merged:${w.weekStart}`,
          sourceId: originals[0]!,
          path: originals.map((id) => pageById.get(id)!.path).join(' + '),
          weekStart: w.weekStart,
          message: `The week of ${said(w.weekStart)} is made from ${originals.length} pages, merged in their order.`,
        });
      }
      const lastDay = [...w.days.keys()].sort().at(-1);
      if ((lastDay && lastDay > today) || w.weekStart > today) {
        notice({
          kind: 'future',
          key: `future:${w.weekStart}`,
          sourceId: w.sources[0]!,
          path: w.sources.map((id) => pageById.get(id)!.path).join(' + '),
          weekStart: w.weekStart,
          message: `The week of ${said(w.weekStart)} has writing after today; check its dates.`,
        });
      }
      const title = w.titles.join(' · ').slice(0, 500);
      return {
        weekStart: w.weekStart,
        ...(title ? { title } : {}),
        sources: w.sources,
        items: w.items,
        days: [...w.days.entries()]
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([date, day]) => ({ date, blocks: day.blocks })),
      };
    });

  // Every piece of source writing is placed once or is an exact repeat of writing placed.
  let sourceChars = 0;
  for (const page of pages) {
    for (const row of tableOf.get(page.row.id)?.rows ?? [])
      if (row.written) sourceChars += row.chars;
    for (const item of page.items) sourceChars += subtreeChars(item.id);
  }
  if (sourceChars !== placedChars.placed + placedChars.repeated) {
    throw new ConversionTextError(
      `The plan accounts for ${placedChars.placed + placedChars.repeated} of ${sourceChars} characters.`,
    );
  }
  return {
    weeks: planned,
    aliases,
    notices,
    stats: {
      weekPages: pages.length,
      weeks: planned.length,
      days: planned.reduce((n, w) => n + w.days.length, 0),
      paragraphs,
      copiedBlocks: copied,
      placedChars: placedChars.placed,
      repeatedChars: placedChars.repeated,
    },
  };
}
