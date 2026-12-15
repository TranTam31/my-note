// The Journal's structure in the store (PLAN.md P14.2–P14.3, ARCHITECTURE.md §14.3): one Journal
// under the workspace root, created with the workspace and at open for older ones; weeks set up
// in one transaction when the Journal view or Today reaches them; the rules a week and a day obey
// whatever writes them (an editor batch, an archive, a restore).
import { randomUUID } from 'node:crypto';
import {
  blockTypes,
  inWeek,
  isWeekStart,
  keyBetween,
  keysBetween,
  weekDays,
  type BlockRow,
  type IsoDate,
} from '@mynote/model';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { derivedText } from './blocks';
import { StoreError } from './errors';
import { recorderFor } from './history';
import { blocks, meta } from './schema';
import {
  getRow,
  immediate,
  invalid,
  liveChildren,
  toBlockRow,
  type Db,
  type OperationOptions,
} from './tree';
import type { WorkspaceDb } from './workspace';

/** The live Journal's ID, or undefined when this workspace has none yet. */
export function findJournal(db: Db): string | undefined {
  return db
    .select({ id: blocks.id })
    .from(blocks)
    .where(and(eq(blocks.type, 'journal'), isNull(blocks.deletedAt)))
    .get()?.id;
}

/**
 * Creates the Journal under the root when the workspace has none (new workspaces, and those made
 * before it existed), and returns its ID. Runs inside the caller's transaction. It goes after the
 * root's other children; the sidebar shows it as a fixed entry, not in the page list.
 */
