// Store benchmarks and the Drizzle gate (PLAN.md P2.14, ARCHITECTURE.md §5.2, §12.2).
// Run with `pnpm bench`; not part of CI. Prints a table to record in PLAN.md.
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import {
  addProperty,
  blockTypes,
  buildTree,
  foldForSearch,
  type MatchOptions,
  updateView,
  type DatabaseProps,
} from '@mynote/model';
import {
  addRecord,
  applyChanges,
  canonicalJson,
  createDatabase,
  createTopic,
  duplicatePage,
  listChildPages,
  loadTree,
  openWorkspace,
  queryDatabase,
  searchBlocks,
  updateDatabase,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { fillPage, insertPages } from '../helpers/fixtures';
import { makeTempDir, STORE_MIGRATIONS } from '../helpers/temp-dir';

interface Timing {
  median: number;
  p95: number;
}

function measure(fn: () => void, runs: number): Timing {
  for (let i = 0; i < Math.min(5, runs); i += 1) fn(); // warm up caches and statement plans
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(runs / 2)]!, p95: times[Math.floor(runs * 0.95)]! };
}

interface Fixture {
  ws: Workspace;
  page2k: string;
  page10k: string;
  /** A paragraph on the 2,000-block page, edited by the apply benchmark. */
  target: { id: string; parentId: string; sortKey: string };
  cleanup(): void;
}

function makeFixture(key: Buffer | undefined): Fixture {
  const { dir, cleanup } = makeTempDir('mynote-bench-');
  const ws = openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS, key });
  const pages = listChildPages(ws.db, ws.rootId);
  const page2k = pages[0]!.id;
  insertPages(ws, ws.rootId, 1_000);
  const page10k = listChildPages(ws.db, ws.rootId)[1]!.id;
  fillPage(ws, page2k, 2_000);
  fillPage(ws, page10k, 10_000);
  const row = ws.sqlite
    .prepare<[string], { id: string; parent_id: string; sort_key: string }>(
      "SELECT id, parent_id, sort_key FROM blocks WHERE parent_id = ? AND type = 'paragraph' LIMIT 1",
    )
    .get(page2k)!;
  return {
    ws,
    page2k,
    page10k,
    target: { id: row.id, parentId: row.parent_id, sortKey: row.sort_key },
    cleanup: () => {
      ws.close();
      cleanup();
    },
  };
}

// ---- Raw prepared-statement versions of the same work, for the comparison ----

function rawStatements(ws: Workspace) {
  const db = ws.sqlite;
  return {
    getBatch: db.prepare('SELECT request_hash, result FROM applied_batches WHERE batch_id = ?'),
    getBlock: db.prepare(
      'SELECT id, type, parent_id, sort_key, content, props, updated_at, deleted_at FROM blocks WHERE id = ?',
    ),
    getParentId: db.prepare('SELECT parent_id FROM blocks WHERE id = ?'),
    update: db.prepare(
      `UPDATE blocks SET type = ?, parent_id = ?, sort_key = ?, content = ?, props = ?, text = ?, search_text = ?,
       updated_at = ?, deleted_at = NULL WHERE id = ?`,
    ),
    deleteLinks: db.prepare('DELETE FROM block_links WHERE source_id = ?'),
    insertBatch: db.prepare(
      'INSERT INTO applied_batches (batch_id, request_hash, result, applied_at) VALUES (?, ?, ?, ?)',
    ),
    pruneBatches: db.prepare('DELETE FROM applied_batches WHERE applied_at < ?'),
    tree: db.prepare(`
      WITH RECURSIVE tree AS (
        SELECT b.id, b.type, b.parent_id, b.sort_key, b.content, b.props, 0 AS depth
        FROM blocks b WHERE b.parent_id = ? AND b.deleted_at IS NULL
        UNION ALL
        SELECT c.id, c.type, c.parent_id, c.sort_key, c.content, c.props, t.depth + 1
        FROM blocks c JOIN tree t ON c.parent_id = t.id
        WHERE c.deleted_at IS NULL AND t.type NOT IN ('page', 'workspace') AND t.depth < 10000
      )
      SELECT id, type, parent_id, sort_key, content, props FROM tree`),
    pages: db.prepare(
      `SELECT id, props FROM blocks WHERE parent_id = ? AND type = 'page' AND deleted_at IS NULL
       ORDER BY sort_key, id`,
    ),
  };
}

