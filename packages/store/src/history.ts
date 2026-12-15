// Edit history kept per day (ARCHITECTURE.md §14.1): at most one `block_history` row per block per
// local day, written by editor batches and page operations in their own transaction, the first
// time a block is touched that day. Imports and automatic set-up (the Journal's weeks, upgrades
// at open) are not recorded.
import { blockTypes, localDate, type IsoDate, type Registry } from '@mynote/model';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { blockHistory, blocks } from './schema';
import { CHUNK, MAX_DEPTH, type Db, type OperationOptions } from './tree';

export type HistoryKind = 'created' | 'changed' | 'deleted';

/** A block as it was before a day's first change. */
export interface HistoryBefore {
  type: string;
  parentId: string | null;
  sortKey: string;
  props: unknown;
  content: unknown;
}

export interface HistoryEntry {
  blockId: string;
  pageId: string;
  day: IsoDate;
  kind: HistoryKind;
  before: HistoryBefore | null;
}

/** Props that are UI state, not content or settings: a change to them alone is not recorded. */
export const UI_STATE_PROPS: readonly string[] = ['open'];

/** The props without UI state, for comparing whether a change is worth recording. */
export function withoutUiState(props: unknown): unknown {
  if (!props || typeof props !== 'object' || Array.isArray(props)) return props;
  const out: Record<string, unknown> = { ...(props as Record<string, unknown>) };
  for (const key of UI_STATE_PROPS) delete out[key];
  return out;
}

/** Types a history row is counted under: pages, databases and Journal weeks (§14.1). */
function historyPageTypes(registry: Registry): Set<string> {
  return new Set(
    registry.definitions
      .filter((d) => d.isPage || d.placementOnly || d.type === 'journalWeek')
      .map((d) => d.type),
  );
}

export interface HistoryOptions {
  registry: Registry;
  now: number;
  /** False only for measurements (`pnpm bench`): history off. */
  enabled?: boolean | undefined;
}

/**
 * Records one transaction's changes. Call `change` and `delete` before writing the block, so the
 * row read is still the block as it was; `create` after inserting it.
 */
export class HistoryRecorder {
  readonly day: IsoDate;
  private readonly enabled: boolean;
  private readonly pageTypes: Set<string>;
  /** Nearest page above (or at) a block, by block ID, for this transaction. */
  private readonly pages = new Map<string, string>();

  constructor(
    private readonly db: Db,
    options: HistoryOptions,
  ) {
    this.day = localDate(new Date(options.now));
    this.enabled = options.enabled ?? true;
    this.pageTypes = historyPageTypes(options.registry);
  }

  /** A block that did not exist before (new ID). */
  create(id: string, type: string, parentId: string | null): void {
    if (!this.enabled) return;
    this.db
      .insert(blockHistory)
      .values({
        blockId: id,
        day: this.day,
        pageId: this.pageFor(id, type, parentId),
        kind: 'created',
        before: null,
      })
      .onConflictDoNothing()
      .run();
  }

  /**
   * Many new blocks at once, each with its page (a duplicated page): multi-row inserts, since a
   * copy of 2,000 blocks would otherwise be 2,000 statements.
   */
  createMany(entries: readonly { id: string; pageId: string }[]): void {
    if (!this.enabled) return;
    const rows = entries.map((e) => ({
      blockId: e.id,
      day: this.day,
      pageId: e.pageId,
      kind: 'created' as const,
      before: null,
    }));
    // Five columns a row: stay well under SQLite's bound-parameter limit.
    for (let i = 0; i < rows.length; i += CHUNK / 5) {
      this.db
        .insert(blockHistory)
        .values(rows.slice(i, i + CHUNK / 5))
        .onConflictDoNothing()
        .run();
    }
  }

  /**
   * A block about to change (content, props, type or place), or to come back from the trash.
   * Its place and type afterwards name its page: a block turned into a page counts for itself.
   */
  change(
    before: HistoryBefore & { id: string },
    after: { parentId?: string | null; type?: string } = {},
  ): void {
    const pageId = this.pageFor(
      before.id,
      after.type ?? before.type,
      after.parentId === undefined ? before.parentId : after.parentId,
    );
    this.touch(before, 'changed', pageId);
  }

  /** A block about to be deleted (soft): it still counts for the page it was in. */
  delete(before: HistoryBefore & { id: string }): void {
    this.touch(before, 'deleted', this.pageFor(before.id, before.type, before.parentId));
  }

