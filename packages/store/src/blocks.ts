// Block store: workspace content setup, loading a subtree, applying change batches
// (ARCHITECTURE.md §6, §8.1, §8.4).
import { createHash, randomUUID } from 'node:crypto';
import {
  allowsChild,
  blockTypes,
  blockSearchText,
  JOURNAL_REFUSED_TYPES,
  keyBetween,
  type AnyBlockTypeDefinition,
  type ApplyChangesRequest,
  type ApplyChangesResult,
  type BlockChange,
  type BlockRow,
  type Registry,
  type Topic,
} from '@mynote/model';
import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import { ensureHistoryStart } from './edited-pages';
import { StoreError } from './errors';
import { HistoryRecorder, withoutUiState } from './history';
import { checkJournalRow, ensureJournal } from './journal';
import { appliedBatches, blockLinks, blocks, meta } from './schema';
import { topicTree, withKnownTopics } from './topics';
import { isStudyType } from './study';
import { pageFreeArea, pageFreeRefusal } from './tree';
import type { WorkspaceDb } from './workspace';

/** Applied batches are kept this long for resends after a lost acknowledgement (§6.9). */
export const APPLIED_BATCH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** Deepest nesting walked when checking ancestors; deeper trees are refused as corrupt. */
const MAX_DEPTH = 10_000;

export const STARTER_PAGE_TITLE = 'Getting started';

export interface WorkspaceContent {
  rootId: string;
}

/** JSON with sorted object keys, so equal values always compare and hash equal. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
      );
    }
    return v;
  });
}

/** Plain text and folded search text of a block, as its type defines them. */
export function derivedText(
  definition: AnyBlockTypeDefinition,
  props: unknown,
  content: unknown,
): { text: string; searchText: string } {
  const block = { props, content: content ?? null };
  const text = definition.text(block);
  return { text, searchText: blockSearchText(text, content, definition.searchTerms?.(block)) };
}

/**
 * Creates the workspace root and a starter page on first open, and the Journal when it is
 * missing, and returns the root ID (§6.5, §14.3). Runs inside the caller's transaction.
 */
