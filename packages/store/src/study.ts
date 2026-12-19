// The English study area in the store (PLAN.md P15.4, ARCHITECTURE.md §14.6): set up on request
// in one transaction (the study block, its Topics database and the vocabulary); the rules a term
// obeys whatever writes it; `term_sources`, kept by triggers (migration 0009) and rebuildable.
import { randomUUID } from 'node:crypto';
import {
  blockTypes,
  createDatabaseProps,
  keyBetween,
  keysBetween,
  type BlockRow,
  type TermProps,
} from '@mynote/model';
import { eq, sql } from 'drizzle-orm';
import { derivedText } from './blocks';
import { StoreError } from './errors';
import { recorderFor } from './history';
import { listChildPages, type SidebarPage } from './pages';
import { blocks, meta, termSources } from './schema';
import {
  ancestors,
  CHUNK,
  immediate,
  invalid,
  liveChildren,
  parseProps,
  toBlockRow,
  type Db,
  type OperationOptions,
} from './tree';
import type { WorkspaceDb } from './workspace';

export const STUDY_TITLE = 'English';
export const TOPICS_TITLE = 'Topics';

/** The live study block's ID, or undefined while English study is not set up. */
export function findStudy(db: Db): string | undefined {
  return db.all<{ id: string }>(sql`
    SELECT id FROM blocks WHERE type = 'study' AND deleted_at IS NULL LIMIT 1`)[0]?.id;
}

/** The live vocabulary's ID, or undefined while English study is not set up. */
export function findVocabulary(db: Db): string | undefined {
  return db.all<{ id: string }>(sql`
    SELECT id FROM blocks WHERE type = 'vocabulary' AND deleted_at IS NULL LIMIT 1`)[0]?.id;
}

/** Whether the study block is among the block's ancestors (§14.6: "in the study area"). */
export function isInStudy(db: Db, id: string): boolean {
  return ancestors(db, id).some((a) => a.type === 'study');
}

export interface StudyBlocks {
  study: BlockRow;
  topicsId: string;
  vocabularyId: string;
}

/**
 * Sets up English study (§14.6) in one transaction: the study block after the root's other
 * children, an empty paragraph and a Topics database (Name and Status) in it, and the vocabulary.
 * Refused when the workspace has a study already.
 */
export function setUpStudy(db: WorkspaceDb, options: OperationOptions = {}): StudyBlocks {
  const now = options.now ?? Date.now();
  const registry = options.registry ?? blockTypes;
  return immediate(db, (tx) => {
    if (findStudy(tx)) throw invalid('English study is set up already.');
    const rootId = tx.select().from(meta).where(eq(meta.key, 'root_block_id')).get()?.value;
    if (!rootId) throw new StoreError('not-a-workspace', 'The database has no workspace root.');

    const row = (
      type: string,
      parentId: string,
      sortKey: string,
      props: unknown,
      content: unknown = null,
    ) => {
      const definition = registry.get(type)!;
      const parsed = parseProps(definition, props);
      return {
        id: randomUUID(),
        type,
        parentId,
        sortKey,
        content,
        props: parsed,
        ...derivedText(definition, parsed, content),
        createdAt: now,
        updatedAt: now,
      };
    };
    const last = liveChildren(tx, rootId).at(-1);
    const study = row('study', rootId, keyBetween(last?.sortKey ?? null, null), {
      title: STUDY_TITLE,
    });
    const keys = keysBetween(null, null, 3);
    const paragraph = row('paragraph', study.id, keys[0]!, {}, []);
    const topics = row('database', study.id, keys[1]!, createDatabaseProps('table', TOPICS_TITLE));
    const vocabulary = row('vocabulary', study.id, keys[2]!, {});
    tx.insert(blocks).values([study, paragraph, topics, vocabulary]).run();
    const history = recorderFor(tx, options, now);
    for (const created of [study, paragraph, topics, vocabulary]) {
      history.create(created.id, created.type, created.parentId);
    }
    return {
      study: toBlockRow({ ...study, deletedAt: null }),
      topicsId: topics.id,
      vocabularyId: vocabulary.id,
    };
  });
}

