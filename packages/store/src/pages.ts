// Page and block operations that run outside an editor's change batch (ARCHITECTURE.md §6.5,
// §6.6, §8.5, §8.7): create, rename, move, duplicate, trash, restore, purge, and the reads the
// sidebar, mentions, breadcrumbs and backlinks need.
import { randomUUID } from 'node:crypto';
import {
  allowsChild,
  blockTypes,
  compareSiblings,
  duplicateTitle,
  keyBetween,
  remapMentions,
  type AnyBlockTypeDefinition,
  type BlockRow,
  type Registry,
} from '@mynote/model';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { derivedText } from './blocks';
import { StoreError } from './errors';
import { blockLinks, blocks } from './schema';
import type { WorkspaceDb } from './workspace';

/** Soft-deleted ordinary blocks are purged after this long (§6.6; settled in P3). */
export const DELETED_BLOCK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Deepest nesting walked; deeper trees are refused as corrupt. */
const MAX_DEPTH = 10_000;
/** SQLite bound-parameter lists are split into chunks of this size. */
const CHUNK = 500;

type Tx = Parameters<Parameters<WorkspaceDb['transaction']>[0]>[0];
type Db = WorkspaceDb | Tx;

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

export interface PageSummary {
  id: string;
  title: string;
  icon?: string;
}

export interface SidebarPage extends PageSummary {
  /** Has live subpages sitting directly on it (the sidebar shows an expander). */
  hasChildren: boolean;
}

interface Row {
  id: string;
  type: string;
  parentId: string | null;
  sortKey: string;
  content: unknown;
  props: unknown;
  deletedAt: number | null;
}

const rowColumns = {
  id: blocks.id,
  type: blocks.type,
  parentId: blocks.parentId,
  sortKey: blocks.sortKey,
  content: blocks.content,
  props: blocks.props,
  deletedAt: blocks.deletedAt,
};

function getRow(db: Db, id: string): Row | undefined {
  return db.select(rowColumns).from(blocks).where(eq(blocks.id, id)).get();
}

function toBlockRow(row: Row): BlockRow {
  return {
    id: row.id,
    type: row.type,
    parentId: row.parentId,
    sortKey: row.sortKey,
    content: row.content,
    props: row.props,
  };
}

function pageProps(props: unknown): { title: string; icon?: string } {
  return props as { title: string; icon?: string };
}

function summary(id: string, props: unknown): PageSummary {
  const p = pageProps(props);
  return { id, title: p.title, ...(p.icon ? { icon: p.icon } : {}) };
}

function invalid(message: string): StoreError {
  return new StoreError('invalid-change', message);
}

function definitionOf(registry: Registry, type: string): AnyBlockTypeDefinition {
  const definition = registry.get(type);
  if (!definition) throw invalid(`Unknown block type ${type}.`);
  return definition;
}

