// The English study area in the store (PLAN.md P15.4, ARCHITECTURE.md §14.6): set up on request
// in one transaction (the study block, its Topics database and the vocabulary); the rules a term
// obeys whatever writes it; `term_sources`, kept by triggers (migration 0009) and rebuildable.
import { randomUUID } from 'node:crypto';
import {
  blockTypes,
  createDatabaseProps,
  keyBetween,
  keysBetween,
  TERM_CONTEXTS_MAX,
  TERM_MEANING_MAX,
  TERM_PHRASE_MAX,
  TERM_SENTENCE_MAX,
  termKey,
  type BlockRow,
  type TermContext,
  type TermProps,
  type TermStatus,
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
  getRow,
  immediate,
  invalid,
  isReachable,
  liveChildren,
  parseProps,
  requireLive,
  toBlockRow,
  type Db,
  type Row,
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
  /** How many live terms the vocabulary holds (the sidebar's Vocabulary row). */
  terms: number;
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
  const vocabularyId = findVocabulary(db);
  const terms = vocabularyId
    ? db.all<{ n: number }>(sql`
        SELECT COUNT(*) AS n FROM blocks
        WHERE parent_id = ${vocabularyId} AND type = 'term' AND deleted_at IS NULL`)[0]!.n
    : 0;
  return {
    id,
    title: props.title,
    ...(props.icon ? { icon: props.icon } : {}),
    children,
    terms,
  };
}

export interface CollectInput {
  /** The selected text, as it reads in the sentence. */
  phrase: string;
  /** The sentence around it (`sentenceAround`) and the phrase's offsets in it. */
  sentence: string;
  start: number;
  end: number;
  /** The block whose text holds the sentence, and the page it is on. */
  blockId: string;
  pageId: string;
}

/** A term as collecting and the meaning card see it. */
export interface CollectedTerm {
  id: string;
  phrase: string;
  meaning?: string;
  /** How many places (contexts) the term has now. */
  places: number;
  /** True when this call made the term. */
  created: boolean;
  /** True when this call added a place (false: the block was among its places already). */
  added: boolean;
}

function collectedTerm(id: string, props: TermProps, created: boolean, added: boolean) {
  return {
    id,
    phrase: props.phrase,
    ...(props.meaning ? { meaning: props.meaning } : {}),
    places: props.contexts.length,
    created,
    added,
  } satisfies CollectedTerm;
}

/**
 * Collects a phrase (§14.6) in one transaction: finds the live term with its key or makes one in
 * the vocabulary, and adds the place it was met (once per block). The page must be in the study
 * area and the block on that page. The page's own blocks are not changed.
 */
