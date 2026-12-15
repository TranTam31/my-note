// The Journal's Edited pages (ARCHITECTURE.md §14.3, PLAN.md P14.5): for each day, the pages
// edited that day with their counts, read from the edit history (§14.1), and approximated from
// blocks' created, edited and deleted times for days before the history began. Edits in the
// Journal itself and imports are never listed.
import {
  addDays,
  blockTypes,
  daysBetween,
  isIsoDate,
  localDate,
  type IsoDate,
  type Registry,
} from '@mynote/model';
import { eq, sql } from 'drizzle-orm';
import { StoreError } from './errors';
import { pageHistory } from './history';
import { meta } from './schema';
import { ancestors, getRow, isReachable, MAX_DEPTH, type Db } from './tree';

/** The longest range of days read at once (about ten years). */
export const EDITED_PAGES_MAX_DAYS = 3_700;
const HISTORY_START_KEY = 'history_since';

export interface EditedPageRow {
  pageId: string;
  title: string;
  icon?: string;
  /** Titles of the pages and databases above it, outermost first (the workspace root left out). */
  path: string[];
  added: number;
  changed: number;
  removed: number;
}

export interface EditedDay {
  day: IsoDate;
  /** Before the history began: counted from created, edited and deleted times. */
  approximate: boolean;
  pages: EditedPageRow[];
}

/**
 * Records the day the edit history began, once: the first day it holds, or today for a workspace
 * with none yet (§14.1). Runs at open inside the caller's transaction.
 */