export function ensureWorkspaceContent(db: WorkspaceDb, now = Date.now()): WorkspaceContent {
  const existing = db.select().from(meta).where(eq(meta.key, 'root_block_id')).get();
  if (existing) {
    // Workspaces made before the Journal get it at their next open (§14.3).
    ensureJournal(db, now);
    ensureHistoryStart(db, now);
    return { rootId: existing.value };
  }
  const rootId = randomUUID();
  const pageId = randomUUID();
  const page = blockTypes.get('page')!;
  const pageProps = { title: STARTER_PAGE_TITLE };
  db.insert(blocks)
    .values({
      id: rootId,
      type: 'workspace',
      parentId: null,
      sortKey: keyBetween(null, null),
      content: null,
      props: {},
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(blocks)
    .values({
      id: pageId,
      type: 'page',
      parentId: rootId,
      sortKey: keyBetween(null, null),
      content: null,
      props: pageProps,
      ...derivedText(page, pageProps, null),
      createdAt: now,
      updatedAt: now,
    })
    .run();
  db.insert(meta).values({ key: 'root_block_id', value: rootId }).run();
  ensureJournal(db, now);
  ensureHistoryStart(db, now);
  return { rootId };
}

export interface LoadedTree {
  root: BlockRow;
  /** Live descendants of the root, stopping below pages and databases (§8.1). Unordered. */
  rows: BlockRow[];
  /** When the root was created (ms since the epoch). */
  createdAt: number;
  /**
   * The latest `updated_at` of the root and its loaded content, not counting pages and databases
   * inside it, which have their own. Deleting a block does not move it.
   */
  editedAt: number;
}

interface RawRow {
  id: string;
  type: string;
  parent_id: string | null;
  sort_key: string;
  content: string | null;
  props: string;
}

interface TimedRow extends RawRow {
  created_at: number;
  updated_at: number;
}

function fromRaw(row: RawRow): BlockRow {
  return {
    id: row.id,
    type: row.type,
    parentId: row.parent_id,
    sortKey: row.sort_key,
    content: row.content === null ? null : (JSON.parse(row.content) as unknown),
    props: JSON.parse(row.props) as unknown,
  };
}

/**
 * Loads a live block and its live descendants with one recursive query. Blocks whose type loads
 * its children separately (pages, databases) appear as leaves; the root may be any block.
 */
export function loadTree(
  db: WorkspaceDb,
  rootId: string,
  registry: Registry = blockTypes,
): LoadedTree {
  const rootRow = db.all<TimedRow>(sql`
    SELECT id, type, parent_id, sort_key, content, props, created_at, updated_at FROM blocks
    WHERE id = ${rootId} AND deleted_at IS NULL`)[0];
  if (!rootRow) throw new StoreError('not-found', 'This page does not exist or is in the trash.');
  const leafTypes = sql.join(
    registry.separateBodyTypes.map((type) => sql`${type}`),
    sql`, `,
  );
  // Types never shown in an editor (the vocabulary): left out with everything under them.
  const hiddenTypes = sql.join(
    ['', ...registry.hiddenTypes].map((type) => sql`${type}`),
    sql`, `,
  );
  const rows = db.all<TimedRow>(sql`
    WITH RECURSIVE tree AS (
      SELECT b.id, b.type, b.parent_id, b.sort_key, b.content, b.props, b.created_at,
        b.updated_at, 0 AS depth
      FROM blocks b WHERE b.parent_id = ${rootId} AND b.deleted_at IS NULL
        AND b.type NOT IN (${hiddenTypes})
      UNION ALL
      SELECT c.id, c.type, c.parent_id, c.sort_key, c.content, c.props, c.created_at,
        c.updated_at, t.depth + 1
      FROM blocks c JOIN tree t ON c.parent_id = t.id
      WHERE c.deleted_at IS NULL AND t.type NOT IN (${leafTypes}) AND t.depth < ${MAX_DEPTH}
        AND c.type NOT IN (${hiddenTypes})
    )
    SELECT id, type, parent_id, sort_key, content, props, created_at, updated_at FROM tree`);
  const ownBody = new Set(registry.separateBodyTypes);
  let editedAt = rootRow.updated_at;
  for (const row of rows) {
    if (!ownBody.has(row.type) && row.updated_at > editedAt) editedAt = row.updated_at;
  }
  return {
    root: fromRaw(rootRow),
    rows: rows.map(fromRaw),
    createdAt: rootRow.created_at,
    editedAt,
  };
}

interface ExistingRow {
  id: string;
  type: string;
  parentId: string | null;
  sortKey: string;
  content: unknown;
  props: unknown;
  updatedAt: number;
  deletedAt: number | null;
}

function invalid(message: string): StoreError {
  return new StoreError('invalid-change', message);
}

function requestHash(request: ApplyChangesRequest): string {
  return createHash('sha256')
    .update(canonicalJson({ rootId: request.rootId, changes: request.changes }))
    .digest('hex');
}

type Placement = Extract<BlockChange, { op: 'upsert' | 'place' }>;

/**
 * Orders upserts and places parents-first: a parent that is new in the batch comes before its
 * children, whatever order the renderer sent (§8.4). Deletes go last.
 */
export function orderChanges(changes: readonly BlockChange[]): BlockChange[] {
  const seen = new Set<string>();
  const placements = new Map<string, Placement>();
  const deletes: BlockChange[] = [];
  for (const change of changes) {
    if (seen.has(change.id)) throw invalid(`Block ${change.id} appears twice in one batch.`);
    seen.add(change.id);
    if (change.op === 'delete') deletes.push(change);
    else placements.set(change.id, change);
  }
  const ordered: BlockChange[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  for (const start of placements.values()) {
    if (state.get(start.id) === 'done') continue;
    // Walk up the in-batch parent chain, then emit it top-down.
    const chain: Placement[] = [];
    let current: Placement | undefined = start;
    while (current && state.get(current.id) !== 'done') {
      if (state.get(current.id) === 'visiting') {
        throw invalid('The batch places blocks inside each other (a cycle).');
      }
      state.set(current.id, 'visiting');
      chain.push(current);
      current = placements.get(current.parentId);
    }
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      state.set(chain[i]!.id, 'done');
      ordered.push(chain[i]!);
    }
  }
  return [...ordered, ...deletes];
}

export interface ApplyOptions {
  now?: number;
  registry?: Registry;
  /** False only for measurements (`pnpm bench`): no edit history written. */
  history?: boolean;
}

/**
 * Applies one change batch in a single `BEGIN IMMEDIATE` transaction (§8.4): idempotent by
 * batch ID, ordered parents-first, validated against the registry, writing only changed rows.
 */
export function applyChanges(
  db: WorkspaceDb,
  request: ApplyChangesRequest,
  options: ApplyOptions = {},
): ApplyChangesResult {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const hash = requestHash(request);

  return db.transaction(
    (tx) => {
      const previous = tx
        .select()
        .from(appliedBatches)
        .where(eq(appliedBatches.batchId, request.batchId))
        .get();
      if (previous) {
        if (previous.requestHash !== hash) {
          throw new StoreError(
            'batch-conflict',
            'This save was already applied with other changes.',
          );
        }
        return previous.result as ApplyChangesResult;
      }

      const history = new HistoryRecorder(tx, { registry, now, enabled: options.history });
      const writer = new BatchWriter(tx, registry, request.rootId, now, history);
      for (const change of orderChanges(request.changes)) writer.apply(change);
      writer.checkRetypedChildren();

      const result: ApplyChangesResult = {
        batchId: request.batchId,
        rowsWritten: writer.rowsWritten,
      };
      tx.insert(appliedBatches)
        .values({ batchId: request.batchId, requestHash: hash, result, appliedAt: now })
        .run();
      tx.delete(appliedBatches)
        .where(lt(appliedBatches.appliedAt, now - APPLIED_BATCH_RETENTION_MS))
        .run();
      return result;
    },
    { behavior: 'immediate' },
  );
}

type Tx = Parameters<Parameters<WorkspaceDb['transaction']>[0]>[0];

class BatchWriter {
  rowsWritten = 0;
  /** Blocks known to sit inside the editor's root (the root itself included). */
  private readonly inScope = new Set<string>();
  private readonly retyped = new Set<string>();
  /**
   * The editor's root is the Journal or a term, or inside one: no page or database may come in
   * (§14.3, §14.6). The area's type, or undefined.
   */
  private readonly pageFreeArea: string | undefined;
  /** The topic tree, read once when a block in the batch carries topics. */
  private topics: readonly Topic[] | undefined;

  constructor(
    private readonly tx: Tx,
    private readonly registry: Registry,
    private readonly rootId: string,
    private readonly now: number,
    private readonly history: HistoryRecorder,
  ) {
    const root = this.get(rootId);
    if (!root || root.deletedAt !== null)
      throw new StoreError('not-found', 'The page being saved no longer exists.');
    this.inScope.add(rootId);
    this.pageFreeArea = pageFreeArea(tx, rootId);
  }

  apply(change: BlockChange): void {
    if (change.id === this.rootId) throw invalid('An editor cannot change its own root block.');
    switch (change.op) {
      case 'upsert':
        this.upsert(change);
        break;
      case 'place':
        this.place(change);
        break;
      case 'delete':
        this.remove(change.id);
        break;
    }
  }

  private get(id: string): ExistingRow | undefined {
    return this.tx
      .select({
        id: blocks.id,
        type: blocks.type,
        parentId: blocks.parentId,
        sortKey: blocks.sortKey,
        content: blocks.content,
        props: blocks.props,
        updatedAt: blocks.updatedAt,
        deletedAt: blocks.deletedAt,
      })
      .from(blocks)
      .where(eq(blocks.id, id))
      .get();
  }

  private definition(type: string): AnyBlockTypeDefinition {
    const definition = this.registry.get(type);
    if (!definition) throw invalid(`Unknown block type ${type}.`);
    return definition;
  }

  /** The parent exists, is live, may hold this type, and lies inside the root (no cycle for moves). */
  private checkParent(
    id: string,
    definition: AnyBlockTypeDefinition,
    parentId: string,
    moved: boolean,
  ): void {
    const parent = this.get(parentId);
    if (!parent || parent.deletedAt !== null)
      throw invalid(`The parent of block ${id} does not exist.`);
    const parentDefinition = this.definition(parent.type);
    if (!allowsChild(parentDefinition, definition)) {
      throw invalid(`A ${parentDefinition.type} block cannot contain a ${definition.type} block.`);
    }
    this.checkScope(id, parentId, moved);
  }

  /**
   * Walks up from `parentId` to the editor's root. A moved block must not be among the
   * ancestors (cycle, §6.5); every block must stay inside the root's subtree.
   */
  private checkScope(id: string, parentId: string, moved: boolean): void {
    const visited: string[] = [];
    let current: string | null = parentId;
    for (let depth = 0; current !== null; depth += 1) {
      if (current === id) throw invalid('A block cannot be moved inside itself.');
      // Earlier checks only prove "inside the root"; a moved block needs the whole chain.
      if (!moved && this.inScope.has(current)) break;
      if (current === this.rootId) break;
      if (depth > MAX_DEPTH) throw invalid('The block tree is too deep.');
      visited.push(current);
      const row: { parentId: string | null } | undefined = this.tx
        .select({ parentId: blocks.parentId })
        .from(blocks)
        .where(eq(blocks.id, current))
        .get();
      current = row ? row.parentId : null;
    }
    if (current === null) throw invalid(`Block ${id} is outside the page being saved.`);
    for (const ancestor of visited) this.inScope.add(ancestor);
  }

  /** An existing block may only be changed from the editor whose root it currently sits in. */
  private checkCurrentPlace(id: string, existing: ExistingRow): void {
    if (existing.parentId === null) throw invalid('The workspace root cannot be edited.');
    this.checkScope(id, existing.parentId, false);
  }

  private upsert(change: Extract<BlockChange, { op: 'upsert' }>): void {
    const definition = this.definition(change.type);
    if (definition.placementOnly || definition.type === 'workspace' || isStudyType(change.type)) {
      throw invalid(
        `A ${definition.type} block is saved through its own operations, not as an edit.`,
      );
    }
    // Topics the Journal does not define (pasted from another workspace, or deleted since) are
    // dropped rather than refused, so the page's saves never fail over them (§14.3).
    const props = withKnownTopics(
      parseWith(definition.props, change.props, `props of ${change.type} block ${change.id}`),
      () => (this.topics ??= topicTree(this.tx)),
    );
    let content: unknown = null;
    if (definition.content) {
      content = parseWith(
        definition.content,
        change.content,
        `content of ${change.type} block ${change.id}`,
      );
    } else if (change.content !== null && change.content !== undefined) {
      throw invalid(`A ${change.type} block has no content.`);
    }

    const existing = this.get(change.id);
    if (existing) {
      const existingDefinition = this.definition(existing.type);
      if (existingDefinition.placementOnly) {
        throw invalid(`Block ${change.id} is a ${existing.type} and is saved as placement only.`);
      }
      if (isStudyType(existing.type)) {
        throw invalid(
          `A ${existing.type} block is saved through its own operations, not as an edit.`,
        );
      }
    }
    const moved = existing !== undefined && existing.parentId !== change.parentId;
    if (existing) this.checkCurrentPlace(change.id, existing);
    this.checkParent(change.id, definition, change.parentId, moved);
    checkJournalRow(this.tx, {
      id: change.id,
      type: change.type,
      parentId: change.parentId,
      props,
    });
    this.inScope.add(change.id);
    const text = derivedText(definition, props, content);

    if (!existing) {
      this.tx
        .insert(blocks)
        .values({
          id: change.id,
          type: change.type,
          parentId: change.parentId,
          sortKey: change.sortKey,
          content,
          props,
          ...text,
          createdAt: this.now,
          updatedAt: this.now,
        })
        .run();
      this.history.create(change.id, change.type, change.parentId);
      this.rowsWritten += 1;
      this.rebuildLinks(change.id, definition, props, content);
      return;
    }

    const contentChanged =
      existing.type !== change.type ||
      canonicalJson(existing.content) !== canonicalJson(content) ||
      definition.contentProps.some(
        (key) =>
          canonicalJson((existing.props as Record<string, unknown>)[key]) !==
          canonicalJson((props as Record<string, unknown>)[key]),
      );
    const propsChanged = canonicalJson(existing.props) !== canonicalJson(props);
    const placementChanged = moved || existing.sortKey !== change.sortKey;
    const restored = existing.deletedAt !== null;
    if (!contentChanged && !propsChanged && !placementChanged && !restored) return;

    if (existing.type !== change.type) this.retyped.add(change.id);
    // A toggle opened or closed is UI state, not an edit (§14.1).
    const recorded =
      contentChanged ||
      placementChanged ||
      restored ||
      canonicalJson(withoutUiState(existing.props)) !== canonicalJson(withoutUiState(props));
    if (recorded) this.history.change(existing, { parentId: change.parentId, type: change.type });
    this.tx
      .update(blocks)
      .set({
        type: change.type,
        parentId: change.parentId,
        sortKey: change.sortKey,
        content,
        props,
        ...text,
        updatedAt: contentChanged ? this.now : existing.updatedAt,
        deletedAt: null,
      })
      .where(eq(blocks.id, change.id))
      .run();
    this.rowsWritten += 1;
    if (contentChanged) this.rebuildLinks(change.id, definition, props, content);
  }

  private place(change: Extract<BlockChange, { op: 'place' }>): void {
    const existing = this.get(change.id);
    if (!existing) throw invalid(`Block ${change.id} cannot be placed: it does not exist.`);
    const definition = this.definition(existing.type);
    if (isStudyType(existing.type)) {
      throw invalid(`A ${existing.type} block is placed by its own operations, not by an edit.`);
    }
    const moved = existing.parentId !== change.parentId;
    this.checkCurrentPlace(change.id, existing);
    this.checkParent(change.id, definition, change.parentId, moved);
    if (this.pageFreeArea && JOURNAL_REFUSED_TYPES.includes(existing.type)) {
      throw pageFreeRefusal(this.pageFreeArea);
    }
    if (moved || existing.deletedAt !== null) {
      checkJournalRow(this.tx, {
        id: change.id,
        type: existing.type,
        parentId: change.parentId,
        props: existing.props,
      });
    }
    this.inScope.add(change.id);
    if (!moved && existing.sortKey === change.sortKey && existing.deletedAt === null) return;
    this.history.change(existing, { parentId: change.parentId });
    this.tx
      .update(blocks)
      .set({ parentId: change.parentId, sortKey: change.sortKey, deletedAt: null })
      .where(eq(blocks.id, change.id))
      .run();
    this.rowsWritten += 1;
  }

  private remove(id: string): void {
    const existing = this.get(id);
    // Blocks created and deleted between two saves never reached the store; deleting twice is a no-op.
    if (!existing || existing.deletedAt !== null) return;
    if (isStudyType(existing.type)) {
      throw invalid(`A ${existing.type} block is deleted by its own operations, not by an edit.`);
    }
    this.checkCurrentPlace(id, existing);
    this.history.delete(existing);
    this.tx.update(blocks).set({ deletedAt: this.now }).where(eq(blocks.id, id)).run();
    this.rowsWritten += 1;
  }

  private rebuildLinks(
    id: string,
    definition: AnyBlockTypeDefinition,
    props: unknown,
    content: unknown,
  ): void {
    this.tx.delete(blockLinks).where(eq(blockLinks.sourceId, id)).run();
    const targets = definition.links({ props, content });
    if (targets.length > 0) {
      this.tx
        .insert(blockLinks)
        .values(targets.map((targetId) => ({ sourceId: id, targetId })))
        .run();
    }
  }

  /** A block whose type changed must still be allowed to hold its live children. */
  checkRetypedChildren(): void {
    for (const id of this.retyped) {
      const parent = this.definition(this.get(id)!.type);
      const children = this.tx
        .select({ type: blocks.type })
        .from(blocks)
        .where(and(eq(blocks.parentId, id), isNull(blocks.deletedAt)))
        .all();
      for (const child of children) {
        if (!allowsChild(parent, this.definition(child.type))) {
          throw invalid(`A ${parent.type} block cannot contain a ${child.type} block.`);
        }
      }
    }
  }
}

function parseWith<T>(
  schema: { safeParse(value: unknown): { success: boolean; data?: T } },
  value: unknown,
  what: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalid(`Invalid ${what}.`);
  return parsed.data as T;
}