export function collectTerm(
  db: WorkspaceDb,
  input: CollectInput,
  options: OperationOptions = {},
): CollectedTerm {
  const now = options.now ?? Date.now();
  const registry = options.registry ?? blockTypes;
  const phrase = input.phrase.normalize('NFC');
  const key = termKey(phrase);
  if (!key) throw invalid('Select words to collect, not only punctuation.');
  if (phrase.trim() !== phrase) throw invalid('A phrase has no spaces around it.');
  if (phrase.length > TERM_PHRASE_MAX) {
    throw invalid(`Select at most ${TERM_PHRASE_MAX} characters to collect.`);
  }
  if (/[\r\n]/.test(phrase)) throw invalid('Select a phrase within one line.');
  const sentence = input.sentence.normalize('NFC');
  if (sentence.length > TERM_SENTENCE_MAX) throw invalid('The sentence is too long.');
  // NFC can change lengths: the offsets name the phrase in the sentence as sent.
  if (input.sentence.slice(input.start, input.end).normalize('NFC') !== phrase) {
    throw invalid('The phrase is not where the sentence says.');
  }
  const prefix = input.sentence.slice(0, input.start).normalize('NFC').length;
  const context: TermContext = {
    sentence,
    start: prefix,
    end: prefix + phrase.length,
    blockId: input.blockId,
    pageId: input.pageId,
    at: now,
  };
  return immediate(db, (tx) => {
    const page = requireLive(tx, input.pageId, 'page');
    if (!registry.get(page.type)?.isPage) throw invalid('Phrases are collected on pages.');
    if (!ancestors(tx, page.id).some((a) => a.type === 'study')) {
      throw invalid('Phrases are collected on pages in English study.');
    }
    const block = requireLive(tx, input.blockId);
    const nearestPage = ancestors(tx, block.id).find((a) => {
      const definition = registry.get(a.type);
      return definition?.isPage || definition?.placementOnly;
    });
    if (nearestPage?.id !== page.id || registry.get(block.type)?.isPage) {
      throw invalid('The block is not on this page.');
    }
    const vocabularyId = findVocabulary(tx);
    if (!vocabularyId) throw invalid('English study is not set up.');
    const history = recorderFor(tx, options, now);

    const existingId = findTermByKey(tx, key);
    if (existingId) {
      const row = getRow(tx, existingId)!;
      const props = row.props as TermProps;
      if (props.contexts.some((c) => c.blockId === context.blockId)) {
        return collectedTerm(row.id, props, false, false);
      }
      if (props.contexts.length >= TERM_CONTEXTS_MAX) {
        throw invalid(`A term keeps at most ${TERM_CONTEXTS_MAX} places.`);
      }
      const next = parseProps(registry.get('term')!, {
        ...props,
        contexts: [...props.contexts, context],
      }) as TermProps;
      // A place is not content: the term's "edited" stays (contentProps), and no history row.
      tx.update(blocks).set({ props: next }).where(eq(blocks.id, row.id)).run();
      return collectedTerm(row.id, next, false, true);
    }

    const definition = registry.get('term')!;
    const props = parseProps(definition, { phrase, key, contexts: [context] }) as TermProps;
    const last = liveChildren(tx, vocabularyId).at(-1);
    const created = {
      id: randomUUID(),
      type: 'term',
      parentId: vocabularyId,
      sortKey: keyBetween(last?.sortKey ?? null, null),
      content: null,
      props,
      ...derivedText(definition, props, null),
      createdAt: now,
      updatedAt: now,
    };
    checkStudyRow(tx, created);
    tx.insert(blocks).values(created).run();
    history.create(created.id, 'term', vocabularyId);
    return collectedTerm(created.id, props, true, true);
  });
}

function requireTerm(db: Db, id: string): Row {
  const row = getRow(db, id);
  if (!row || row.type !== 'term' || !isReachable(db, row)) {
    throw new StoreError('not-found', 'This term does not exist or was deleted.');
  }
  return row;
}

export interface TermUpdate {
  id: string;
  /** Empty clears it; spaces are collapsed. */
  meaning?: string;
  /** A new phrase: its key changes with it, and must not be another live term's. */
  phrase?: string;
  status?: TermStatus;
}

/**
 * Changes a term's meaning, phrase or status (§14.6). A meaning is one line, spaces collapsed;
 * empty clears it. Renaming changes the key, refused when another live term has it. The meaning
 * and the phrase are content (they move "edited" and record a change); the status is not.
 */