  private touch(before: HistoryBefore & { id: string }, kind: HistoryKind, pageId: string): void {
    if (!this.enabled) return;
    const where = and(eq(blockHistory.blockId, before.id), eq(blockHistory.day, this.day));
    const existing = this.db
      .select({ kind: blockHistory.kind, pageId: blockHistory.pageId })
      .from(blockHistory)
      .where(where)
      .get();
    if (existing) {
      // Created today stays created, and created then deleted today leaves nothing. The row
      // follows the block to the page it is in after the day's last change.
      if (existing.kind === 'created' && kind === 'deleted') {
        this.db.delete(blockHistory).where(where).run();
        return;
      }
      const next = existing.kind === 'created' ? 'created' : kind;
      if (existing.kind !== next || existing.pageId !== pageId) {
        this.db.update(blockHistory).set({ kind: next, pageId }).where(where).run();
      }
      return;
    }
    // A block created today, deleted and brought back (undo) is still one created today.
    const created = this.db
      .select({ createdAt: blocks.createdAt })
      .from(blocks)
      .where(eq(blocks.id, before.id))
      .get();
    if (created && localDate(new Date(created.createdAt)) === this.day) {
      if (kind !== 'deleted') {
        this.db
          .insert(blockHistory)
          .values({ blockId: before.id, day: this.day, pageId, kind: 'created', before: null })
          .run();
      }
      return;
    }
    this.db
      .insert(blockHistory)
      .values({
        blockId: before.id,
        day: this.day,
        pageId,
        kind,
        before: {
          type: before.type,
          parentId: before.parentId,
          sortKey: before.sortKey,
          props: before.props,
          content: before.content ?? null,
        },
      })
      .run();
  }

  /** The block itself when it is a page, database or week; else the nearest one above its parent. */
  private pageFor(id: string, type: string, parentId: string | null): string {
    if (this.pageTypes.has(type) || parentId === null) return id;
    return this.pageAbove(parentId);
  }

  private pageAbove(startId: string): string {
    const walked: string[] = [];
    let current: string | null = startId;
    let found: string | undefined;
    for (let depth = 0; current !== null && depth <= MAX_DEPTH; depth += 1) {
      const known = this.pages.get(current);
      if (known !== undefined) {
        found = known;
        break;
      }
      walked.push(current);
      const row: { type: string; parentId: string | null } | undefined = this.db
        .select({ type: blocks.type, parentId: blocks.parentId })
        .from(blocks)
        .where(eq(blocks.id, current))
        .get();
      if (!row) break;
      if (this.pageTypes.has(row.type) || row.parentId === null) {
        found = current;
        break;
      }
      current = row.parentId;
    }
    // A broken chain (never in a checked workspace) counts for where the walk started.
    const page = found ?? startId;
    for (const id of walked) this.pages.set(id, page);
    return page;
  }
}

/** The recorder for one operation's transaction, from the operation's options. */
export function recorderFor(
  tx: Db,
  options: OperationOptions,
  now = options.now ?? Date.now(),
): HistoryRecorder {
  return new HistoryRecorder(tx, {
    registry: options.registry ?? blockTypes,
    now,
    enabled: options.history,
  });
}

/** Deletes the history of purged blocks, and of blocks counted under a purged page. */
export function deleteHistory(db: Db, ids: readonly string[]): void {
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    db.delete(blockHistory)
      .where(or(inArray(blockHistory.blockId, chunk), inArray(blockHistory.pageId, chunk)))
      .run();
  }
}

// ---------------------------------------------------------------------------------------------
// Reads

export interface EditedPage {
  pageId: string;
  added: number;
  changed: number;
  removed: number;
}

/** Every page, database and week edited on a day, with its counts, by page ID (§14.3 Edited pages). */
export function editedPagesOn(db: Db, day: IsoDate): EditedPage[] {
  return db.all<EditedPage>(sql`
    SELECT page_id AS pageId,
      SUM(kind = 'created') AS added,
      SUM(kind = 'changed') AS changed,
      SUM(kind = 'deleted') AS removed
    FROM block_history WHERE day = ${day}
    GROUP BY page_id ORDER BY page_id`);
}

/** A page's history rows, newest day first, for one day or a range of days (both ends included). */
export function pageHistory(
  db: Db,
  pageId: string,
  days: { from?: IsoDate | undefined; to?: IsoDate | undefined } = {},
): HistoryEntry[] {
  const rows = db.all<{
    block_id: string;
    page_id: string;
    day: IsoDate;
    kind: HistoryKind;
    before: string | null;
  }>(sql`
    SELECT block_id, page_id, day, kind, before FROM block_history
    WHERE page_id = ${pageId}
      ${days.from !== undefined ? sql`AND day >= ${days.from}` : sql``}
      ${days.to !== undefined ? sql`AND day <= ${days.to}` : sql``}
    ORDER BY day DESC, block_id`);
  return rows.map((row) => ({
    blockId: row.block_id,
    pageId: row.page_id,
    day: row.day,
    kind: row.kind,
    before: row.before === null ? null : (JSON.parse(row.before) as HistoryBefore),
  }));
}
