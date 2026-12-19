// English study in the store (PLAN.md P15.4, ARCHITECTURE.md §14.6): set up on request in one
// transaction, a study block shown like a page but never moved, duplicated or trashed, a hidden
// vocabulary, terms written only by their own operations, nothing page-like under a term, unique
// keys, `term_sources` kept by triggers, and a term's meaning found by search.
import { randomUUID } from 'node:crypto';
import { blockTypes } from '@mynote/model';
import {
  addRecord,
  checkWorkspace,
  collectTerm,
  createDatabase,
  createPage,
  duplicatePage,
  findStudy,
  findTermByKey,
  findVocabulary,
  loadTree,
  moveBlock,
  rebuildTermSources,
  refreshSearchText,
  resolveTargets,
  searchBlocks,
  setUpStudy,
  studyOverview,
  trashBlock,
  turnIntoPage,
  updatePage,
  updateTermMeaning,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import {
  countRows,
  getRow,
  insertTerm,
  nextKey,
  openTestWorkspace,
  paragraph,
} from '../../helpers/workspace';

function children(ws: Workspace, parentId: string) {
  return ws.sqlite
    .prepare<[string], { id: string; type: string; props: string }>(
      `SELECT id, type, props FROM blocks
       WHERE parent_id = ? AND deleted_at IS NULL ORDER BY sort_key, id`,
    )
    .all(parentId);
}

const context = (pageId: string, blockId: string, sentence = 'Out of sight, out of mind.') => ({
  sentence,
  start: 0,
  end: 25,
  blockId,
  pageId,
  at: 1,
});

const sources = (ws: Workspace) =>
  ws.sqlite
    .prepare(`SELECT term_id, page_id, block_id FROM term_sources ORDER BY term_id, block_id`)
    .all();

describe('setting up English study', () => {
  it('writes the study, a Topics database and the vocabulary in one transaction', () => {
    const { ws } = openTestWorkspace();
    expect(findStudy(ws.db)).toBeUndefined();
    expect(studyOverview(ws.db)).toBeNull();
    const before = countRows(ws);
    const { study, topicsId, vocabularyId } = setUpStudy(ws.db);
    expect(countRows(ws) - before).toBe(4);
    expect(study).toMatchObject({
      type: 'study',
      parentId: ws.rootId,
      props: { title: 'English' },
    });
    expect(findStudy(ws.db)).toBe(study.id);
    expect(children(ws, study.id).map((r) => r.type)).toEqual([
      'paragraph',
      'database',
      'vocabulary',
    ]);
    const topics = JSON.parse(getRow(ws, topicsId)!.props) as {
      title: string;
      properties: { type: string }[];
    };
    expect(topics.title).toBe('Topics');
    expect(topics.properties.map((p) => p.type)).toEqual(['title', 'status']);
    expect(findVocabulary(ws.db)).toBe(vocabularyId);
    expect(() => setUpStudy(ws.db)).toThrow(/set up already/);
  });

  it('lists the study page with its pages and Topics records for the sidebar', () => {
    const { ws } = openTestWorkspace();
    const { study, topicsId } = setUpStudy(ws.db);
    const sports = addRecord(ws.db, { databaseId: topicsId, title: 'Sports and exercise' });
    const notes = createPage(ws.db, { parentId: study.id, title: 'Notes' });
    createPage(ws.db, { parentId: sports.record.id, title: 'Cluster 1' });
    const overview = studyOverview(ws.db)!;
    expect(overview).toMatchObject({ id: study.id, title: 'English' });
    expect(overview.children).toEqual([
      { id: sports.record.id, title: 'Sports and exercise', hasChildren: true },
      { id: notes.page.id, title: 'Notes', hasChildren: false },
    ]);
  });
});

describe('the study block', () => {
  it('opens like a page, without the vocabulary', () => {
    const { ws } = openTestWorkspace();
    const { study, vocabularyId } = setUpStudy(ws.db);
    insertTerm(ws, 'out of sight, out of mind');
    const tree = loadTree(ws.db, study.id);
    expect(tree.rows.map((r) => r.type).sort()).toEqual(['database', 'paragraph']);
    expect(tree.rows.some((r) => r.id === vocabularyId)).toBe(false);
  });

  it('is renamed like a page, but never moved, duplicated, trashed or turned into anything', () => {
    const { ws, pageId } = openTestWorkspace();
    const { study, vocabularyId } = setUpStudy(ws.db);
    updatePage(ws.db, { id: study.id, title: 'Tiếng Anh', icon: '📘' });
    expect(studyOverview(ws.db)).toMatchObject({ title: 'Tiếng Anh', icon: '📘' });
    for (const id of [study.id, vocabularyId]) {
      expect(() => trashBlock(ws.db, { id })).toThrow(/cannot be deleted/);
      expect(() => duplicatePage(ws.db, { id })).toThrow();
      expect(() => turnIntoPage(ws.db, { id, rootId: ws.rootId })).toThrow();
    }
    expect(() => moveBlock(ws.db, { id: study.id, parentId: ws.rootId })).toThrow(
      /cannot be moved/,
    );
    expect(() => moveBlock(ws.db, { id: study.id, parentId: pageId })).toThrow();
    expect(() => moveBlock(ws.db, { id: vocabularyId, parentId: study.id })).toThrow(
      /cannot be moved/,
    );
  });

  it('is edited by an editor rooted at it, which never writes the vocabulary or a term', () => {
    const t = openTestWorkspace();
    const { study, vocabularyId } = setUpStudy(t.ws.db);
    const note = randomUUID();
    t.apply([paragraph(note, study.id, 'Aptis speaking, one topic at a time.')], {
      rootId: study.id,
    });
    expect(getRow(t.ws, note)?.parent_id).toBe(study.id);
    const termId = insertTerm(t.ws, 'sleep in');
    expect(() => t.apply([{ op: 'delete', id: vocabularyId }], { rootId: study.id })).toThrow(
      /own operations/,
    );
    expect(() => t.apply([{ op: 'delete', id: termId }], { rootId: study.id })).toThrow(
      /own operations/,
    );
    const term = {
      op: 'upsert' as const,
      id: randomUUID(),
      type: 'term',
      parentId: vocabularyId,
      sortKey: nextKey(),
      content: null,
      props: { phrase: 'wake up', key: 'wake up', contexts: [] },
    };
    expect(() => t.apply([term], { rootId: study.id })).toThrow(/own operations/);
    expect(() =>
      t.apply([{ op: 'place', id: termId, parentId: vocabularyId, sortKey: nextKey() }], {
        rootId: study.id,
      }),
    ).toThrow(/own operations/);
  });

  it('answers inStudy for the blocks and pages under it only', () => {
    const { ws, pageId } = openTestWorkspace();
    const { study, topicsId } = setUpStudy(ws.db);
    const topic = addRecord(ws.db, { databaseId: topicsId, title: 'Daily life' });
    const cluster = createPage(ws.db, { parentId: topic.record.id, title: 'Habits and sleep' });
    const [studyTarget, clusterTarget, other] = resolveTargets(ws.db, [
      study.id,
      cluster.page.id,
      pageId,
    ]);
    expect(studyTarget).toMatchObject({ type: 'study', title: 'English', pageId: study.id });
    expect(studyTarget!.inStudy).toBeUndefined();
    expect(clusterTarget!.inStudy).toBe(true);
    expect(other!.inStudy).toBeUndefined();
  });
});

describe('terms', () => {
  it('sit only in the vocabulary, which holds nothing else', () => {
    const { ws, pageId } = openTestWorkspace();
    const { study, vocabularyId } = setUpStudy(ws.db);
    expect(() => createPage(ws.db, { parentId: vocabularyId })).toThrow();
    expect(() => createDatabase(ws.db, { parentId: vocabularyId, layout: 'table' })).toThrow();
    const termId = insertTerm(ws, 'out of sight, out of mind');
    expect(() => moveBlock(ws.db, { id: termId, parentId: pageId })).toThrow();
    expect(() => moveBlock(ws.db, { id: termId, parentId: study.id })).toThrow();
  });

  it('hold ordinary blocks in their note, never a page or a database at any depth', () => {
    const t = openTestWorkspace();
    setUpStudy(t.ws.db);
    const termId = insertTerm(t.ws, 'out of sight, out of mind');
    const list = randomUUID();
    const column = randomUUID();
    t.apply(
      [
        paragraph(randomUUID(), termId, 'what you do not see, you forget'),
        {
          op: 'upsert',
          id: list,
          type: 'columnList',
          parentId: termId,
          sortKey: nextKey(),
          content: null,
          props: {},
        },
        {
          op: 'upsert',
          id: column,
          type: 'column',
          parentId: list,
          sortKey: nextKey(),
          content: null,
          props: {},
        },
        paragraph(randomUUID(), column, 'xa mặt cách lòng'),
      ],
      { rootId: termId },
    );
    expect(() => createPage(t.ws.db, { parentId: termId })).toThrow();
    expect(() => createPage(t.ws.db, { parentId: column })).toThrow(/in a term/);
    expect(() => createDatabase(t.ws.db, { parentId: column, layout: 'table' })).toThrow(
      /in a term/,
    );
    expect(() => moveBlock(t.ws.db, { id: t.pageId, parentId: column })).toThrow(/in a term/);
  });

  it('keep their key unique among the live ones', () => {
    const { ws } = openTestWorkspace();
    setUpStudy(ws.db);
    const first = insertTerm(ws, 'Out of sight, out of mind.');
    expect(findTermByKey(ws.db, 'out of sight, out of mind')).toBe(first);
    // The store's index is the last guard behind the term operations' own check.
    expect(() => insertTerm(ws, 'out of sight,   out of mind')).toThrow(/UNIQUE/);
    ws.sqlite.prepare('UPDATE blocks SET deleted_at = 1 WHERE id = ?').run(first);
    expect(findTermByKey(ws.db, 'out of sight, out of mind')).toBeUndefined();
    insertTerm(ws, 'out of sight, out of mind');
  });

  it('refuse a key that does not match the phrase, and contexts outside their sentence', () => {
    const term = blockTypes.get('term')!;
    const ok = { phrase: 'Sleep in', key: 'sleep in', contexts: [] };
    expect(term.props.safeParse(ok).success).toBe(true);
    expect(term.props.safeParse({ ...ok, key: 'Sleep in' }).success).toBe(false);
    const sentence = 'I like to sleep in on Sundays.';
    const where = { sentence, start: 10, end: 18, blockId: 'b', pageId: 'p', at: 1 };
    expect(term.props.safeParse({ ...ok, contexts: [where] }).success).toBe(true);
    expect(term.props.safeParse({ ...ok, contexts: [{ ...where, end: 40 }] }).success).toBe(false);
    expect(term.props.safeParse({ ...ok, contexts: [where, where] }).success).toBe(false);
    expect(term.props.safeParse({ ...ok, meaning: 'ngủ nướng\nngủ dậy muộn' }).success).toBe(false);
  });
});

describe('term_sources', () => {
  it('follows every write of a term’s contexts', () => {
    const { ws, pageId } = openTestWorkspace();
    setUpStudy(ws.db);
    const termId = insertTerm(ws, 'out of sight, out of mind', {
      contexts: [context(pageId, 'block-1')],
    });
    expect(sources(ws)).toEqual([{ term_id: termId, page_id: pageId, block_id: 'block-1' }]);
    const props = JSON.parse(getRow(ws, termId)!.props) as { contexts: unknown[] };
    props.contexts.push(context('page-2', 'block-2'));
    ws.sqlite
      .prepare('UPDATE blocks SET props = ? WHERE id = ?')
      .run(JSON.stringify(props), termId);
    expect(sources(ws)).toEqual([
      { term_id: termId, page_id: pageId, block_id: 'block-1' },
      { term_id: termId, page_id: 'page-2', block_id: 'block-2' },
    ]);
    // A page's chips are one indexed read.
    const plan = ws.sqlite
      .prepare(`EXPLAIN QUERY PLAN SELECT term_id FROM term_sources WHERE page_id = ?`)
      .all('page-2') as { detail: string }[];
    expect(plan.map((p) => p.detail).join(' ')).toMatch(/term_sources_page/);
    ws.sqlite.prepare('DELETE FROM blocks WHERE id = ?').run(termId);
    expect(sources(ws)).toEqual([]);
  });

  it('is rebuilt from the contexts, and the workspace check reports any drift', () => {
    const { ws, pageId } = openTestWorkspace();
    setUpStudy(ws.db);
    const termId = insertTerm(ws, 'sleep in', { contexts: [context(pageId, 'b1')] });
    ws.sqlite.prepare(`DELETE FROM term_sources`).run();
    ws.sqlite.prepare(`INSERT INTO term_sources VALUES (?, 'p', 'stray')`).run(termId);
    const kinds = checkWorkspace(ws.db, ws.sqlite).map((p) => p.kind);
    expect(kinds).toEqual(['term-sources', 'term-sources']);
    expect(rebuildTermSources(ws.db)).toBe(1);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
  });
});

describe('the workspace check', () => {
  it('reports a second study, a missing vocabulary and a page inside a term', () => {
    const { ws } = openTestWorkspace({ check: false });
    const { study, vocabularyId } = setUpStudy(ws.db);
    const termId = insertTerm(ws, 'sleep in');
    ws.sqlite.prepare('UPDATE blocks SET deleted_at = 1 WHERE id = ?').run(vocabularyId);
    const copy = { ...getRow(ws, study.id)!, id: randomUUID() };
    ws.sqlite
      .prepare(
        `INSERT INTO blocks (id, type, parent_id, sort_key, content, props, text, search_text,
          created_at, updated_at) VALUES (?, 'study', ?, 'a5', NULL, ?, '', '', 1, 1)`,
      )
      .run(copy.id, ws.rootId, JSON.stringify({ title: '' }));
    ws.sqlite
      .prepare(
        `INSERT INTO blocks (id, type, parent_id, sort_key, content, props, text, search_text,
          created_at, updated_at) VALUES (?, 'page', ?, 'a0', NULL, ?, '', '', 1, 1)`,
      )
      .run(randomUUID(), termId, JSON.stringify({ title: '' }));
    const messages = checkWorkspace(ws.db, ws.sqlite)
      .filter((p) => p.kind === 'study' || p.kind === 'containment')
      .map((p) => p.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'Expected one study, found 2.',
        'Expected one vocabulary in the study, found 0.',
        'A page sits in a term.',
      ]),
    );
  });
});