/** The statements applyChanges runs for one changed paragraph, with the same validation work. */
function rawApplyOne(
  ws: Workspace,
  s: ReturnType<typeof rawStatements>,
  rootId: string,
  change: {
    id: string;
    parentId: string;
    sortKey: string;
    text: string;
  },
) {
  const definition = blockTypes.get('paragraph')!;
  const content = definition.content!.parse([{ type: 'text', text: change.text, styles: {} }]);
  const props = definition.props.parse({});
  const batchId = randomUUID();
  const now = Date.now();
  ws.sqlite
    .transaction(() => {
      s.getBatch.get(batchId);
      s.getBlock.get(rootId);
      const existing = s.getBlock.get(change.id) as {
        content: string;
        props: string;
        updated_at: number;
      };
      s.getBlock.get(change.parentId);
      s.getParentId.get(change.parentId);
      const changed = canonicalJson(JSON.parse(existing.content)) !== canonicalJson(content);
      const text = definition.text({ props, content });
      s.update.run(
        'paragraph',
        change.parentId,
        change.sortKey,
        JSON.stringify(content),
        JSON.stringify(props),
        text,
        foldForSearch(text),
        changed ? now : existing.updated_at,
        change.id,
      );
      s.deleteLinks.run(change.id);
      s.insertBatch.run(batchId, 'hash', JSON.stringify({ batchId, rowsWritten: 1 }), now);
      s.pruneBatches.run(now - 7 * 24 * 3600 * 1000);
    })
    .immediate();
}

const results: string[] = [];
/** Lines printed under the table (sizes and other facts that are not timings). */
const notes: string[] = [];
const row = (label: string, drizzle: Timing, raw: Timing | null, budget?: number) => {
  const ratio = raw ? (drizzle.median / raw.median).toFixed(2) : '–';
  const fmt = (t: Timing | null) => (t ? `${t.median.toFixed(2)} / ${t.p95.toFixed(2)}` : '–');
  results.push(`| ${label} | ${fmt(drizzle)} | ${fmt(raw)} | ${ratio}× | ${budget ?? '–'} |`);
};

/** Written to the ignored `.tmp/` folder and printed, to record in PLAN.md. */
const REPORT = join(import.meta.dirname, '../../.tmp/bench-store.md');

function writeReport(): void {
  const table = [
    `Node ${process.version}, ${cpus()[0]?.model.trim() ?? 'unknown CPU'}, ${Math.round(totalmem() / 2 ** 30)} GB RAM`,
    '',
    '| Operation | Drizzle median / p95 (ms) | Raw median / p95 (ms) | Drizzle ÷ raw | Budget (ms) |',
    '|---|---|---|---|---|',
    ...results,
    '',
    ...notes.map((note) => `- ${note}`),
    '',
  ].join('\n');
  mkdirSync(dirname(REPORT), { recursive: true });
  writeFileSync(REPORT, table);
  process.stdout.write(`\n${table}\n`);
}

