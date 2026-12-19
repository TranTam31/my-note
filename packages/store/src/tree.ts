// Tree helpers shared by the store's operations outside an editor batch (pages, databases):
// reading rows and ancestors, placing a block among its siblings, checking a new parent.
import {
  allowsChild,
  compareSiblings,
  JOURNAL_REFUSED_TYPES,
  keyBetween,
  STUDY_STRUCTURE_TYPES,
  type AnyBlockTypeDefinition,
  type BlockRow,
  type Registry,
} from '@mynote/model';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { StoreError } from './errors';
import { blockLinks, blocks } from './schema';
import type { WorkspaceDb } from './workspace';

/** Deepest nesting walked; deeper trees are refused as corrupt. */
export const MAX_DEPTH = 10_000;
/** SQLite bound-parameter lists are split into chunks of this size. */
export const CHUNK = 500;

export type Tx = Parameters<Parameters<WorkspaceDb['transaction']>[0]>[0];
export type Db = WorkspaceDb | Tx;

/**
 * What an operation changed, for open editors (§8.5): `rows` now sit where they say (live);
 * `removed` are no longer live. Editors apply both as patches outside their undo history.
 */
export interface TreeChange {
  rows: BlockRow[];
  removed: string[];
}

/** Where a block goes among its new siblings: right before or after one of them, or at the end. */
export interface Position {
  before?: string | undefined;
  after?: string | undefined;
}

export interface Row {
  id: string;
  type: string;
  parentId: string | null;
  sortKey: string;
  content: unknown;
  props: unknown;
  deletedAt: number | null;
}

export const rowColumns = {
  id: blocks.id,
  type: blocks.type,
  parentId: blocks.parentId,
  sortKey: blocks.sortKey,
  content: blocks.content,
  props: blocks.props,
  deletedAt: blocks.deletedAt,
};

export function getRow(db: Db, id: string): Row | undefined {
  return db.select(rowColumns).from(blocks).where(eq(blocks.id, id)).get();
}

export function toBlockRow(row: Row): BlockRow {
  return {
    id: row.id,
    type: row.type,
    parentId: row.parentId,
    sortKey: row.sortKey,
    content: row.content,
    props: row.props,
  };
}

export function invalid(message: string): StoreError {
  return new StoreError('invalid-change', message);
}

export function definitionOf(registry: Registry, type: string): AnyBlockTypeDefinition {
  const definition = registry.get(type);
  if (!definition) throw invalid(`Unknown block type ${type}.`);
  return definition;
}

/** A block's ancestors from its parent up to the workspace root, nearest first. */
export function ancestors(db: Db, id: string): Row[] {
  const out: Row[] = [];
  let current = getRow(db, id)?.parentId ?? null;
  while (current !== null) {
    if (out.length > MAX_DEPTH) throw invalid('The block tree is too deep.');
    const row = getRow(db, current);
    if (!row) break;
    out.push(row);
    current = row.parentId;
  }
  return out;
}

/** Live, with every ancestor live. */
export function isReachable(db: Db, row: Row): boolean {
  return row.deletedAt === null && ancestors(db, row.id).every((a) => a.deletedAt === null);
}

export function requireLive(db: Db, id: string, what = 'block'): Row {
  const row = getRow(db, id);
  if (!row || !isReachable(db, row)) {
    throw new StoreError('not-found', `This ${what} does not exist or is in the trash.`);
  }
  return row;
}

/** Live children of a parent in sibling order, without `excludeId`. */
export function liveChildren(db: Db, parentId: string, excludeId?: string): Row[] {
  return db
    .select(rowColumns)
    .from(blocks)
    .where(and(eq(blocks.parentId, parentId), isNull(blocks.deletedAt)))
    .all()
    .filter((row) => row.id !== excludeId)
    .sort(compareSiblings);
}

/** A key that puts a block at `position` among the live children of `parentId`. */
export function keyAt(db: Db, parentId: string, position: Position, movingId?: string): string {
  const siblings = liveChildren(db, parentId, movingId);
  if (position.before !== undefined && position.after !== undefined) {
    throw invalid('A position names either the block before or the block after, not both.');
  }
  const anchorId = position.before ?? position.after;
  if (anchorId === undefined) return keyBetween(siblings.at(-1)?.sortKey ?? null, null);
  const index = siblings.findIndex((s) => s.id === anchorId);
  if (index < 0) throw invalid('The block to place next to is not in that place.');
  const anchor = siblings[index]!.sortKey;
  // Siblings may share a key (ties are broken by ID, §6.2): step over equal keys.
  if (position.after !== undefined) {
    const next = siblings.slice(index + 1).find((s) => s.sortKey > anchor);
    return keyBetween(anchor, next?.sortKey ?? null);
  }
  const previous = siblings
    .slice(0, index)
    .reverse()
    .find((s) => s.sortKey < anchor);
  return keyBetween(previous?.sortKey ?? null, anchor);
}