export function ensureHistoryStart(db: Db, now = Date.now()): void {
  if (db.select().from(meta).where(eq(meta.key, HISTORY_START_KEY)).get()) return;
  // A database opened with an older schema (tests of upgrades) has no history yet.
  const table = db.all(
    sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'block_history'`,
  );
  if (table.length === 0) return;
  const first = db.all<{ day: string | null }>(sql`SELECT min(day) AS day FROM block_history`)[0];
  const day = first?.day ?? localDate(new Date(now));
  db.insert(meta).values({ key: HISTORY_START_KEY, value: day }).run();
}

/** The day the edit history began; days before it are approximated. */
export function historyStart(db: Db): IsoDate {
  const value = db.select().from(meta).where(eq(meta.key, HISTORY_START_KEY)).get()?.value;
  return value && isIsoDate(value) ? value : localDate(new Date());
}

type Counts = Pick<EditedPageRow, 'added' | 'changed' | 'removed'>;

/** Pages and databases are listed; a Journal week is the Journal itself. */
function listedTypes(registry: Registry): Set<string> {
  return new Set(
    registry.definitions.filter((d) => d.isPage || d.placementOnly).map((d) => d.type),
  );
}

/** The pages edited on each day from `from` to `to` (both included), days in order. */
export function editedPagesBetween(
  db: Db,
  range: { from: IsoDate; to: IsoDate },
  registry: Registry = blockTypes,
): EditedDay[] {
  const { from, to } = range;
  if (!isIsoDate(from) || !isIsoDate(to) || daysBetween(from, to) < 0) {
    throw new StoreError('invalid-change', 'The range of days is not valid.');
  }
  if (daysBetween(from, to) > EDITED_PAGES_MAX_DAYS) {
    throw new StoreError('invalid-change', 'The range of days is too long.');
  }
  const since = historyStart(db);
  const byDay = new Map<IsoDate, Map<string, Counts>>();
  const add = (day: IsoDate, pageId: string, kind: keyof Counts, n = 1) => {
    const pages = byDay.get(day) ?? new Map<string, Counts>();
    const counts = pages.get(pageId) ?? { added: 0, changed: 0, removed: 0 };
    counts[kind] += n;
    pages.set(pageId, counts);
    byDay.set(day, pages);
  };

  // From the history: one query over the day index.
  if (daysBetween(since, to) >= 0) {
    const first = daysBetween(since, from) >= 0 ? from : since;
    const rows = db.all<{ day: IsoDate; page_id: string; kind: string; n: number }>(sql`
      SELECT day, page_id, kind, count(*) AS n FROM block_history
      WHERE day >= ${first} AND day <= ${to}
      GROUP BY day, page_id, kind`);
    for (const row of rows) {
      const kind =
        row.kind === 'created' ? 'added' : row.kind === 'deleted' ? 'removed' : 'changed';
      add(row.day, row.page_id, kind, row.n);
    }
  }
  // Before it: blocks created, edited or deleted on those days, imports left out.
  if (daysBetween(from, since) > 0) {
    const last = daysBetween(to, since) > 0 ? to : addDays(since, -1);
    approximate(db, registry, from, last, add);
  }

  const listed = listedTypes(registry);
  const pages = new Map<string, Omit<EditedPageRow, keyof Counts> | null>();
  const pageInfo = (id: string) => {
    if (!pages.has(id)) pages.set(id, describePage(db, id, listed));
    return pages.get(id)!;
  };
  return [...byDay]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, counts]) => ({
      day,
      approximate: daysBetween(day, since) > 0,
      pages: [...counts]
        .flatMap(([pageId, c]) => {
          const info = pageInfo(pageId);
          return info ? [{ ...info, ...c }] : [];
        })
        .sort(
          (a, b) =>
            b.added + b.changed + b.removed - (a.added + a.changed + a.removed) ||
            a.title.localeCompare(b.title),
        ),
    }))
    .filter((day) => day.pages.length > 0);
}

/** A live page or database outside the Journal, with its title, icon and path; else null. */
function describePage(
  db: Db,
  id: string,
  listed: ReadonlySet<string>,
): Omit<EditedPageRow, keyof Counts> | null {
  const row = getRow(db, id);
  if (!row || !listed.has(row.type) || !isReachable(db, row)) return null;
  const above = ancestors(db, id);
  if (above.some((a) => a.type === 'journal')) return null;
  const props = row.props as { title?: string; icon?: string };
  const path = above
    .filter((a) => listed.has(a.type))
    .map((a) => (a.props as { title?: string }).title ?? '')
    .reverse();
  return {
    pageId: id,
    title: props.title ?? '',
    ...(props.icon ? { icon: props.icon } : {}),
    path,
  };
}

/** Local midnight at the start of a day, in milliseconds. */
function dayStart(day: IsoDate): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).getTime();
}

function approximate(
  db: Db,
  registry: Registry,
  from: IsoDate,
  to: IsoDate,
  add: (day: IsoDate, pageId: string, kind: keyof Counts) => void,
): void {
  const start = dayStart(from);
  const end = dayStart(addDays(to, 1));
  const rows = db.all<{
    id: string;
    type: string;
    parent_id: string | null;
    created_at: number;
    updated_at: number;
    deleted_at: number | null;
  }>(sql`
    SELECT id, type, parent_id, created_at, updated_at, deleted_at FROM blocks
    WHERE ((created_at >= ${start} AND created_at < ${end})
      OR (updated_at >= ${start} AND updated_at < ${end})
      OR (deleted_at >= ${start} AND deleted_at < ${end}))
      AND parent_id IS NOT NULL
      AND id NOT IN (SELECT local_id FROM import_origins)`);
  const pageTypes = new Set(
    registry.definitions
      .filter((d) => d.isPage || d.placementOnly || d.type === 'journalWeek')
      .map((d) => d.type),
  );
  const pageOf = new Map<string, string>();
  const pageAbove = (startId: string): string => {
    const walked: string[] = [];
    let current: string | null = startId;
    let found = startId;
    for (let depth = 0; current !== null && depth <= MAX_DEPTH; depth += 1) {
      const known = pageOf.get(current);
      if (known !== undefined) {
        found = known;
        break;
      }
      walked.push(current);
      const row = getRow(db, current);
      if (!row) break;
      if (pageTypes.has(row.type) || row.parentId === null) {
        found = current;
        break;
      }
      current = row.parentId;
    }
    for (const id of walked) pageOf.set(id, found);
    return found;
  };
  for (const row of rows) {
    const pageId = pageTypes.has(row.type) ? row.id : pageAbove(row.parent_id!);
    const created = localDate(new Date(row.created_at));
    const inRange = (day: IsoDate) => day >= from && day <= to;
    if (inRange(created)) add(created, pageId, 'added');
    const updated = localDate(new Date(row.updated_at));
    if (updated !== created && inRange(updated)) add(updated, pageId, 'changed');
    if (row.deleted_at !== null) {
      const deleted = localDate(new Date(row.deleted_at));
      if (inRange(deleted)) add(deleted, pageId, 'removed');
    }
  }
}

export interface DayChanges {
  added: string[];
  changed: { id: string; before: string }[];
  /** Blocks deleted that day and still deleted, with their text before that day. */
  removed: { id: string; before: string }[];
}

/** One page's changes on one day, for the side peek's tints (§14.3). */
export function dayChanges(
  db: Db,
  input: { pageId: string; day: IsoDate },
  registry: Registry = blockTypes,
): DayChanges {
  if (!isIsoDate(input.day)) throw new StoreError('invalid-change', 'The day is not valid.');
  const out: DayChanges = { added: [], changed: [], removed: [] };
  const textOf = (before: { type: string; props: unknown; content: unknown } | null): string => {
    const definition = before && registry.get(before.type);
    if (!before || !definition) return '';
    try {
      return definition.text({ props: before.props, content: before.content });
    } catch {
      // An earlier state from an older format: shown without its text.
      return '';
    }
  };
  for (const entry of pageHistory(db, input.pageId, { from: input.day, to: input.day })) {
    if (entry.kind === 'created') out.added.push(entry.blockId);
    else if (entry.kind === 'changed') {
      out.changed.push({ id: entry.blockId, before: textOf(entry.before) });
    } else {
      const now = getRow(db, entry.blockId);
      if (now && now.deletedAt !== null) {
        out.removed.push({ id: entry.blockId, before: textOf(entry.before) });
      }
    }
  }
  return out;
}