export function updateTerm(
  db: WorkspaceDb,
  input: TermUpdate,
  options: OperationOptions = {},
): CollectedTerm {
  const now = options.now ?? Date.now();
  const registry = options.registry ?? blockTypes;
  const meaning =
    input.meaning === undefined
      ? undefined
      : input.meaning.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (meaning !== undefined && meaning.length > TERM_MEANING_MAX) {
    throw invalid(`A meaning is at most ${TERM_MEANING_MAX} characters.`);
  }
  const phrase =
    input.phrase === undefined
      ? undefined
      : input.phrase.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (phrase !== undefined) {
    if (!termKey(phrase)) throw invalid('A phrase needs words, not only punctuation.');
    if (phrase.length > TERM_PHRASE_MAX) {
      throw invalid(`A phrase is at most ${TERM_PHRASE_MAX} characters.`);
    }
  }
  return immediate(db, (tx) => {
    const row = requireTerm(tx, input.id);
    const current = row.props as TermProps;
    const next: TermProps = { ...current };
    if (meaning !== undefined) {
      if (meaning) next.meaning = meaning;
      else delete next.meaning;
    }
    if (phrase !== undefined) {
      next.phrase = phrase;
      next.key = termKey(phrase);
    }
    if (input.status !== undefined) {
      if (input.status === 'new') delete next.status;
      else next.status = input.status;
    }
    const content =
      (current.meaning ?? '') !== (next.meaning ?? '') || current.phrase !== next.phrase;
    if (!content && (current.status ?? 'new') === (next.status ?? 'new')) {
      return collectedTerm(row.id, current, false, false);
    }
    if (next.key !== current.key) {
      const other = findTermByKey(tx, next.key);
      if (other && other !== row.id) throw invalid(`Another term is "${next.key}" already.`);
    }
    const definition = registry.get('term')!;
    const props = parseProps(definition, next) as TermProps;
    if (content) recorderFor(tx, options, now).change(row);
    tx.update(blocks)
      .set({
        props,
        ...derivedText(definition, props, null),
        ...(content ? { updatedAt: now } : {}),
      })
      .where(eq(blocks.id, row.id))
      .run();
    return collectedTerm(row.id, props, false, false);
  });
}

/** Whether a term has a note: a live child block. */
function hasNote(db: Db, id: string): boolean {
  return (
    db.all<{ id: string }>(sql`
    SELECT id FROM blocks WHERE parent_id = ${id} AND deleted_at IS NULL LIMIT 1`).length > 0
  );
}

/**
 * Takes a page's places off a term (§14.6, the chip's Remove from this page). A term left with no
 * place, no meaning and no note is deleted with them. Places are not content: no history row
 * unless the term is deleted.
 */
export function removeTermFromPage(
  db: WorkspaceDb,
  input: { id: string; pageId: string },
  options: OperationOptions = {},
): { deleted: boolean } {
  const now = options.now ?? Date.now();
  const registry = options.registry ?? blockTypes;
  return immediate(db, (tx) => {
    const row = requireTerm(tx, input.id);
    const current = row.props as TermProps;
    const contexts = current.contexts.filter((c) => c.pageId !== input.pageId);
    if (contexts.length === current.contexts.length) return { deleted: false };
    if (contexts.length === 0 && !current.meaning && !hasNote(tx, row.id)) {
      recorderFor(tx, options, now).delete(row);
      tx.update(blocks).set({ deletedAt: now }).where(eq(blocks.id, row.id)).run();
      return { deleted: true };
    }
    const props = parseProps(registry.get('term')!, { ...current, contexts }) as TermProps;
    tx.update(blocks).set({ props }).where(eq(blocks.id, row.id)).run();
    return { deleted: false };
  });
}

/** Deletes a term with its note (§14.6, Delete term). `restoreTerm` undoes it. */
export function deleteTerm(
  db: WorkspaceDb,
  input: { id: string },
  options: OperationOptions = {},
): void {
  const now = options.now ?? Date.now();
  immediate(db, (tx) => {
    const row = requireTerm(tx, input.id);
    recorderFor(tx, options, now).delete(row);
    tx.update(blocks).set({ deletedAt: now }).where(eq(blocks.id, row.id)).run();
  });
}

/**
 * Brings a deleted term back with its note (the Undo of Delete term). Refused when another live
 * term has its key now.
 */