describe('search', () => {
  it('finds a term by its phrase or its meaning, and shows the phrase', () => {
    const { ws } = openTestWorkspace();
    setUpStudy(ws.db);
    const termId = insertTerm(ws, 'out of sight, out of mind', { meaning: 'xa mặt cách lòng' });
    const hit = searchBlocks(ws.sqlite, 'cach long').find((h) => h.id === termId);
    expect(hit).toMatchObject({ snippet: 'out of sight, out of mind', type: 'term' });
    expect(searchBlocks(ws.sqlite, 'sight').map((h) => h.id)).toContain(termId);
  });

  it('adds the meaning to terms written before it was searched (search text version 4)', () => {
    const { ws } = openTestWorkspace();
    setUpStudy(ws.db);
    const termId = insertTerm(ws, 'sleep in', { meaning: 'ngủ nướng' });
    ws.sqlite.prepare(`UPDATE blocks SET search_text = 'sleep in' WHERE id = ?`).run(termId);
    ws.sqlite.prepare(`UPDATE meta SET value = '3' WHERE key = 'search_text_version'`).run();
    expect(searchBlocks(ws.sqlite, 'ngu nuong')).toEqual([]);
    expect(refreshSearchText(ws.db, ws.sqlite)).toBe(1);
    expect(searchBlocks(ws.sqlite, 'ngu nuong').map((h) => h.id)).toEqual([termId]);
  });
});