export function ensureJournal(db: Db, now = Date.now()): string {
  const existing = findJournal(db);
  if (existing) return existing;
  const rootId = db.select().from(meta).where(eq(meta.key, 'root_block_id')).get()?.value;
  if (!rootId) throw new StoreError('not-a-workspace', 'The database has no workspace root.');
  const id = randomUUID();
  const last = liveChildren(db, rootId).at(-1);
  db.insert(blocks)
    .values({
      id,
      type: 'journal',
      parentId: rootId,
      sortKey: keyBetween(last?.sortKey ?? null, null),
      content: null,
      props: {},
      ...derivedText(blockTypes.get('journal')!, {}, null),
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return id;
}

/** The live week starting on `weekStart`, if it was set up. */
export function findWeek(db: Db, weekStart: IsoDate): BlockRow | undefined {
  const row = db.all<{ id: string }>(sql`
    SELECT id FROM blocks
    WHERE type = 'journalWeek' AND deleted_at IS NULL
      AND json_extract(props, '$.weekStart') = ${weekStart}
    LIMIT 1`)[0];
  const found = row && getRow(db, row.id);
  return found ? toBlockRow(found) : undefined;
}

export interface SetUpWeekResult {
  /** The week block. */
  week: BlockRow;
  /** False when the week already existed: nothing was written. */
  created: boolean;
}

/**
 * Sets up the week starting on `weekStart` when it does not exist yet, in one transaction: the
 * week, one empty paragraph on top for the week's own items, then its seven days with one empty
 * paragraph each (§14.3). Weeks are kept in date order among the Journal's children.
 */
export function setUpWeek(
  db: WorkspaceDb,
  input: { weekStart: IsoDate },
  options: OperationOptions = {},
): SetUpWeekResult {
  const now = options.now ?? Date.now();
  const registry = options.registry ?? blockTypes;
  if (!isWeekStart(input.weekStart)) throw invalid('A week starts on a Monday.');
  return immediate(db, (tx) => {
    const existing = findWeek(tx, input.weekStart);
    if (existing) return { week: existing, created: false };
    const journalId = findJournal(tx);
    if (!journalId) throw new StoreError('not-found', 'This workspace has no Journal.');

    const weeks = liveChildren(tx, journalId);
    const startOf = (row: { props: unknown }) => (row.props as { weekStart: string }).weekStart;
    const nextIndex = weeks.findIndex((w) => startOf(w) > input.weekStart);
    const before = nextIndex < 0 ? weeks.at(-1) : weeks[nextIndex - 1];
    const after = nextIndex < 0 ? undefined : weeks[nextIndex];
    const weekKey = keyBetween(before?.sortKey ?? null, after?.sortKey ?? null);

    const paragraph = registry.get('paragraph')!;
    const emptyParagraph = (parentId: string, sortKey: string) => ({
      id: randomUUID(),
      type: 'paragraph',
      parentId,
      sortKey,
      content: [],
      props: paragraph.props.parse({}),
      ...derivedText(paragraph, paragraph.props.parse({}), []),
      createdAt: now,
      updatedAt: now,
    });

    const weekId = randomUUID();
    const weekRow = {
      id: weekId,
      type: 'journalWeek',
      parentId: journalId,
      sortKey: weekKey,
      content: null,
      props: { weekStart: input.weekStart },
      ...derivedText(registry.get('journalWeek')!, { weekStart: input.weekStart }, null),
      createdAt: now,
      updatedAt: now,
    };
    const keys = keysBetween(null, null, 8);
    const rows: (typeof blocks.$inferInsert)[] = [weekRow, emptyParagraph(weekId, keys[0]!)];
    weekDays(input.weekStart).forEach((date, index) => {
      const dayId = randomUUID();
      rows.push({
        id: dayId,
        type: 'journalDay',
        parentId: weekId,
        sortKey: keys[index + 1]!,
        content: null,
        props: { date },
        ...derivedText(registry.get('journalDay')!, { date }, null),
        createdAt: now,
        updatedAt: now,
      });
      rows.push(emptyParagraph(dayId, keyBetween(null, null)));
    });
    tx.insert(blocks).values(rows).run();
    return { week: toBlockRow({ ...weekRow, deletedAt: null }), created: true };
  });
}

/**
 * The rules a week or a day obeys beyond its props and parent type, for any write: a week's
 * Monday is unique in the Journal; a day's date falls in its week and is unique in it.
 */
export function checkJournalRow(
  db: Db,
  row: { id: string; type: string; parentId: string; props: unknown },
): void {
  if (row.type === 'journalWeek') {
    const { weekStart } = row.props as { weekStart: string };
    const other = findWeek(db, weekStart);
    if (other && other.id !== row.id) throw invalid(`The week of ${weekStart} exists already.`);
    return;
  }
  if (row.type !== 'journalDay') return;
  const { date } = row.props as { date: string };
  const week = getRow(db, row.parentId);
  const weekStart = (week?.props as { weekStart?: string } | undefined)?.weekStart;
  if (!weekStart || !inWeek(weekStart, date)) {
    throw invalid(`The day ${date} is not in its week.`);
  }
  const twin = db.all<{ id: string }>(sql`
    SELECT id FROM blocks
    WHERE parent_id = ${row.parentId} AND type = 'journalDay' AND deleted_at IS NULL
      AND id <> ${row.id} AND json_extract(props, '$.date') = ${date}
    LIMIT 1`);
  if (twin.length > 0) throw invalid(`The day ${date} exists already in its week.`);
}

/**
 * Gives a week its own title, shown beside the computed heading (§14.3); blank text removes it.
 * Returns the week as stored.
 */
export function setWeekTitle(
  db: WorkspaceDb,
  input: { id: string; title: string },
  options: OperationOptions = {},
): BlockRow {
  const now = options.now ?? Date.now();
  const registry = options.registry ?? blockTypes;
  const title = input.title.replace(/\s+/g, ' ').trim();
  if (title.length > 500) throw invalid('A week title is at most 500 characters.');
  return immediate(db, (tx) => {
    const row = getRow(tx, input.id);
    if (!row || row.deletedAt !== null || row.type !== 'journalWeek') {
      throw new StoreError('not-found', 'This week does not exist.');
    }
    const current = row.props as { weekStart: string; title?: string };
    const props = { weekStart: current.weekStart, ...(title ? { title } : {}) };
    if ((current.title ?? '') !== title) {
      recorderFor(tx, options, now).change(row);
      tx.update(blocks)
        .set({
          props,
          ...derivedText(registry.get('journalWeek')!, props, null),
          updatedAt: now,
        })
        .where(eq(blocks.id, input.id))
        .run();
    }
    return toBlockRow({ ...row, props });
  });
}
