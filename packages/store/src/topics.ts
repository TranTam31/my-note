// Topics in the store (PLAN.md P14.6, ARCHITECTURE.md §14.3): the tree lives in the Journal's
// props and changes through these operations, one transaction each; assignments live in each
// block's `props.topics`, and `block_topics` follows them through triggers (migration 0008).
import { randomUUID } from 'node:crypto';
import {
  addTopic,
  blockTypes,
  deleteTopic as deleteFromTree,
  knownTopics,
  moveTopic as moveInTree,
  topicsOf,
  topicTreeOf,
  TopicTreeError,
  updateTopic as updateInTree,
  type Registry,
  type Topic,
  type TopicColor,
} from '@mynote/model';
import { eq, sql } from 'drizzle-orm';
import { StoreError } from './errors';
import { findJournal } from './journal';
import { blocks, blockTopics } from './schema';
import { CHUNK, getRow, immediate, invalid, type Db } from './tree';
import type { WorkspaceDb } from './workspace';

/** The topic tree, siblings in order; empty when the workspace has no Journal or no topics. */
export function topicTree(db: Db): Topic[] {
  const journalId = findJournal(db);
  const row = journalId ? getRow(db, journalId) : undefined;
  return topicTreeOf(row?.props);
}

export interface TopicList {
  topics: Topic[];
  /** Live blocks and pages carrying each topic directly (sub-topics not added). */
  uses: Record<string, number>;
}

/**
 * The tree with how many live blocks and pages carry each topic. A block counts when neither it
 * nor anything above it is in the trash.
 */
export function listTopics(db: Db): TopicList {
  const rows = db.all<{ topic_id: string; uses: number }>(sql`
    WITH RECURSIVE chain(block_id, id) AS (
      SELECT DISTINCT block_id, block_id FROM block_topics
      UNION ALL
      SELECT chain.block_id, b.parent_id FROM chain JOIN blocks b ON b.id = chain.id
      WHERE b.parent_id IS NOT NULL AND b.deleted_at IS NULL
    ),
    dead AS (
      SELECT DISTINCT chain.block_id FROM chain JOIN blocks b ON b.id = chain.id
      WHERE b.deleted_at IS NOT NULL
    )
    SELECT topic_id, COUNT(*) AS uses FROM block_topics
    WHERE block_id NOT IN (SELECT block_id FROM dead)
    GROUP BY topic_id`);
  const topics = topicTree(db);
  const known = new Set(topics.map((t) => t.id));
  const uses: Record<string, number> = {};
  for (const row of rows) if (known.has(row.topic_id)) uses[row.topic_id] = row.uses;
  return { topics, uses };
}

/** Applies `change` to the tree in one transaction and stores the result on the Journal. */
function changeTree<T>(
  db: WorkspaceDb,
  change: (topics: Topic[]) => { topics: Topic[]; result: T },
): T {
  return immediate(db, (tx) => {
    const journalId = findJournal(tx);
    const row = journalId ? getRow(tx, journalId) : undefined;
    if (!journalId || !row) throw new StoreError('not-found', 'This workspace has no Journal.');
    let next: { topics: Topic[]; result: T };
    try {
      next = change(topicTreeOf(row.props));
    } catch (error) {
      if (error instanceof TopicTreeError) throw invalid(error.message);
      throw error;
    }
    const { topics: _old, ...rest } = row.props as { topics?: unknown };
    const props = next.topics.length > 0 ? { ...rest, topics: next.topics } : rest;
    // The Journal is not content: editing its tree moves no "edited" time and keeps no history.
    tx.update(blocks).set({ props }).where(eq(blocks.id, journalId)).run();
    return next.result;
  });
}

export interface CreateTopicInput {
  id?: string | undefined;
  name: string;
  color?: TopicColor | undefined;
  parentId?: string | undefined;
}