describe.each([
  ['plain', undefined],
  ['encrypted', Buffer.alloc(32, 7)],
] as const)('%s workspace', (label, key) => {
  it('measures apply, load and list', () => {
    const fixture = makeFixture(key);
    try {
      const { ws, page2k, target } = fixture;
      const s = rawStatements(ws);
      let n = 0;

      const apply = measure(() => {
        n += 1;
        applyChanges(ws.db, {
          batchId: randomUUID(),
          rootId: page2k,
          changes: [
            {
              op: 'upsert',
              id: target.id,
              type: 'paragraph',
              parentId: target.parentId,
              sortKey: target.sortKey,
              content: [{ type: 'text', text: `edited ${n}`, styles: {} }],
              props: {},
            },
          ],
        });
      }, 300);
      const applyRaw = measure(() => {
        n += 1;
        rawApplyOne(ws, s, page2k, { ...target, text: `edited ${n}` });
      }, 300);
      row(`${label}: apply one changed block`, apply, applyRaw, 5);
      // Edit history (§14.1): the runs above touch a block that already has a row today. A
      // block's first change of the day writes its earlier state; history off is the baseline.
      const paragraphs = ws.sqlite
        .prepare<[string], { id: string; parent_id: string; sort_key: string }>(
          "SELECT id, parent_id, sort_key FROM blocks WHERE parent_id = ? AND type = 'paragraph' LIMIT 400 OFFSET 1",
        )
        .all(page2k);
      const editOne = (p: (typeof paragraphs)[number], history = true) => {
        n += 1;
        applyChanges(
          ws.db,
          {
            batchId: randomUUID(),
            rootId: page2k,
            changes: [
              {
                op: 'upsert',
                id: p.id,
                type: 'paragraph',
                parentId: p.parent_id,
                sortKey: p.sort_key,
                content: [{ type: 'text', text: `edited ${n}`, styles: {} }],
                props: {},
              },
            ],
          },
          { history },
        );
      };
      let next = 0;
      const firstOfDay = measure(() => editOne(paragraphs[next++]!), 300);
      row(`${label}: apply one changed block, its first change that day`, firstOfDay, null, 5);
      const historyOff = measure(() => editOne(paragraphs[0]!, false), 300);
      row(`${label}: apply one changed block, history off`, historyOff, null);
      // Topics (§14.3, P14.6): a tagged block's save reads the tree once and the triggers rewrite
      // its `block_topics` rows.
      const topics = [
        createTopic(ws.db, { name: `Bench ${label} A` }).id,
        createTopic(ws.db, { name: `Bench ${label} B` }).id,
      ];
      const tagged = paragraphs[1]!;
      const taggedEdit = measure(() => {
        n += 1;
        applyChanges(ws.db, {
          batchId: randomUUID(),
          rootId: page2k,
          changes: [
            {
              op: 'upsert',
              id: tagged.id,
              type: 'paragraph',
              parentId: tagged.parent_id,
              sortKey: tagged.sort_key,
              content: [{ type: 'text', text: `edited ${n}`, styles: {} }],
              props: { topics: n % 2 === 0 ? topics : [topics[0]!] },
            },
          ],
        });
      }, 300);
      row(`${label}: apply one changed block with topics`, taggedEdit, null, 5);

      const load = measure(() => loadTree(ws.db, page2k), 50);
      const loadRaw = measure(() => {
        (s.tree.all(page2k) as { content: string | null; props: string }[]).map((r) => ({
          ...r,
          content: r.content === null ? null : (JSON.parse(r.content) as unknown),
          props: JSON.parse(r.props) as unknown,
        }));
      }, 50);
      row(`${label}: load 2,000-block page (query)`, load, loadRaw);
      const loadAndBuild = measure(() => buildTree(page2k, loadTree(ws.db, page2k).rows), 50);
      row(`${label}: load 2,000-block page + tree build`, loadAndBuild, null, 50);
      expect(loadTree(ws.db, page2k).rows).toHaveLength(2_000);

      const load10k = measure(
        () => buildTree(fixture.page10k, loadTree(ws.db, fixture.page10k).rows),
        10,
      );
      row(`${label}: load 10,000-block page + tree build`, load10k, null);

      const list = measure(() => listChildPages(ws.db, ws.rootId), 100);
      const listRaw = measure(() => {
        (s.pages.all(ws.rootId) as { id: string; props: string }[]).map((r) => ({
          id: r.id,
          ...(JSON.parse(r.props) as object),
        }));
      }, 100);
      row(`${label}: list 1,001 page rows`, list, listRaw, 20);
      expect(listChildPages(ws.db, ws.rootId)).toHaveLength(1_001);

      // Copies go inside the 10,000-block page, measured already, so the page list stays as it is.
      const duplicateOn = measure(
        () => duplicatePage(ws.db, { id: page2k, parentId: fixture.page10k }),
        5,
      );
      const duplicateOff = measure(
        () => duplicatePage(ws.db, { id: page2k, parentId: fixture.page10k }, { history: false }),
        5,
      );
      row(`${label}: duplicate a 2,000-block page, history on`, duplicateOn, null);
      row(`${label}: duplicate a 2,000-block page, history off`, duplicateOff, null);
      notes.push(
        `${label}: duplicating with history costs ${(duplicateOn.median / duplicateOff.median).toFixed(2)}× the time without it`,
      );

      // A 1,000-record database: filter on Status and text, sort by a number, first 50 (§6.7).
      const { database } = createDatabase(ws.db, { parentId: page2k, layout: 'table' });
      const created = database.props as DatabaseProps;
      const withPoints = addProperty(created, 'number', 'Points');
      const status = created.properties[1]!;
      const [todo, doing] = status.options!;
      const view = updateView(withPoints.db, created.views[0]!.id, {
        filters: [
          { id: 'f1', propertyId: status.id, operator: 'isNot', value: doing!.id },
          { id: 'f2', propertyId: created.properties[0]!.id, operator: 'contains', value: 'viec' },
        ],
        sorts: [{ propertyId: withPoints.propertyId, direction: 'desc' }],
      });
      updateDatabase(ws.db, { id: database.id, properties: view.properties, views: view.views });
      for (let i = 0; i < 1_000; i += 1) {
        addRecord(ws.db, {
          databaseId: database.id,
          title: `${i % 3 === 0 ? 'Việc' : 'Task'} ${i}`,
          values: {
            [status.id]: (i % 2 === 0 ? todo : doing)!.id,
            [withPoints.propertyId]: (i * 7919) % 1000,
          },
        });
      }
      const query = measure(() => queryDatabase(ws.db, { id: database.id, limit: 50 }), 100);
      row(`${label}: 1,000-record view (filter + sort + first 50)`, query, null, 30);
      const answer = queryDatabase(ws.db, { id: database.id, limit: 50 });
      expect(answer.total).toBe(167);
      expect(answer.records).toHaveLength(50);
      writeReport();
    } finally {
      fixture.cleanup();
    }
  });

  it('measures search over 100,000 blocks', () => {
    const fixture = makeFixture(key);
    try {
      const { ws } = fixture;
      // The fixture holds about 13,000 blocks; nine more 10,000-block pages bring it past 100,000.
      insertPages(ws, ws.rootId, 9);
      const pages = listChildPages(ws.db, ws.rootId).slice(-9);
      for (const page of pages) fillPage(ws, page.id, 10_000);
      const total = ws.sqlite.prepare<[], { n: number }>('SELECT count(*) AS n FROM blocks').get()!;
      expect(total.n).toBeGreaterThan(100_000);
      // Common words match nearly every block (the fixture repeats 20 words): the worst case.
      // The toggles (PLAN.md P13.5b): a rare word whose unaccented form is everywhere ("dừ", "mơi")
      // reads the folded index and filters up to MAX_SCANNED rows; "Ghi" with Match case finds
      // nothing in a lowercase fixture, the same worst case.
      const cases: [string, MatchOptions?][] = [
        ['ghi'],
        ['quan trọng'],
        ['quan trong'],
        ['dự án mới'],
        ['trang 5'],
        ['zzz'],
        ['trống'],
        ['dự an'],
        ['d'],
        ['dừ'],
        ['mơi'],
        ['ghi', { wholeWord: true }],
        ['Ghi', { matchCase: true }],
        ['ghi', { matchAccents: true }],
        ['du', { matchAccents: true }],
        ['dự án mới', { matchCase: true, wholeWord: true, matchAccents: true }],
      ];
      for (const [query, match] of cases) {
        const timing = measure(() => searchBlocks(ws.sqlite, query, match ? { match } : {}), 30);
        const on = match ? ` (${Object.keys(match).join(', ')})` : '';
        row(
          `${label}: search "${query}"${on} over ${total.n.toLocaleString('en')} blocks`,
          timing,
          null,
          50,
        );
      }
      const megabytes = (query: string) =>
        (ws.sqlite.prepare<[], { n: number }>(query).get()!.n / 2 ** 20).toFixed(1);
      notes.push(
        `${label}: block text ${megabytes('SELECT sum(length(text)) AS n FROM blocks')} MB, ` +
          `blocks_fts ${megabytes('SELECT sum(length(block)) AS n FROM blocks_fts_data')} MB, ` +
          `blocks_fts_exact ${megabytes('SELECT sum(length(block)) AS n FROM blocks_fts_exact_data')} MB`,
      );
      expect(searchBlocks(ws.sqlite, 'ghi')).toHaveLength(50);
      expect(searchBlocks(ws.sqlite, 'zzz')).toHaveLength(0);
      writeReport();
    } finally {
      fixture.cleanup();
    }
  });
});