/** A block's ancestors from its parent up to the workspace root, nearest first. */
function ancestors(db: Db, id: string): Row[] {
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
function isReachable(db: Db, row: Row): boolean {
  return row.deletedAt === null && ancestors(db, row.id).every((a) => a.deletedAt === null);
}

function requireLive(db: Db, id: string, what = 'block'): Row {
  const row = getRow(db, id);
  if (!row || !isReachable(db, row)) {
    throw new StoreError('not-found', `This ${what} does not exist or is in the trash.`);
  }
  return row;
}

/** Live children of a parent in sibling order, without `excludeId`. */
function liveChildren(db: Db, parentId: string, excludeId?: string): Row[] {
  return db
    .select(rowColumns)
    .from(blocks)
    .where(and(eq(blocks.parentId, parentId), isNull(blocks.deletedAt)))
    .all()
    .filter((row) => row.id !== excludeId)
    .sort(compareSiblings);
}

/** A key that puts a block at `position` among the live children of `parentId`. */
function keyAt(db: Db, parentId: string, position: Position, movingId?: string): string {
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
function checkNewParent(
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

function writeLinks(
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

function immediate<T>(db: WorkspaceDb, fn: (tx: Tx) => T): T {
  return db.transaction(fn, { behavior: 'immediate' });
}

// ---------------------------------------------------------------------------------------------
// Writes (each one transaction)

export interface CreatePageInput {
  /** Chosen by the caller (the editor inserts the block with this ID), or generated. */
  id?: string | undefined;
  parentId: string;
  position?: Position | undefined;
  title?: string | undefined;
  icon?: string | undefined;
}

/** Creates an empty page: one row (§8.7). */
export function createPage(
  db: WorkspaceDb,
  input: CreatePageInput,
  options: OperationOptions = {},
): { page: BlockRow; change: TreeChange } {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const definition = definitionOf(registry, 'page');
  return immediate(db, (tx) => {
    const id = input.id ?? randomUUID();
    if (getRow(tx, id)) throw invalid('A block with this ID already exists.');
    checkNewParent(tx, registry, definition, input.parentId);
    const props = parseProps(definition, {
      title: input.title ?? '',
      ...(input.icon ? { icon: input.icon } : {}),
    });
    const sortKey = keyAt(tx, input.parentId, input.position ?? {});
    tx.insert(blocks)
      .values({
        id,
        type: 'page',
        parentId: input.parentId,
        sortKey,
        content: null,
        props,
        ...derivedText(definition, props, null),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    const page: BlockRow = {
      id,
      type: 'page',
      parentId: input.parentId,
      sortKey,
      content: null,
      props,
    };
    return { page, change: { rows: [page], removed: [] } };
  });
}

export interface UpdatePageInput {
  id: string;
  title?: string | undefined;
  /** A new icon, or null to remove it. */
  icon?: string | null | undefined;
}

/** Renames a page or changes its icon: one row; `updated_at` moves (title and icon are content). */
export function updatePage(
  db: WorkspaceDb,
  input: UpdatePageInput,
  options: OperationOptions = {},
): PageSummary {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  return immediate(db, (tx) => {
    const row = getRow(tx, input.id);
    if (!row) throw new StoreError('not-found', 'This page does not exist.');
    const definition = definitionOf(registry, row.type);
    if (!definition.isPage) throw invalid('Only pages have a title and an icon.');
    const current = pageProps(row.props);
    const next: Record<string, unknown> = { ...(row.props as object) };
    if (input.title !== undefined) next.title = input.title;
    if (input.icon === null) delete next.icon;
    else if (input.icon !== undefined) next.icon = input.icon;
    const props = parseProps(definition, next);
    const p = pageProps(props);
    if (p.title !== current.title || p.icon !== current.icon) {
      tx.update(blocks)
        .set({ props, ...derivedText(definition, props, null), updatedAt: now })
        .where(eq(blocks.id, input.id))
        .run();
    }
    return summary(input.id, props);
  });
}

export interface MoveInput {
  id: string;
  parentId: string;
  position?: Position | undefined;
  /** An exact key instead of a position: puts a block back where it was (Undo after a move). */
  sortKey?: string | undefined;
  /**
   * Also move a page that is in the trash, or sits under a deleted block, and make it live again:
   * a page cut in one editor and pasted in another (§7.4). Only pages.
   */
  revive?: boolean | undefined;
}

/**
 * Moves a page or block, with its subtree, to a new place: one row, `updated_at` unchanged
 * (§6.8). Refuses moves into itself and places that may not hold the block.
 */
export function moveBlock(
  db: WorkspaceDb,
  input: MoveInput,
  options: OperationOptions = {},
): { previous: BlockRow; change: TreeChange } {
  const registry = options.registry ?? blockTypes;
  return immediate(db, (tx) => {
    const row = input.revive ? getRow(tx, input.id) : requireLive(tx, input.id);
    if (!row) throw new StoreError('not-found', 'This page was deleted for good.');
    if (row.parentId === null) throw invalid('The workspace root cannot be moved.');
    const definition = definitionOf(registry, row.type);
    if (input.revive && !definition.isPage) throw invalid('Only pages come back with a move.');
    checkNewParent(tx, registry, definition, input.parentId, input.id);
    const sortKey = input.sortKey ?? keyAt(tx, input.parentId, input.position ?? {}, input.id);
    tx.update(blocks)
      .set({ parentId: input.parentId, sortKey, deletedAt: null })
      .where(eq(blocks.id, input.id))
      .run();
    const moved = toBlockRow({ ...row, parentId: input.parentId, sortKey });
    return { previous: toBlockRow(row), change: { rows: [moved], removed: [] } };
  });
}

interface SubtreeRow extends Row {
  depth: number;
}

/** A block and every live descendant (pages included), parents before children. */
function liveSubtree(db: Db, rootId: string): SubtreeRow[] {
  const rows = db.all<{
    id: string;
    type: string;
    parent_id: string | null;
    sort_key: string;
    content: string | null;
    props: string;
    depth: number;
  }>(sql`
    WITH RECURSIVE tree AS (
      SELECT id, type, parent_id, sort_key, content, props, 0 AS depth
      FROM blocks WHERE id = ${rootId} AND deleted_at IS NULL
      UNION ALL
      SELECT c.id, c.type, c.parent_id, c.sort_key, c.content, c.props, t.depth + 1
      FROM blocks c JOIN tree t ON c.parent_id = t.id
      WHERE c.deleted_at IS NULL AND t.depth < ${MAX_DEPTH}
    )
    SELECT * FROM tree ORDER BY depth`);
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    parentId: r.parent_id,
    sortKey: r.sort_key,
    content: r.content === null ? null : (JSON.parse(r.content) as unknown),
    props: JSON.parse(r.props) as unknown,
    deletedAt: null,
    depth: r.depth,
  }));
}

export interface DuplicateInput {
  id: string;
  /**
   * Where the copy goes, for a pasted copy: it keeps the original's title. Without it, the copy
   * goes right after the original as `Title (n)` (Duplicate).
   */
  parentId?: string | undefined;
  position?: Position | undefined;
}

/**
 * Copies a page and its live subtree with new IDs, right after the original, titled
 * `Title (n)`, or at a given place with the same title. Mentions inside the copy that point into
 * the copy are remapped (§8.7).
 */
export function duplicatePage(
  db: WorkspaceDb,
  input: DuplicateInput,
  options: OperationOptions = {},
): { page: BlockRow; idMap: Record<string, string>; change: TreeChange } {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  return immediate(db, (tx) => {
    const original = requireLive(tx, input.id, 'page');
    const definition = definitionOf(registry, original.type);
    if (!definition.isPage || original.parentId === null) {
      throw invalid('Only pages can be duplicated here.');
    }
    const elsewhere = input.parentId !== undefined;
    const parentId = input.parentId ?? original.parentId;
    // A copy may go inside the original: the subtree is read before anything is written.
    if (elsewhere) checkNewParent(tx, registry, definition, parentId);
    const subtree = liveSubtree(tx, input.id);
    const ids = new Map(subtree.map((row) => [row.id, randomUUID()]));
    const siblingTitles = liveChildren(tx, original.parentId)
      .filter((s) => definitionOf(registry, s.type).isPage)
      .map((s) => pageProps(s.props).title);
    let page: BlockRow | null = null;
    for (const row of subtree) {
      const rowDefinition = definitionOf(registry, row.type);
      const isRoot = row.id === input.id;
      const props =
        isRoot && !elsewhere
          ? {
              ...(row.props as object),
              title: duplicateTitle(pageProps(row.props).title, siblingTitles),
            }
          : row.props;
      const content = remapMentions(row.content, ids);
      const rootKey = () =>
        elsewhere
          ? keyAt(tx, parentId, input.position ?? {})
          : keyAt(tx, parentId, { after: input.id });
      const copy: BlockRow = {
        id: ids.get(row.id)!,
        type: row.type,
        parentId: isRoot ? parentId : ids.get(row.parentId!)!,
        sortKey: isRoot ? rootKey() : row.sortKey,
        content,
        props,
      };
      tx.insert(blocks)
        .values({
          id: copy.id,
          type: copy.type,
          parentId: copy.parentId,
          sortKey: copy.sortKey,
          content,
          props,
          ...derivedText(rowDefinition, props, content),
          createdAt: now,
          updatedAt: now,
        })
        .run();
      writeLinks(tx, copy.id, rowDefinition, props, content);
      if (isRoot) page = copy;
    }
    return {
      page: page!,
      idMap: Object.fromEntries(ids),
      change: { rows: [page!], removed: [] },
    };
  });
}

/** Moves a page or block to the trash (soft delete, §6.6): one row; its subtree stays. */
export function trashBlock(
  db: WorkspaceDb,
  input: { id: string },
  options: OperationOptions = {},
): TreeChange {
  const now = options.now ?? Date.now();
  return immediate(db, (tx) => {
    const row = getRow(tx, input.id);
    if (!row) throw new StoreError('not-found', 'This page does not exist.');
    if (row.parentId === null) throw invalid('The workspace root cannot be deleted.');
    if (row.deletedAt === null) {
      tx.update(blocks).set({ deletedAt: now }).where(eq(blocks.id, input.id)).run();
    }
    return { rows: [], removed: [input.id] };
  });
}

/**
 * Restores a page from the trash with its ID (§6.6). It goes back where it was; if its old place
 * was deleted too, it goes to the end of the nearest live page above (or the top level).
 */
export function restoreBlock(
  db: WorkspaceDb,
  input: { id: string },
  options: OperationOptions = {},
): TreeChange {
  const registry = options.registry ?? blockTypes;
  return immediate(db, (tx) => {
    const row = getRow(tx, input.id);
    if (!row) throw new StoreError('not-found', 'This page was deleted for good.');
    const definition = definitionOf(registry, row.type);
    if (!definition.isPage) throw invalid('Only pages are restored from the trash.');
    if (row.parentId === null) throw invalid('The workspace root cannot be restored.');
    const chain = ancestors(tx, input.id);
    let parentId = row.parentId;
    let sortKey = row.sortKey;
    if (chain.some((a) => a.deletedAt !== null)) {
      const target = nearestLivePage(tx, registry, chain);
      parentId = target;
      sortKey = keyAt(tx, target, {}, input.id);
    }
    tx.update(blocks)
      .set({ parentId, sortKey, deletedAt: null })
      .where(eq(blocks.id, input.id))
      .run();
    return { rows: [toBlockRow({ ...row, parentId, sortKey })], removed: [] };
  });
}

/** The nearest ancestor that is a page or the root and is reachable, from a nearest-first chain. */
function nearestLivePage(db: Db, registry: Registry, chain: readonly Row[]): string {
  for (let i = 0; i < chain.length; i += 1) {
    const candidate = chain[i]!;
    const definition = definitionOf(registry, candidate.type);
    if (!definition.isPage && candidate.type !== 'workspace') continue;
    if (chain.slice(i).every((a) => a.deletedAt === null)) return candidate.id;
  }
  const root = chain.at(-1);
  if (!root || root.type !== 'workspace') throw invalid('The block is outside the workspace.');
  return root.id;
}

/** Every block under `rootId`, live or not, deepest first. */
function wholeSubtreeDeepestFirst(db: Db, rootId: string): string[] {
  return db
    .all<{ id: string }>(
      sql`
    WITH RECURSIVE tree AS (
      SELECT id, 0 AS depth FROM blocks WHERE id = ${rootId}
      UNION ALL
      SELECT c.id, t.depth + 1 FROM blocks c JOIN tree t ON c.parent_id = t.id
      WHERE t.depth < ${MAX_DEPTH}
    )
    SELECT id FROM tree ORDER BY depth DESC`,
    )
    .map((r) => r.id);
}

function deleteForGood(db: Db, ids: readonly string[]): void {
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    db.delete(blockLinks).where(inArray(blockLinks.sourceId, chunk)).run();
  }
  // Deepest first, so foreign keys hold after every statement.
  for (let i = 0; i < ids.length; i += CHUNK) {
    db.delete(blocks)
      .where(inArray(blocks.id, ids.slice(i, i + CHUNK)))
      .run();
  }
}

/**
 * Deletes trashed pages (or soft-deleted blocks) for real, with everything under them, in one
 * transaction (§6.6). Links to them stay and show as missing. With no IDs, empties the trash.
 */
export function purgeBlocks(
  db: WorkspaceDb,
  input: { ids?: readonly string[] | undefined },
  options: OperationOptions = {},
): { purged: number } {
  const registry = options.registry ?? blockTypes;
  return immediate(db, (tx) => {
    const roots = input.ids ?? listTrashIn(tx, registry).map((entry) => entry.id);
    let purged = 0;
    for (const id of roots) {
      const row = getRow(tx, id);
      if (!row) continue;
      if (row.parentId === null) throw invalid('The workspace root cannot be deleted.');
      if (isReachable(tx, row)) throw invalid('Only deleted pages can be deleted for good.');
      const ids = wholeSubtreeDeepestFirst(tx, id);
      deleteForGood(tx, ids);
      purged += ids.length;
    }
    return { purged };
  });
}

/**
 * Purges ordinary blocks deleted longer ago than the retention (§6.6). A page inside such a block
 * is not purged with it: it moves to the end of the nearest live page above and into the trash.
 */
export function purgeExpired(
  db: WorkspaceDb,
  options: OperationOptions & { retentionMs?: number } = {},
): { purged: number; rescued: number } {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const cutoff = now - (options.retentionMs ?? DELETED_BLOCK_RETENTION_MS);
  const pageTypes = registry.definitions.filter((d) => d.isPage).map((d) => d.type);
  return immediate(db, (tx) => {
    const expired = tx
      .select({ id: blocks.id, type: blocks.type })
      .from(blocks)
      .where(sql`${blocks.deletedAt} IS NOT NULL AND ${blocks.deletedAt} < ${cutoff}`)
      .all()
      .filter((row) => !pageTypes.includes(row.type) && row.type !== 'workspace');
    let purged = 0;
    let rescued = 0;
    for (const { id } of expired) {
      if (!getRow(tx, id)) continue; // already purged with an expired ancestor
      for (const pageId of topPagesBelow(tx, registry, id)) {
        const target = nearestLivePage(tx, registry, ancestors(tx, id));
        const page = getRow(tx, pageId)!;
        tx.update(blocks)
          .set({
            parentId: target,
            sortKey: keyAt(tx, target, {}, pageId),
            deletedAt: page.deletedAt ?? now,
          })
          .where(eq(blocks.id, pageId))
          .run();
        rescued += 1;
      }
      const ids = wholeSubtreeDeepestFirst(tx, id);
      deleteForGood(tx, ids);
      purged += ids.length;
    }
    return { purged, rescued };
  });
}

/** Pages under a block with no other page between them and the block. */
function topPagesBelow(db: Db, registry: Registry, id: string): string[] {
  const out: string[] = [];
  const stack = [id];
  while (stack.length > 0) {
    const parentId = stack.pop()!;
    const children = db
      .select({ id: blocks.id, type: blocks.type })
      .from(blocks)
      .where(eq(blocks.parentId, parentId))
      .all();
    for (const child of children) {
      if (definitionOf(registry, child.type).isPage) out.push(child.id);
      else stack.push(child.id);
    }
  }
  return out;
}

export interface TurnIntoPageInput {
  id: string;
  /** The editor's root: the block must sit inside it (§8.4). */
  rootId: string;
}

/**
 * Turn into → Page (§7.4): the block keeps its ID and place, its text becomes the title and its
 * children become the page's body. One row.
 */
export function turnIntoPage(
  db: WorkspaceDb,
  input: TurnIntoPageInput,
  options: OperationOptions = {},
): TreeChange {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const definition = definitionOf(registry, 'page');
  return immediate(db, (tx) => {
    const row = requireLive(tx, input.id);
    const current = definitionOf(registry, row.type);
    if (!current.content || current.canContain === 'none') {
      throw invalid(`A ${row.type} block cannot be turned into a page.`);
    }
    if (!ancestors(tx, input.id).some((a) => a.id === input.rootId)) {
      throw invalid('The block is outside the page being edited.');
    }
    checkNewParent(tx, registry, definition, row.parentId!);
    const title = current.text({ props: row.props, content: row.content }).trim().slice(0, 10_000);
    const props = parseProps(definition, { title });
    tx.update(blocks)
      .set({
        type: 'page',
        content: null,
        props,
        ...derivedText(definition, props, null),
        updatedAt: now,
      })
      .where(eq(blocks.id, input.id))
      .run();
    tx.delete(blockLinks).where(eq(blockLinks.sourceId, input.id)).run();
    return {
      rows: [toBlockRow({ ...row, type: 'page', content: null, props })],
      removed: [],
    };
  });
}

function parseProps(definition: AnyBlockTypeDefinition, value: unknown): unknown {
  const parsed = definition.props.safeParse(value);
  if (!parsed.success) throw invalid(`Invalid ${definition.type} properties.`);
  return parsed.data;
}

// ---------------------------------------------------------------------------------------------
// Reads

/**
 * Live pages sitting directly on a block, in sibling order (§9.1: the sidebar shows pages on the
 * root and on pages, not pages inside toggles).
 */
export function listChildPages(db: Db, parentId: string): SidebarPage[] {
  return db
    .select({
      id: blocks.id,
      props: blocks.props,
      sortKey: blocks.sortKey,
      hasChildren: sql<number>`EXISTS (SELECT 1 FROM blocks c WHERE c.parent_id = "blocks"."id"
        AND c.type = 'page' AND c.deleted_at IS NULL)`,
    })
    .from(blocks)
    .where(and(eq(blocks.parentId, parentId), eq(blocks.type, 'page'), isNull(blocks.deletedAt)))
    .all()
    .sort(compareSiblings)
    .map((row) => ({ ...summary(row.id, row.props), hasChildren: row.hasChildren === 1 }));
}

export interface PageListEntry extends PageSummary {
  /** Titles of the pages above it, from the top. */
  path: string[];
}

/** Every reachable page, for pickers (Move to…, link to page, new tab). */
export function listAllPages(db: Db, rootId: string): PageListEntry[] {
  const rows = db.all<{ id: string; type: string; parent_id: string; props: string }>(sql`
    WITH RECURSIVE live AS (
      SELECT id, type, parent_id, props, 0 AS depth FROM blocks WHERE id = ${rootId}
      UNION ALL
      SELECT c.id, c.type, c.parent_id, c.props, l.depth + 1
      FROM blocks c JOIN live l ON c.parent_id = l.id
      WHERE c.deleted_at IS NULL AND l.depth < ${MAX_DEPTH}
    )
    SELECT id, type, parent_id, props FROM live`);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: PageListEntry[] = [];
  for (const row of rows) {
    if (row.type !== 'page') continue;
    const path: string[] = [];
    for (let p = byId.get(row.parent_id); p && p.id !== rootId; p = byId.get(p.parent_id)) {
      if (p.type === 'page') path.unshift((JSON.parse(p.props) as { title: string }).title);
    }
    out.push({ ...summary(row.id, JSON.parse(row.props)), path });
  }
  return out;
}

export interface TrashEntry extends PageSummary {
  deletedAt: number;
  /** Title of the page it was in, or null at the top level. */
  parentTitle: string | null;
}

function listTrashIn(db: Db, registry: Registry): TrashEntry[] {
  const pageTypes = registry.definitions.filter((d) => d.isPage).map((d) => d.type);
  const deleted = db
    .select(rowColumns)
    .from(blocks)
    .where(and(sql`${blocks.deletedAt} IS NOT NULL`, inArray(blocks.type, pageTypes)))
    .all();
  const out: TrashEntry[] = [];
  for (const row of deleted) {
    const chain = ancestors(db, row.id);
    if (chain.some((a) => a.deletedAt !== null)) continue;
    const parentPage = chain.find((a) => definitionOf(registry, a.type).isPage);
    out.push({
      ...summary(row.id, row.props),
      deletedAt: row.deletedAt!,
      parentTitle: parentPage ? pageProps(parentPage.props).title : null,
    });
  }
  return out.sort((a, b) => b.deletedAt - a.deletedAt);
}

/** Deleted pages whose ancestors are all live: what the user put in the trash (§6.6). */
export function listTrash(db: Db, registry: Registry = blockTypes): TrashEntry[] {
  return listTrashIn(db, registry);
}

export type TargetState = 'live' | 'trash' | 'missing';

export interface ResolvedTarget {
  id: string;
  state: TargetState;
  /** Absent when missing. */
  type?: string;
  /** Page title, or the block's plain text. */
  title?: string;
  icon?: string;
  /** The page the block belongs to (itself for a page). */
  pageId?: string;
}

/** Labels and states of mention targets, page blocks and tabs (§6.9: missing, in trash, live). */
export function resolveTargets(
  db: Db,
  ids: readonly string[],
  registry: Registry = blockTypes,
): ResolvedTarget[] {
  return ids.map((id) => {
    const row = db
      .select({ ...rowColumns, text: blocks.text })
      .from(blocks)
      .where(eq(blocks.id, id))
      .get();
    if (!row) return { id, state: 'missing' };
    const definition = registry.get(row.type);
    const chain = ancestors(db, id);
    const live = row.deletedAt === null && chain.every((a) => a.deletedAt === null);
    const isPage = definition?.isPage === true;
    const page = isPage ? row : chain.find((a) => registry.get(a.type)?.isPage);
    return {
      id,
      state: live ? 'live' : 'trash',
      type: row.type,
      title: row.text,
      ...(isPage && pageProps(row.props).icon ? { icon: pageProps(row.props).icon! } : {}),
      ...(page ? { pageId: page.id } : {}),
    };
  });
}

export interface PagePath {
  state: TargetState;
  /** Pages above it, from the top (the workspace root is not listed). */
  ancestors: PageSummary[];
}

/** The breadcrumb of a page. */
export function pagePath(db: Db, id: string, registry: Registry = blockTypes): PagePath {
  const row = getRow(db, id);
  if (!row) return { state: 'missing', ancestors: [] };
  const chain = ancestors(db, id);
  const live = row.deletedAt === null && chain.every((a) => a.deletedAt === null);
  return {
    state: live ? 'live' : 'trash',
    ancestors: chain
      .filter((a) => registry.get(a.type)?.isPage)
      .reverse()
      .map((a) => summary(a.id, a.props)),
  };
}

export interface BlockLocation {
  state: TargetState;
  /** The page to open. */
  pageId?: string;
  /** Blocks between the page and the target, top first (toggles to open). */
  path: string[];
}

/** Where a block lives, to open it from a link (§9.1). */
export function locateBlock(db: Db, id: string, registry: Registry = blockTypes): BlockLocation {
  const row = getRow(db, id);
  if (!row) return { state: 'missing', path: [] };
  const chain = ancestors(db, id);
  const live = row.deletedAt === null && chain.every((a) => a.deletedAt === null);
  if (registry.get(row.type)?.isPage)
    return { state: live ? 'live' : 'trash', pageId: id, path: [] };
  const pageIndex = chain.findIndex((a) => registry.get(a.type)?.isPage);
  if (pageIndex < 0) return { state: live ? 'live' : 'trash', path: [] };
  return {
    state: live ? 'live' : 'trash',
    pageId: chain[pageIndex]!.id,
    path: chain
      .slice(0, pageIndex)
      .reverse()
      .map((a) => a.id),
  };
}

export interface Backlink {
  sourceId: string;
  /** Plain text of the linking block. */
  text: string;
  pageId: string;
  pageTitle: string;
  pageIcon?: string;
}

/**
 * "Linked from" (§6.9): live blocks on other pages that mention this page or a live block on it.
 */
export function listBacklinks(db: Db, pageId: string, registry: Registry = blockTypes): Backlink[] {
  const leafTypes = sql.join(
    registry.separateBodyTypes.map((type) => sql`${type}`),
    sql`, `,
  );
  const sources = db.all<{ source_id: string }>(sql`
    WITH RECURSIVE body AS (
      SELECT id, type, 0 AS depth FROM blocks WHERE id = ${pageId}
      UNION ALL
      SELECT c.id, c.type, b.depth + 1 FROM blocks c JOIN body b ON c.parent_id = b.id
      WHERE c.deleted_at IS NULL AND (b.depth = 0 OR b.type NOT IN (${leafTypes}))
        AND b.depth < ${MAX_DEPTH}
    )
    SELECT DISTINCT l.source_id FROM block_links l JOIN body ON l.target_id = body.id`);
  const out: Backlink[] = [];
  for (const { source_id: sourceId } of sources) {
    const location = locateBlock(db, sourceId, registry);
    if (location.state !== 'live' || !location.pageId || location.pageId === pageId) continue;
    const source = db
      .select({ text: blocks.text })
      .from(blocks)
      .where(eq(blocks.id, sourceId))
      .get();
    const page = getRow(db, location.pageId)!;
    const p = pageProps(page.props);
    out.push({
      sourceId,
      text: source?.text ?? '',
      pageId: page.id,
      pageTitle: p.title,
      ...(p.icon ? { pageIcon: p.icon } : {}),
    });
  }
  return out.sort(
    (a, b) => a.pageTitle.localeCompare(b.pageTitle) || a.sourceId.localeCompare(b.sourceId),
  );
}