export function restoreTerm(
  db: WorkspaceDb,
  input: { id: string },
  options: OperationOptions = {},
): void {
  const now = options.now ?? Date.now();
  immediate(db, (tx) => {
    const row = getRow(tx, input.id);
    if (!row || row.type !== 'term') {
      throw new StoreError('not-found', 'This term was deleted for good.');
    }
    if (row.deletedAt === null) return;
    if (ancestors(tx, row.id).some((a) => a.deletedAt !== null)) {
      throw invalid('English study is not set up.');
    }
    checkStudyRow(tx, { id: row.id, type: row.type, parentId: row.parentId!, props: row.props });
    recorderFor(tx, options, now).change(row);
    tx.update(blocks).set({ deletedAt: null }).where(eq(blocks.id, row.id)).run();
  });
}

/** A term as a page's chip row and its hover card show it (§14.6). */
export interface PageTerm {
  id: string;
  phrase: string;
  meaning?: string;
  status: TermStatus;
  /** The first place on this page: its sentence and the phrase's offsets in it. */
  sentence: string;
  start: number;
  end: number;
  /** Places on this page, and in all. */
  placesHere: number;
  places: number;
  /** Titles of the other live pages it was met on, in the order met. */
  otherPages: string[];
}

interface TitleRow {
  id: string;
  text: string;
  props: string;
  deleted: number;
}

function liveTitles(db: Db, ids: readonly string[]): Map<string, { title: string; icon?: string }> {
  const out = new Map<string, { title: string; icon?: string }>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const rows = db.all<TitleRow>(sql`
      SELECT id, text, props, deleted_at IS NOT NULL AS deleted FROM blocks
      WHERE id IN (${sql.join(
        chunk.map((id) => sql`${id}`),
        sql`, `,
      )})`);
    for (const row of rows) {
      if (row.deleted) continue;
      const icon = (JSON.parse(row.props) as { icon?: unknown }).icon;
      out.set(row.id, { title: row.text, ...(typeof icon === 'string' ? { icon } : {}) });
    }
  }
  return out;
}

/**
 * The live terms met on this page, in the order they were collected here (§14.6, the chip row).
 * One indexed read of `term_sources`; a sub-page's terms are its own.
 */
export function termsForPage(db: Db, pageId: string): PageTerm[] {
  const rows = db.all<{ id: string; props: string }>(sql`
    SELECT b.id, b.props FROM blocks b
    WHERE b.type = 'term' AND b.deleted_at IS NULL
      AND b.id IN (SELECT term_id FROM term_sources WHERE page_id = ${pageId})`);
  const terms = rows.map((row) => ({ id: row.id, props: JSON.parse(row.props) as TermProps }));
  const others = new Set<string>();
  for (const { props } of terms) {
    for (const c of props.contexts) if (c.pageId !== pageId) others.add(c.pageId);
  }
  const titles = liveTitles(db, [...others]);
  const out: (PageTerm & { at: number })[] = [];
  for (const { id, props } of terms) {
    const here = props.contexts.filter((c) => c.pageId === pageId);
    const first = here[0];
    if (!first) continue;
    const otherPages: string[] = [];
    for (const c of props.contexts) {
      const page = titles.get(c.pageId);
      if (c.pageId === pageId || !page) continue;
      const title = page.title || 'Untitled';
      if (!otherPages.includes(title)) otherPages.push(title);
    }
    out.push({
      id,
      phrase: props.phrase,
      ...(props.meaning ? { meaning: props.meaning } : {}),
      status: props.status ?? 'new',
      sentence: first.sentence,
      start: first.start,
      end: first.end,
      placesHere: here.length,
      places: props.contexts.length,
      otherPages,
      at: first.at,
    });
  }
  return out
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
    .map(({ at: _at, ...term }) => term);
}

/** One place of a term as the term view shows it. */
export interface TermPlace extends TermContext {
  /** The page it was met on, while that page is live. */
  page?: { title: string; icon?: string };
  /** False when the block was deleted (its sentence is kept). */
  blockLive: boolean;
}

/** A term as its view shows it (§14.6). */
export interface TermDetails {
  id: string;
  phrase: string;
  meaning?: string;
  status: TermStatus;
  createdAt: number;
  /** The Topics record above the first place's page. */
  topic?: { id: string; title: string; icon?: string };
  places: TermPlace[];
}