describe('collecting', () => {
  /** A study with a cluster page holding one paragraph, and a page outside the study. */
  function studyPage() {
    const t = openTestWorkspace();
    const { topicsId } = setUpStudy(t.ws.db);
    const topic = addRecord(t.ws.db, { databaseId: topicsId, title: 'Sports' });
    const cluster = createPage(t.ws.db, { parentId: topic.record.id, title: 'My habits' });
    const blockId = randomUUID();
    const other = randomUUID();
    t.apply([paragraph(blockId, cluster.page.id, 'I work out three times a week.')], {
      rootId: cluster.page.id,
    });
    t.apply([paragraph(other, cluster.page.id, 'Do you work out?')], { rootId: cluster.page.id });
    return { ...t, clusterId: cluster.page.id, blockId, other };
  }

  const input = (pageId: string, blockId: string, phrase = 'work out') => ({
    phrase,
    sentence: 'I work out three times a week.',
    start: 2,
    end: 2 + phrase.length,
    blockId,
    pageId,
  });

  it('makes a term with the place it was met, in one row of the vocabulary', () => {
    const { ws, clusterId, blockId } = studyPage();
    const term = collectTerm(ws.db, input(clusterId, blockId), { now: 1_000 });
    expect(term).toMatchObject({ phrase: 'work out', places: 1, created: true, added: true });
    expect(term.meaning).toBeUndefined();
    const row = getRow(ws, term.id)!;
    expect(row.parent_id).toBe(findVocabulary(ws.db));
    expect(JSON.parse(row.props)).toEqual({
      phrase: 'work out',
      key: 'work out',
      contexts: [
        {
          sentence: 'I work out three times a week.',
          start: 2,
          end: 10,
          blockId,
          pageId: clusterId,
          at: 1_000,
        },
      ],
    });
    expect(sources(ws)).toEqual([{ term_id: term.id, page_id: clusterId, block_id: blockId }]);
  });

  it('adds a place to the term with the same key, once per block', () => {
    const { ws, clusterId, blockId, other } = studyPage();
    const first = collectTerm(ws.db, input(clusterId, blockId));
    const again = collectTerm(ws.db, input(clusterId, blockId, 'work out'));
    expect(again).toMatchObject({ id: first.id, places: 1, created: false, added: false });
    const elsewhere = collectTerm(ws.db, {
      phrase: 'Work out',
      sentence: 'Work out daily.',
      start: 0,
      end: 8,
      blockId: other,
      pageId: clusterId,
    });
    expect(elsewhere).toMatchObject({ id: first.id, phrase: 'work out', places: 2, added: true });
    expect(findTermByKey(ws.db, 'work out')).toBe(first.id);
    expect(sources(ws)).toHaveLength(2);
  });

  it('refuses pages outside the study, blocks on other pages and bad selections', () => {
    const { ws, pageId, clusterId, blockId } = studyPage();
    const outside = randomUUID();
    expect(() => collectTerm(ws.db, input(pageId, blockId))).toThrow(/English study|not on/);
    expect(() => collectTerm(ws.db, { ...input(clusterId, blockId), blockId: outside })).toThrow(
      /does not exist/,
    );
    expect(() => collectTerm(ws.db, { ...input(clusterId, blockId), start: 3, end: 11 })).toThrow(
      /not where/,
    );
    expect(() =>
      collectTerm(ws.db, { ...input(clusterId, blockId), phrase: '...', start: 0, end: 3 }),
    ).toThrow(/punctuation/);
    expect(() =>
      collectTerm(ws.db, {
        ...input(clusterId, blockId),
        phrase: 'a\nb',
        sentence: 'a\nb',
        start: 0,
        end: 3,
      }),
    ).toThrow(/one line/);
    expect(findTermByKey(ws.db, 'work out')).toBeUndefined();
  });

  it("refuses a block on a sub-page as the page's own", () => {
    const t = studyPage();
    const sub = createPage(t.ws.db, { parentId: t.clusterId, title: 'Sub' });
    const deep = randomUUID();
    t.apply([paragraph(deep, sub.page.id, 'I work out three times a week.')], {
      rootId: sub.page.id,
    });
    expect(() => collectTerm(t.ws.db, input(t.clusterId, deep))).toThrow(/not on this page/);
    expect(collectTerm(t.ws.db, input(sub.page.id, deep)).created).toBe(true);
  });

  it('sets, changes and clears the meaning, which search then finds', () => {
    const { ws, clusterId, blockId } = studyPage();
    const term = collectTerm(ws.db, input(clusterId, blockId), { now: 1 });
    const set = updateTermMeaning(ws.db, { id: term.id, meaning: '  tập  thể dục ' }, { now: 5 });
    expect(set.meaning).toBe('tập thể dục');
    expect(getRow(ws, term.id)!.updated_at).toBe(5);
    expect(searchBlocks(ws.sqlite, 'tap the duc').map((h) => h.id)).toContain(term.id);
    const again = collectTerm(ws.db, { ...input(clusterId, blockId) });
    expect(again.meaning).toBe('tập thể dục');
    const cleared = updateTermMeaning(ws.db, { id: term.id, meaning: '' });
    expect(cleared.meaning).toBeUndefined();
    expect(JSON.parse(getRow(ws, term.id)!.props)).not.toHaveProperty('meaning');
    expect(() => updateTermMeaning(ws.db, { id: clusterId, meaning: 'x' })).toThrow(/term/);
  });
});
