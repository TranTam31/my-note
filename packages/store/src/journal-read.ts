// The Journal's read-only month and year views (PLAN.md P14.7, ARCHITECTURE.md §14.3). A week
// belongs to the month and the year that hold its Thursday; months and years are never stored.
// Both read only: nothing here sets a week up.
import {
  addDays,
  blockTypes,
  isMonthKey,
  monthWeekStarts,
  topicTreeOf,
  weekMonth,
  yearWeekStarts,
  type BlockRow,
  type IsoDate,
  type JournalDayProps,
  type JournalWeekProps,
  type MonthKey,
  type Registry,
} from '@mynote/model';
import { sql } from 'drizzle-orm';
import { editedPagesBetween } from './edited-pages';
import { StoreError } from './errors';
import { findJournal } from './journal';
import { loadTree } from './blocks';
import { getRow, liveChildren, toBlockRow, type Db } from './tree';
import type { WorkspaceDb } from './workspace';

/** Most summary lines kept for one day in the month view. */
const SUMMARY_LINES = 12;
/** Most characters of one summary line. */
const SUMMARY_CHARS = 300;
/** Types that only arrange other blocks: never counted as writing. */
const LAYOUT_TYPES = ['journalDay', 'columnList', 'column'];

export interface ReadDay {
  id: string;
  date: IsoDate;
  /** The text of the day's own blocks, in order, empty ones left out. */
  summary: string[];
  /** Blocks written that day (its whole subtree), empty paragraphs and layout left out. */
  blocks: number;
  /** Pages edited that day (Edited pages' count). */
  pages: number;
}

export interface ReadWeek {
  id: string;
  weekStart: IsoDate;
  title?: string;
  /** The week's own blocks and their subtrees (the days left out), for drawing without an editor. */
  items: BlockRow[];
  days: ReadDay[];
}

export interface MonthView {
  month: MonthKey;
  /** The month's stored weeks, newest first. */
  weeks: ReadWeek[];
}

/** Whether a row is writing: not layout, not an empty paragraph. */
function written(type: string, text: string): boolean {
  return !LAYOUT_TYPES.includes(type) && !(type === 'paragraph' && text.trim() === '');
}

/** The Journal's live weeks whose Monday is between `first` and `last`, newest first. */
function weeksBetween(db: Db, first: IsoDate, last: IsoDate): BlockRow[] {
  const journalId = findJournal(db);
  if (!journalId) return [];
  return liveChildren(db, journalId)
    .filter((row) => {
      const weekStart = (row.props as Partial<JournalWeekProps>).weekStart;
      return row.type === 'journalWeek' && !!weekStart && weekStart >= first && weekStart <= last;
    })
    .map(toBlockRow)
    .sort((a, b) =>
      (a.props as JournalWeekProps).weekStart < (b.props as JournalWeekProps).weekStart ? 1 : -1,
    );
}

function textOf(registry: Registry, row: BlockRow): string {
  try {
    return registry.get(row.type)?.text({ props: row.props, content: row.content }) ?? '';
  } catch {
    return '';
  }
}

/** Pages edited on each day from `from` to `to`, by day. */
function pagesByDay(
  db: Db,
  from: IsoDate,
  to: IsoDate,
  registry: Registry,
): Map<IsoDate, string[]> {
  const out = new Map<IsoDate, string[]>();
  for (const day of editedPagesBetween(db, { from, to }, registry)) {
    out.set(
      day.day,
      day.pages.map((p) => p.pageId),
    );
  }
  return out;
}

/** One month of the Journal: its weeks, each with its own blocks and a line per day. */
export function monthView(
  db: WorkspaceDb,
  input: { month: MonthKey },
  registry: Registry = blockTypes,
): MonthView {
  if (!isMonthKey(input.month)) throw new StoreError('invalid-change', 'The month is not valid.');
  const range = monthWeekStarts(input.month);
  const weeks = weeksBetween(db, range.first, range.last);
  const pages =
    weeks.length > 0
      ? pagesByDay(db, range.first, addDays(range.last, 6), registry)
      : new Map<IsoDate, string[]>();
  return {
    month: input.month,
    weeks: weeks.map((week) => readWeek(db, week, pages, registry)),
  };
}

function readWeek(
  db: WorkspaceDb,
  week: BlockRow,
  pages: ReadonlyMap<IsoDate, string[]>,
  registry: Registry,
): ReadWeek {
  const props = week.props as JournalWeekProps;
  const { rows } = loadTree(db, week.id, registry);
  const children = new Map<string, BlockRow[]>();
  for (const row of rows) {
    const list = children.get(row.parentId!) ?? [];
    list.push(row);
    children.set(row.parentId!, list);
  }
  for (const list of children.values()) list.sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));
  const subtree = (id: string): BlockRow[] => {
    const out: BlockRow[] = [];
    const walk = (parentId: string) => {
      for (const child of children.get(parentId) ?? []) {
        out.push(child);
        walk(child.id);
      }
    };
    walk(id);
    return out;
  };
  const items: BlockRow[] = [];
  const days: ReadDay[] = [];
  for (const child of children.get(week.id) ?? []) {
    if (child.type !== 'journalDay') {
      items.push(child, ...subtree(child.id));
      continue;
    }
    const date = (child.props as JournalDayProps).date;
    const summary = (children.get(child.id) ?? [])
      .map((row) => textOf(registry, row).replace(/\s+/g, ' ').trim().slice(0, SUMMARY_CHARS))
      .filter((text) => text !== '')
      .slice(0, SUMMARY_LINES);
    const blocks = subtree(child.id).filter((row) =>
      written(row.type, textOf(registry, row)),
    ).length;
    days.push({ id: child.id, date, summary, blocks, pages: pages.get(date)?.length ?? 0 });
  }
  days.sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    id: week.id,
    weekStart: props.weekStart,
    ...(props.title ? { title: props.title } : {}),
    items,
    days,
  };
}