/** The Topics record (a record of a database on the study page) at or above a page. */
function topicOf(db: Db, pageId: string): TermDetails['topic'] {
  const page = getRow(db, pageId);
  if (!page) return undefined;
  const chain = [page, ...ancestors(db, pageId)];
  for (let i = 0; i + 2 < chain.length; i += 1) {
    if (chain[i + 1]!.type === 'database' && chain[i + 2]!.type === 'study') {
      const record = chain[i]!;
      const props = record.props as { title?: string; icon?: string };
      return {
        id: record.id,
        title: props.title ?? '',
        ...(props.icon ? { icon: props.icon } : {}),
      };
    }
  }
  return undefined;
}

/** A live term with its places, each with its page and whether its block is still there. */
export function loadTerm(db: Db, id: string): TermDetails {
  const row = requireTerm(db, id);
  const props = row.props as TermProps;
  const created = db.all<{ createdAt: number }>(sql`
    SELECT created_at AS createdAt FROM blocks WHERE id = ${id}`)[0]!.createdAt;
  const pageIds = [...new Set(props.contexts.map((c) => c.pageId))];
  const livePages = new Map<string, { title: string; icon?: string }>();
  const titles = liveTitles(db, pageIds);
  for (const pageId of pageIds) {
    const page = titles.get(pageId);
    if (page && ancestors(db, pageId).every((a) => a.deletedAt === null)) {
      livePages.set(pageId, page);
    }
  }
  const places = props.contexts.map((context): TermPlace => {
    const page = livePages.get(context.pageId);
    const block = getRow(db, context.blockId);
    const blockLive =
      page !== undefined &&
      block !== undefined &&
      block.deletedAt === null &&
      ancestors(db, block.id).every((a) => a.deletedAt === null);
    return { ...context, ...(page ? { page } : {}), blockLive };
  });
  const first = props.contexts[0];
  const topic = first ? topicOf(db, first.pageId) : undefined;
  return {
    id,
    phrase: props.phrase,
    ...(props.meaning ? { meaning: props.meaning } : {}),
    status: props.status ?? 'new',
    createdAt: created,
    ...(topic ? { topic } : {}),
    places,
  };
}

/** A term as the vocabulary view lists it (§14.6). */
export interface VocabularyTerm {
  id: string;
  phrase: string;
  meaning?: string;
  status: TermStatus;
  /** The Topics record above the first place's page. */
  topic?: { id: string; title: string; icon?: string };
  /** How many places (contexts) it has. */
  places: number;
  /** When it was collected, ms since the epoch. */
  createdAt: number;
}

/**
 * Every live term in the vocabulary, newest first (§14.6, the vocabulary view); searching,
 * filtering and sorting are the renderer's. Empty while English study is not set up.
 */
export function listTerms(db: Db): VocabularyTerm[] {
  const vocabularyId = findVocabulary(db);
  if (!vocabularyId) return [];
  const rows = db.all<{ id: string; props: string; createdAt: number }>(sql`
    SELECT id, props, created_at AS createdAt FROM blocks
    WHERE parent_id = ${vocabularyId} AND type = 'term' AND deleted_at IS NULL
    ORDER BY created_at DESC, sort_key DESC`);
  // Terms met on the same page share its topic: look each page up once.
  const topics = new Map<string, TermDetails['topic']>();
  return rows.map((row) => {
    const props = JSON.parse(row.props) as TermProps;
    const first = props.contexts[0];
    let topic: TermDetails['topic'];
    if (first) {
      if (!topics.has(first.pageId)) topics.set(first.pageId, topicOf(db, first.pageId));
      topic = topics.get(first.pageId);
    }
    return {
      id: row.id,
      phrase: props.phrase,
      ...(props.meaning ? { meaning: props.meaning } : {}),
      status: props.status ?? 'new',
      ...(topic ? { topic } : {}),
      places: props.contexts.length,
      createdAt: row.createdAt,
    };
  });
}