/** Adds a topic at the end of its level (a sub-topic takes its parent's colour by default). */
export function createTopic(db: WorkspaceDb, input: CreateTopicInput): Topic {
  const id = input.id ?? randomUUID();
  return changeTree(db, (topics) => {
    const next = addTopic(topics, {
      id,
      name: input.name,
      ...(input.color ? { color: input.color } : {}),
      parentId: input.parentId,
    });
    return { topics: next, result: next.find((t) => t.id === id)! };
  });
}

/** Renames or recolours a topic. */
export function updateTopic(
  db: WorkspaceDb,
  input: { id: string; name?: string | undefined; color?: TopicColor | undefined },
): Topic {
  return changeTree(db, (topics) => {
    const next = updateInTree(topics, input.id, input);
    return { topics: next, result: next.find((t) => t.id === input.id)! };
  });
}

/** Moves a topic with its sub-topics: under another or to the top level, before a sibling or last. */
export function moveTopic(
  db: WorkspaceDb,
  input: { id: string; parentId?: string | undefined; before?: string | undefined },
): Topic[] {
  return changeTree(db, (topics) => {
    const next = moveInTree(topics, input.id, input);
    return { topics: next, result: next };
  });
}

/**
 * Deletes a topic; its sub-topics move up a level or go with it. Blocks keep the IDs they carry
 * (readers ignore unknown ones, and an edit drops them): their text and everything else stays.
 */
export function deleteTopic(
  db: WorkspaceDb,
  input: { id: string; children: 'lift' | 'delete' },
): { topics: Topic[]; removed: string[] } {
  return changeTree(db, (topics) => {
    const next = deleteFromTree(topics, input.id, input.children);
    return { topics: next.topics, result: next };
  });
}

/**
 * Topic IDs for a page operation: each must be defined by the tree (refused otherwise), each once.
 * Returns them in the order given.
 */
export function checkTopicIds(db: Db, ids: readonly string[]): string[] {
  const known = knownTopics(topicTree(db), ids);
  if (known.length !== new Set(ids).size) {
    throw invalid('A topic given is not defined in the Journal.');
  }
  return known;
}

/**
 * Drops topic IDs the tree does not define from props an editor saves: a block pasted from another
 * workspace, or one tagged with a topic deleted since. Refusing them would make every save of the
 * page fail. `tree` is read once per batch by the caller.
 */
export function withKnownTopics<P>(props: P, tree: () => readonly Topic[]): P {
  const ids = topicsOf(props);
  if (ids.length === 0) return props;
  const known = knownTopics(tree(), ids);
  if (known.length === ids.length) return props;
  const { topics: _dropped, ...rest } = props as Record<string, unknown>;
  return (known.length > 0 ? { ...rest, topics: known } : rest) as P;
}

/**
 * Rewrites `block_topics` from every block's props (the triggers keep it in step; this repairs it
 * after a fault). Returns how many rows it wrote.
 */
export function rebuildBlockTopics(db: WorkspaceDb, registry: Registry = blockTypes): number {
  return immediate(db, (tx) => {
    tx.delete(blockTopics).run();
    const rows = expectedBlockTopics(tx, registry);
    for (let i = 0; i < rows.length; i += CHUNK) {
      tx.insert(blockTopics)
        .values(rows.slice(i, i + CHUNK))
        .run();
    }
    return rows.length;
  });
}

/** The rows `block_topics` should hold, from the props (types with `topics: false` have none). */
export function expectedBlockTopics(
  db: Db,
  registry: Registry = blockTypes,
): { blockId: string; topicId: string }[] {
  const rows = db.all<{ id: string; type: string; props: string }>(sql`
    SELECT id, type, props FROM blocks WHERE json_type(props, '$.topics') = 'array'`);
  const out: { blockId: string; topicId: string }[] = [];
  for (const row of rows) {
    if (registry.get(row.type)?.topics === false) continue;
    for (const topicId of new Set(topicsOf(JSON.parse(row.props)))) {
      out.push({ blockId: row.id, topicId });
    }
  }
  return out;
}
