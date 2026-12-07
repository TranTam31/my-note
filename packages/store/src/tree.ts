// Tree helpers shared by the store's operations outside an editor batch (pages, databases):
// reading rows and ancestors, placing a block among its siblings, checking a new parent.
import {
  allowsChild,
  compareSiblings,
  keyBetween,
  type AnyBlockTypeDefinition,
  type BlockRow,
  type Registry,
} from '@mynote/model';
import { and, eq, isNull } from 'drizzle-orm';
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
  if (movingId !== undefined) {
    if (parentId === movingId || ancestors(db, parentId).some((a) => a.id === movingId)) {
      throw invalid('A page or block cannot be moved inside itself.');
    }
  }
  return parent;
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
}

export function immediate<T>(db: WorkspaceDb, fn: (tx: Tx) => T): T {
  return db.transaction(fn, { behavior: 'immediate' });
}

export function parseProps(definition: AnyBlockTypeDefinition, value: unknown): unknown {
  const parsed = definition.props.safeParse(value);
  if (!parsed.success) throw invalid(`Invalid ${definition.type} properties.`);
  return parsed.data;
}