/** The new parent exists, is live, may hold the type, and is not the block or inside it. */
export function checkNewParent(
  db: Db,
  registry: Registry,
  definition: AnyBlockTypeDefinition,
  parentId: string,
  movingId?: string,
): Row {
  const parent = requireLive(db, parentId, 'place');
  const parentDefinition = definitionOf(registry, parent.type);
  if (!allowsChild(parentDefinition, definition)) {
    throw invalid(`A ${definition.type} cannot go inside a ${parentDefinition.type}.`);
  }
  const above = ancestors(db, parentId);
  if (movingId !== undefined) {
    if (parentId === movingId || above.some((a) => a.id === movingId)) {
      throw invalid('A page or block cannot be moved inside itself.');
    }
  }
  if (FIXED_TYPES.includes(definition.type) && movingId !== undefined) {
    throw invalid(
      definition.type === 'study' || definition.type === 'vocabulary'
        ? 'English study and its vocabulary cannot be moved.'
        : 'The Journal, its weeks and its days cannot be moved.',
    );
  }
  const area = [parent, ...above].find((a) => a.type in PAGE_FREE_AREAS);
  if (area) checkPageFreeContent(db, definition.type, area.type, movingId);
  return parent;
}

/** Types that make up the Journal itself: set up by the store, never moved or trashed (§14.3). */
export const JOURNAL_STRUCTURE_TYPES: readonly string[] = ['journal', 'journalWeek', 'journalDay'];

/** Blocks set up by the store and never moved, duplicated or trashed (§14.3, §14.6). */
export const FIXED_TYPES: readonly string[] = [
  ...JOURNAL_STRUCTURE_TYPES,
  ...STUDY_STRUCTURE_TYPES,
];

/**
 * Blocks under which no page or database may sit, at any depth, by type: the Journal (§14.3) and
 * a term, whose note holds ordinary blocks only (§14.6). The value names the area in messages.
 */
const PAGE_FREE_AREAS: Readonly<Record<string, string>> = {
  journal: 'the Journal',
  term: 'a term',
};

/**
 * The page-free area the block is in (the block itself or one of its ancestors): the type of the
 * Journal or term above it, or undefined.
 */
export function pageFreeArea(db: Db, id: string): string | undefined {
  const row = getRow(db, id);
  if (!row) return undefined;
  return [row, ...ancestors(db, id)].find((a) => a.type in PAGE_FREE_AREAS)?.type;
}

/** Whether the block, or one of its ancestors, is the Journal. */
export function inJournal(db: Db, id: string): boolean {
  return pageFreeArea(db, id) === 'journal';
}

/** The refusal for a page or database going into a page-free area (`journal` or `term`). */
export function pageFreeRefusal(area: string): StoreError {
  return invalid(`Pages and databases cannot go in ${PAGE_FREE_AREAS[area] ?? 'this place'}.`);
}

/**
 * Refuses a page or database anywhere under the Journal or a term (§14.3, §14.6): the block
 * itself, or, for a block moved in, anything live in its subtree.
 */
export function checkPageFreeContent(db: Db, type: string, area: string, movingId?: string): void {
  if (JOURNAL_REFUSED_TYPES.includes(type)) throw pageFreeRefusal(area);
  if (movingId === undefined) return;
  const refused = sql.join(
    JOURNAL_REFUSED_TYPES.map((t) => sql`${t}`),
    sql`, `,
  );
  const found = db.all<{ id: string }>(sql`
    WITH RECURSIVE tree AS (
      SELECT id, type, 0 AS depth FROM blocks WHERE parent_id = ${movingId} AND deleted_at IS NULL
      UNION ALL
      SELECT c.id, c.type, t.depth + 1 FROM blocks c JOIN tree t ON c.parent_id = t.id
      WHERE c.deleted_at IS NULL AND t.depth < ${MAX_DEPTH}
    )
    SELECT id FROM tree WHERE type IN (${refused}) LIMIT 1`);
  if (found.length > 0) throw pageFreeRefusal(area);
}

export function writeLinks(
  db: Db,
  id: string,
  definition: AnyBlockTypeDefinition,
  props: unknown,
  content: unknown,
): void {
  db.delete(blockLinks).where(eq(blockLinks.sourceId, id)).run();
  const targets = definition.links({ props, content });
  if (targets.length > 0) {
    db.insert(blockLinks)
      .values(targets.map((targetId) => ({ sourceId: id, targetId })))
      .run();
  }
}

export interface OperationOptions {
  now?: number;
  registry?: Registry;
  /** False only for measurements (`pnpm bench`): no edit history written (§14.1). */
  history?: boolean;
}

export function immediate<T>(db: WorkspaceDb, fn: (tx: Tx) => T): T {
  return db.transaction(fn, { behavior: 'immediate' });
}

export function parseProps(definition: AnyBlockTypeDefinition, value: unknown): unknown {
  const parsed = definition.props.safeParse(value);
  if (!parsed.success) throw invalid(`Invalid ${definition.type} properties.`);
  return parsed.data;
}