/** The live term with this key, if any. Uses the `blocks_term_keys` index. */
export function findTermByKey(db: Db, key: string): string | undefined {
  return db.all<{ id: string }>(sql`
    SELECT id FROM blocks
    WHERE type = 'term' AND deleted_at IS NULL AND json_extract(props, '$.key') = ${key}
    LIMIT 1`)[0]?.id;
}

/**
 * The rules a study block obeys beyond its props and parent type, for any write that makes one
 * live: one study, one vocabulary, and a term's key unique among the live terms (§14.6).
 */
export function checkStudyRow(
  db: Db,
  row: { id: string; type: string; parentId: string; props: unknown },
): void {
  if (row.type === 'study') {
    const other = findStudy(db);
    if (other && other !== row.id) throw invalid('English study is set up already.');
  } else if (row.type === 'vocabulary') {
    const other = findVocabulary(db);
    if (other && other !== row.id) throw invalid('The study has a vocabulary already.');
  } else if (row.type === 'term') {
    const { key } = row.props as TermProps;
    const other = findTermByKey(db, key);
    if (other && other !== row.id) throw invalid(`The term "${key}" exists already.`);
  }
}

/** The rows `term_sources` should hold, from every term's contexts (deleted terms included). */
export function expectedTermSources(db: Db): { termId: string; pageId: string; blockId: string }[] {
  const rows = db.all<{ id: string; props: string }>(sql`
    SELECT id, props FROM blocks WHERE type = 'term'`);
  const out: { termId: string; pageId: string; blockId: string }[] = [];
  for (const row of rows) {
    const contexts = (JSON.parse(row.props) as { contexts?: unknown }).contexts;
    if (!Array.isArray(contexts)) continue;
    const seen = new Set<string>();
    for (const context of contexts as { pageId?: unknown; blockId?: unknown }[]) {
      if (typeof context?.pageId !== 'string' || typeof context.blockId !== 'string') continue;
      if (seen.has(context.blockId)) continue;
      seen.add(context.blockId);
      out.push({ termId: row.id, pageId: context.pageId, blockId: context.blockId });
    }
  }
  return out;
}

/**
 * Rewrites `term_sources` from every term's contexts (the triggers keep it in step; this repairs
 * it after a fault). Returns how many rows it wrote.
 */
export function rebuildTermSources(db: WorkspaceDb): number {
  return immediate(db, (tx) => {
    tx.delete(termSources).run();
    const rows = expectedTermSources(tx);
    // Three columns a row: stay well under SQLite's bound-parameter limit.
    for (let i = 0; i < rows.length; i += CHUNK / 3) {
      tx.insert(termSources)
        .values(rows.slice(i, i + CHUNK / 3))
        .run();
    }
    return rows.length;
  });
}

/** Whether the row is the study, its vocabulary or a term: never written by an editor batch. */
export function isStudyType(type: string): boolean {
  return type === 'study' || type === 'vocabulary' || type === 'term';
}

export interface StudyOverview {
  id: string;
  title: string;
  icon?: string;
  /**
   * What the sidebar lists under English (§14.6), in the study page's order: its pages, and in
   * place of each database on it (Topics), that database's records.
   */
  children: SidebarPage[];
}

/** The study block and its sidebar entries, or null while English study is not set up. */
export function studyOverview(db: Db): StudyOverview | null {
  const id = findStudy(db);
  if (!id) return null;
  const study = db.select().from(blocks).where(eq(blocks.id, id)).get()!;
  const props = study.props as { title: string; icon?: string };
  const pages = new Map(listChildPages(db, id).map((page) => [page.id, page]));
  const children: SidebarPage[] = [];
  for (const child of liveChildren(db, id)) {
    if (child.type === 'database') children.push(...listChildPages(db, child.id));
    const page = pages.get(child.id);
    if (page) children.push(page);
  }
  return { id, title: props.title, ...(props.icon ? { icon: props.icon } : {}), children };
}