export interface YearDay {
  date: IsoDate;
  blocks: number;
  pages: number;
}

export interface YearWeek {
  id: string;
  weekStart: IsoDate;
  title?: string;
  /** Blocks written in the week, its own blocks and its days'. */
  blocks: number;
}

export interface YearMonth {
  month: MonthKey;
  /** Weeks with something written. */
  weeks: number;
  blocks: number;
  /** Distinct pages edited on the month's days. */
  pages: number;
}

export interface YearView {
  year: number;
  /** The year's stored weeks, oldest first. */
  weeks: YearWeek[];
  /** Days with blocks written or pages edited, oldest first. */
  days: YearDay[];
  /** The twelve months, January first. */
  months: YearMonth[];
  stats: { weeksWritten: number; blocks: number; pagesEdited: number; topicsUsed: number };
}

/** One year of the Journal: a count per day for the heat map, per month, and in all. */
export function yearView(
  db: WorkspaceDb,
  input: { year: number },
  registry: Registry = blockTypes,
): YearView {
  const { year } = input;
  if (!Number.isInteger(year) || year < 1000 || year > 9999) {
    throw new StoreError('invalid-change', 'The year is not valid.');
  }
  const range = yearWeekStarts(year);
  const weeks = weeksBetween(db, range.first, range.last).reverse();
  const empty: YearView = {
    year,
    weeks: [],
    days: [],
    months: Array.from({ length: 12 }, (_, i) => ({
      month: `${String(year).padStart(4, '0')}-${String(i + 1).padStart(2, '0')}`,
      weeks: 0,
      blocks: 0,
      pages: 0,
    })),
    stats: { weeksWritten: 0, blocks: 0, pagesEdited: 0, topicsUsed: 0 },
  };
  if (weeks.length === 0) return empty;

  const ids = sql.join(
    weeks.map((w) => sql`${w.id}`),
    sql`, `,
  );
  // Every live block under the year's weeks, with its week and day (none at week level).
  const under = sql`
    WITH RECURSIVE t(id, week_id, day) AS (
      SELECT b.id, b.parent_id,
        CASE WHEN b.type = 'journalDay' THEN json_extract(b.props, '$.date') END
      FROM blocks b WHERE b.parent_id IN (${ids}) AND b.deleted_at IS NULL
      UNION ALL
      SELECT b.id, t.week_id, t.day FROM blocks b JOIN t ON b.parent_id = t.id
      WHERE b.deleted_at IS NULL
    )`;
  const counted = db.all<{ week_id: string; day: string | null; n: number }>(sql`
    ${under}
    SELECT t.week_id, t.day, count(*) AS n FROM t JOIN blocks b ON b.id = t.id
    WHERE b.type NOT IN ('journalDay', 'columnList', 'column')
      AND NOT (b.type = 'paragraph' AND trim(b.text) = '')
    GROUP BY t.week_id, t.day`);
  const known = new Set(topicTreeOf(getRow(db, findJournal(db)!)?.props).map((t) => t.id));
  const topics = db
    .all<{ topic_id: string }>(
      sql`${under} SELECT DISTINCT topic_id FROM block_topics WHERE block_id IN (SELECT id FROM t)`,
    )
    .filter((row) => known.has(row.topic_id)).length;

  const byWeek = new Map<string, number>();
  const byDay = new Map<IsoDate, number>();
  for (const row of counted) {
    byWeek.set(row.week_id, (byWeek.get(row.week_id) ?? 0) + row.n);
    if (row.day) byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.n);
  }
  const pages = pagesByDay(db, range.first, addDays(range.last, 6), registry);

  const yearWeeks: YearWeek[] = weeks.map((week) => {
    const props = week.props as JournalWeekProps;
    return {
      id: week.id,
      weekStart: props.weekStart,
      ...(props.title ? { title: props.title } : {}),
      blocks: byWeek.get(week.id) ?? 0,
    };
  });
  const days: YearDay[] = [];
  const months = empty.months.map((m) => ({ ...m }));
  const monthPages = months.map(() => new Set<string>());
  const allPages = new Set<string>();
  for (const week of yearWeeks) {
    const index = weekMonth(week.weekStart).month - 1;
    const month = months[index]!;
    month.blocks += week.blocks;
    if (week.blocks > 0) month.weeks += 1;
    for (let i = 0; i < 7; i += 1) {
      const date = addDays(week.weekStart, i);
      const blocks = byDay.get(date) ?? 0;
      const edited = pages.get(date) ?? [];
      for (const id of edited) {
        monthPages[index]!.add(id);
        allPages.add(id);
      }
      if (blocks > 0 || edited.length > 0) days.push({ date, blocks, pages: edited.length });
    }
  }
  months.forEach((m, i) => (m.pages = monthPages[i]!.size));
  return {
    year,
    weeks: yearWeeks,
    days,
    months,
    stats: {
      weeksWritten: yearWeeks.filter((w) => w.blocks > 0).length,
      blocks: yearWeeks.reduce((sum, w) => sum + w.blocks, 0),
      pagesEdited: allPages.size,
      topicsUsed: topics,
    },
  };
}
