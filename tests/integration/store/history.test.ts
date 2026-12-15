// Edit history kept per day (PLAN.md P14.4, ARCHITECTURE.md §14.1): one row per block per local
// day with the block as it was before that day's first change, written by editor batches and page
// operations in their own transaction; imports and set-up are not recorded; purging deletes it;
// reads by day and by page.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bufferSource, openZip, planNotionImport, zipExportSource } from '@mynote/import/files';
import { localDate, type DatabaseProps } from '@mynote/model';
import {
  addRecord,
  checkWorkspace,
  createDatabase,
  createPage,
  dayChanges,
  duplicatePage,
  editedPagesBetween,
  editedPagesOn,
  ensureWorkspaceContent,
  historyStart,
  moveBlock,
  pageHistory,
  purgeBlocks,
  restoreBlock,
  setUpWeek,
  setWeekTitle,
  StoreError,
  storeAssetBytes,
  trashBlock,
  turnIntoPage,
  updatePage,
  updateRecord,
  writeImport,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { nextKey, openTestWorkspace, paragraph, plain } from '../../helpers/workspace';

const id = () => randomUUID();
/** Two local days, at mid-morning so no time zone moves them across midnight. */
const DAY1 = new Date(2026, 11, 14, 10).getTime();
const DAY2 = new Date(2026, 11, 15, 10).getTime();
const day1 = localDate(new Date(DAY1));
const day2 = localDate(new Date(DAY2));

interface HistoryRow {
  block_id: string;
  day: string;
  page_id: string;
  kind: string;
  before: string | null;
}

function historyOf(ws: Workspace, blockId?: string): HistoryRow[] {
  return blockId === undefined
    ? ws.sqlite.prepare<[], HistoryRow>('SELECT * FROM block_history ORDER BY day, block_id').all()
    : ws.sqlite
        .prepare<[string], HistoryRow>(
          'SELECT * FROM block_history WHERE block_id = ? ORDER BY day',
        )
        .all(blockId);
}

const before = (row: HistoryRow) => (row.before === null ? null : JSON.parse(row.before));

describe('history from editor batches', () => {
  it('keeps one row a day: created stays created, a later day keeps the first state', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const block = id();
    const key = nextKey();
    apply([paragraph(block, pageId, 'One', key)], { now: DAY1 });
    apply([paragraph(block, pageId, 'One more', key)], { now: DAY1 + 1000 });
    expect(historyOf(ws, block)).toEqual([
      { block_id: block, day: day1, page_id: pageId, kind: 'created', before: null },
    ]);

    apply([paragraph(block, pageId, 'Two', key)], { now: DAY2 });
    apply([paragraph(block, pageId, 'Three', key)], { now: DAY2 + 1000 });
    const [, second] = historyOf(ws, block);
    expect(second).toMatchObject({ day: day2, page_id: pageId, kind: 'changed' });
    expect(before(second!)).toEqual({
      type: 'paragraph',
      parentId: pageId,
      sortKey: key,
      props: {},
      content: plain('One more'),
    });

    // Deleted later that day: the kind follows, the first state stays.
    apply([{ op: 'delete', id: block }], { now: DAY2 + 2000 });
    expect(historyOf(ws, block)[1]).toMatchObject({ kind: 'deleted', before: second!.before });
  });

  it('leaves nothing for a block created and deleted the same day, and undo brings it back as created', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const block = id();
    const key = nextKey();
    apply([paragraph(block, pageId, 'Draft', key)], { now: DAY1 });
    apply([{ op: 'delete', id: block }], { now: DAY1 + 1000 });
    expect(historyOf(ws, block)).toEqual([]);
    apply([paragraph(block, pageId, 'Draft', key)], { now: DAY1 + 2000 });
    expect(historyOf(ws, block)).toMatchObject([{ kind: 'created', before: null }]);
  });

  it('records moves, retypes and restores, but not a toggle opened or closed', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const toggle = id();
    const key = nextKey();
    const toggleChange = (open: boolean, text = 'Toggle') => ({
      op: 'upsert' as const,
      id: toggle,
      type: 'toggleListItem',
      parentId: pageId,
      sortKey: key,
      content: plain(text),
      props: open ? { open: true } : {},
    });
    apply([toggleChange(false)], { now: DAY1 });
    apply([toggleChange(true)], { now: DAY2 });
    apply([toggleChange(false)], { now: DAY2 + 1000 });
    expect(historyOf(ws, toggle).map((row) => row.day)).toEqual([day1]);
    apply([toggleChange(true, 'Toggle, edited')], { now: DAY2 + 2000 });
    expect(historyOf(ws, toggle)[1]).toMatchObject({ day: day2, kind: 'changed' });

    // A move between two days of other edits is a change.
    const other = id();
    apply([paragraph(other, pageId, 'Moved', nextKey())], { now: DAY1 });
    apply([paragraph(other, toggle, 'Moved', nextKey())], { now: DAY2 });
    expect(before(historyOf(ws, other)[1]!)).toMatchObject({ parentId: pageId });
  });

  it('counts a block for its nearest page or week, and never writes a row for the parent', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const sub = createPage(ws.db, { parentId: pageId, title: 'Sub' }, { now: DAY1 }).page.id;
    const parent = id();
    const child = id();
    apply([paragraph(parent, sub, 'Parent', nextKey())], { rootId: sub, now: DAY1 });
    apply([paragraph(child, parent, 'Child', nextKey())], { rootId: sub, now: DAY2 });
    expect(historyOf(ws, child)).toMatchObject([{ page_id: sub }]);
    // Moved to another page the same day: the row follows it.
    moveBlock(ws.db, { id: child, parentId: pageId }, { now: DAY2 });
    expect(historyOf(ws, child)).toMatchObject([{ page_id: pageId, kind: 'created' }]);
    expect(historyOf(ws, parent).map((row) => row.day)).toEqual([day1]);

    const { week } = setUpWeek(ws.db, { weekStart: '2026-12-14' }, { now: DAY1 });
    // Setting up a week is not an edit.
    expect(historyOf(ws).filter((row) => row.page_id === week.id)).toEqual([]);
    const dayId = ws.sqlite
      .prepare<[string], { id: string }>(
        `SELECT id FROM blocks WHERE parent_id = ? AND type = 'journalDay' LIMIT 1`,
      )
      .get(week.id)!.id;
    const inDay = id();
    apply([paragraph(inDay, dayId, 'Wrote today', nextKey())], { rootId: week.id, now: DAY2 });
    expect(historyOf(ws, inDay)).toMatchObject([{ page_id: week.id, kind: 'created' }]);
  });

  it('writes nothing with history off (measurements only)', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    apply([paragraph(id(), pageId, 'Quiet', nextKey())], { now: DAY1, history: false });
    expect(historyOf(ws)).toEqual([]);
  });
});

describe('history from page operations', () => {
  it('records create, rename, move, trash, restore and Turn into → Page', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const page = createPage(ws.db, { parentId: pageId, title: 'Plans' }, { now: DAY1 }).page;
    expect(historyOf(ws, page.id)).toMatchObject([{ kind: 'created', page_id: page.id }]);

    updatePage(ws.db, { id: page.id, title: 'Plans 2027' }, { now: DAY2 });
    const [, renamed] = historyOf(ws, page.id);
    expect(renamed).toMatchObject({ kind: 'changed', page_id: page.id });
    expect(before(renamed!)).toMatchObject({ type: 'page', props: { title: 'Plans' } });

    const other = createPage(ws.db, { parentId: ws.rootId, title: 'Other' }, { now: DAY1 }).page;
    moveBlock(ws.db, { id: page.id, parentId: other.id }, { now: DAY2 });
    expect(historyOf(ws, page.id)[1]).toMatchObject({ kind: 'changed', before: renamed!.before });

    trashBlock(ws.db, { id: other.id }, { now: DAY2 });
    expect(historyOf(ws, other.id)[1]).toMatchObject({ kind: 'deleted' });
    restoreBlock(ws.db, { id: other.id }, { now: DAY2 });
    expect(historyOf(ws, other.id)[1]).toMatchObject({ kind: 'changed' });

    const block = id();
    apply([paragraph(block, pageId, 'Becomes a page', nextKey())], { now: DAY1 });
    turnIntoPage(ws.db, { id: block, rootId: pageId }, { now: DAY2 });
    const [, turned] = historyOf(ws, block);
    expect(turned).toMatchObject({ kind: 'changed', page_id: block });
    expect(before(turned!)).toMatchObject({ type: 'paragraph' });
  });

  it('records every block of a duplicated page as created, under its copied page', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const sub = createPage(ws.db, { parentId: pageId, title: 'Sub' }, { now: DAY1 }).page.id;
    apply([paragraph(id(), pageId, 'Top', nextKey())], { now: DAY1 });
    apply([paragraph(id(), sub, 'Inside', nextKey())], { rootId: sub, now: DAY1 });
    const { page, idMap } = duplicatePage(ws.db, { id: pageId }, { now: DAY2 });
    const copied = historyOf(ws).filter((row) => row.day === day2);
    expect(copied).toHaveLength(Object.keys(idMap).length);
    expect(copied.every((row) => row.kind === 'created' && row.before === null)).toBe(true);
    const copyOfSub = idMap[sub]!;
    const pages = new Map(copied.map((row) => [row.block_id, row.page_id]));
    expect(pages.get(page.id)).toBe(page.id);
    expect(pages.get(copyOfSub)).toBe(copyOfSub);
    expect([...pages.values()].filter((p) => p === copyOfSub)).toHaveLength(2);
  });

  it('records databases, records and a week’s title', () => {
    const { ws, pageId } = openTestWorkspace();
    const { database } = createDatabase(
      ws.db,
      { parentId: pageId, layout: 'table', title: 'Books' },
      { now: DAY1 },
    );
    const { record } = addRecord(ws.db, { databaseId: database.id, title: 'One' }, { now: DAY1 });
    expect(historyOf(ws, record.id)).toMatchObject([{ kind: 'created', page_id: record.id }]);
    const status = (database.props as DatabaseProps).properties.find((p) => p.type === 'status')!;
    updateRecord(
      ws.db,
      { id: record.id, values: { [status.id]: status.options![0]!.id } },
      { now: DAY2 },
    );
    expect(historyOf(ws, record.id)[1]).toMatchObject({ kind: 'changed' });

    const { week } = setUpWeek(ws.db, { weekStart: '2026-12-14' }, { now: DAY1 });
    setWeekTitle(ws.db, { id: week.id, title: 'Moving week' }, { now: DAY2 });
    expect(historyOf(ws, week.id)).toMatchObject([
      { day: day2, kind: 'changed', page_id: week.id },
    ]);
  });

  it('does not record imports', async () => {
    const { ws } = openTestWorkspace();
    const fixture = join(import.meta.dirname, '../../fixtures/notion-export/test-page.zip');
    const zip = await openZip(bufferSource(readFileSync(fixture)));
    const runId = id();
    const plan = await planNotionImport(zipExportSource(zip), {
      runId,
      storeAsset: (bytes) => storeAssetBytes(ws, { bytes, source: 'import' }).id,
    });
    writeImport(ws.db, {
      runId,
      source: 'notion-html',
      name: 'test-page.zip',
      parentId: ws.rootId,
      roots: plan.roots,
      origins: plan.origins,
      report: plan.report,
    });
    expect(historyOf(ws)).toEqual([]);
  });

  it('deletes the history of purged blocks and of blocks counted under a purged page', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const doomed = createPage(ws.db, { parentId: pageId, title: 'Doomed' }, { now: DAY1 }).page.id;
    const inside = id();
    apply([paragraph(inside, doomed, 'Inside', nextKey())], { rootId: doomed, now: DAY1 });
    // A block moved out today still counts for the page it left.
    const leaving = id();
    apply([paragraph(leaving, doomed, 'Leaving', nextKey())], { rootId: doomed, now: DAY1 });
    moveBlock(ws.db, { id: leaving, parentId: pageId }, { now: DAY1 });
    trashBlock(ws.db, { id: doomed }, { now: DAY2 });
    expect(historyOf(ws).some((row) => row.page_id === doomed)).toBe(true);
    purgeBlocks(ws.db, { ids: [doomed] });
    expect(historyOf(ws).filter((row) => [doomed, inside].includes(row.block_id))).toEqual([]);
    expect(historyOf(ws).filter((row) => row.page_id === doomed)).toEqual([]);
  });
});

describe('history reads', () => {
  it('lists the pages edited on a day with their counts, and a page’s rows by day', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const kept = id();
    const removed = id();
    const keptKey = nextKey();
    apply(
      [paragraph(kept, pageId, 'Kept', keptKey), paragraph(removed, pageId, 'Removed', nextKey())],
      { now: DAY1 },
    );
    const sub = createPage(ws.db, { parentId: pageId, title: 'Sub' }, { now: DAY2 }).page.id;
    const added = id();
    apply([paragraph(kept, pageId, 'Kept, edited', keptKey), { op: 'delete', id: removed }], {
      now: DAY2,
    });
    apply([paragraph(added, pageId, 'Added', nextKey())], { now: DAY2 });

    expect(editedPagesOn(ws.db, day2)).toEqual(
      [
        { pageId, added: 1, changed: 1, removed: 1 },
        { pageId: sub, added: 1, changed: 0, removed: 0 },
      ].sort((a, b) => (a.pageId < b.pageId ? -1 : 1)),
    );
    expect(editedPagesOn(ws.db, day1)).toEqual([{ pageId, added: 2, changed: 0, removed: 0 }]);

    const onDay2 = pageHistory(ws.db, pageId, { from: day2, to: day2 });
    expect(new Map(onDay2.map((e) => [e.blockId, e.kind]))).toEqual(
      new Map([
        [kept, 'changed'],
        [removed, 'deleted'],
        [added, 'created'],
      ]),
    );
    expect(onDay2.find((e) => e.blockId === kept)!.before).toMatchObject({
      content: plain('Kept'),
    });
    // Newest day first.
    expect(pageHistory(ws.db, pageId).map((e) => e.day)).toEqual([day2, day2, day2, day1, day1]);
  });
});

describe('the workspace check', () => {
  it('reports history rows that are not valid', () => {
    const { ws, pageId } = openTestWorkspace({ check: false });
    const insert = ws.sqlite.prepare(
      `INSERT INTO block_history (block_id, day, page_id, kind, before) VALUES (?, ?, ?, ?, ?)`,
    );
    insert.run(id(), day1, pageId, 'created', null);
    insert.run(pageId, '14/12/2026', pageId, 'created', null);
    insert.run(pageId, day1, pageId, 'changed', JSON.stringify({ type: 'page' }));
    insert.run(pageId, day2, id(), 'created', JSON.stringify({}));
    const messages = checkWorkspace(ws.db, ws.sqlite)
      .filter((p) => p.kind === 'history')
      .map((p) => p.message);
    expect(messages).toEqual([
      'History of a block that does not exist.',
      'A history row has an invalid kind or day (created, 14/12/2026).',
      `The changed history row of ${day1} has an invalid earlier state.`,
      'History counted under a page that does not exist.',
      `The created history row of ${day2} has an invalid earlier state.`,
    ]);
  });
});

describe('Edited pages (P14.5)', () => {
  const DAY0 = new Date(2026, 11, 13, 10).getTime();
  const day0 = localDate(new Date(DAY0));

  it('lists the pages edited each day with their path, leaving out the Journal and the trash', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    ws.sqlite.prepare(`UPDATE meta SET value = ? WHERE key = 'history_since'`).run(day1);
    const sub = createPage(ws.db, { parentId: pageId, title: 'Sub' }, { now: DAY1 }).page.id;
    apply([paragraph(id(), sub, 'In sub', nextKey())], { rootId: sub, now: DAY1 });
    apply([paragraph(id(), pageId, 'Top', nextKey())], { now: DAY2 });
    const { week } = setUpWeek(ws.db, { weekStart: '2026-12-14' }, { now: DAY1 });
    const dayId = ws.sqlite
      .prepare<[string], { id: string }>(
        `SELECT id FROM blocks WHERE parent_id = ? AND type = 'journalDay' LIMIT 1`,
      )
      .get(week.id)!.id;
    apply([paragraph(id(), dayId, 'Journal text', nextKey())], { rootId: week.id, now: DAY1 });
    const gone = createPage(ws.db, { parentId: pageId, title: 'Gone' }, { now: DAY1 }).page.id;
    trashBlock(ws.db, { id: gone }, { now: DAY2 });

    expect(editedPagesBetween(ws.db, { from: day1, to: day2 })).toEqual([
      {
        day: day1,
        approximate: false,
        pages: [
          // The page created that day and its first block.
          {
            pageId: sub,
            title: 'Sub',
            path: ['Getting started'],
            added: 2,
            changed: 0,
            removed: 0,
          },
        ],
      },
      {
        day: day2,
        approximate: false,
        pages: [{ pageId, title: 'Getting started', path: [], added: 1, changed: 0, removed: 0 }],
      },
    ]);
    expect(() => editedPagesBetween(ws.db, { from: day2, to: day1 })).toThrow(StoreError);
  });

  it('approximates days before the history began from created and edited times, imports left out', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const block = id();
    const key = nextKey();
    apply([paragraph(block, pageId, 'Old', key)], { now: DAY0, history: false });
    apply([paragraph(block, pageId, 'Old, edited', key)], { now: DAY1, history: false });
    // An imported block from that day is not listed.
    const imported = id();
    apply([paragraph(imported, pageId, 'Imported', nextKey())], { now: DAY1, history: false });
    ws.sqlite.prepare(`INSERT INTO import_runs VALUES ('run', 'markdown', 'x', '{}', 1)`).run();
    ws.sqlite
      .prepare(`INSERT INTO import_origins VALUES ('run', 'markdown', 'x.md', ?)`)
      .run(imported);
    ws.sqlite.prepare(`UPDATE meta SET value = ? WHERE key = 'history_since'`).run(day2);
    // Only each block's latest edit is known: today's edit goes to another block.
    apply([paragraph(id(), pageId, 'Now', nextKey())], { now: DAY2 });

    const days = editedPagesBetween(ws.db, { from: day0, to: day2 });
    expect(days.map((d) => [d.day, d.approximate, d.pages[0]!.added, d.pages[0]!.changed])).toEqual(
      [
        [day0, true, 1, 0],
        [day1, true, 0, 1],
        [day2, false, 1, 0],
      ],
    );
  });

  it('starts the history at its first day, or at open for a workspace with none', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    expect(historyStart(ws.db)).toBe(localDate(new Date()));
    apply([paragraph(id(), pageId, 'Earlier', nextKey())], { now: DAY0 });
    ws.sqlite.prepare(`DELETE FROM meta WHERE key = 'history_since'`).run();
    ensureWorkspaceContent(ws.db);
    expect(historyStart(ws.db)).toBe(day0);
  });

  it('gives a page’s changes on a day, with the text of changed and removed blocks before it', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const kept = id();
    const removed = id();
    const keptKey = nextKey();
    apply(
      [paragraph(kept, pageId, 'Kept', keptKey), paragraph(removed, pageId, 'Removed', nextKey())],
      { now: DAY1 },
    );
    const added = id();
    apply(
      [
        paragraph(kept, pageId, 'Kept, edited', keptKey),
        { op: 'delete', id: removed },
        paragraph(added, pageId, 'Added', nextKey()),
      ],
      { now: DAY2 },
    );
    expect(dayChanges(ws.db, { pageId, day: day2 })).toEqual({
      added: [added],
      changed: [{ id: kept, before: 'Kept' }],
      removed: [{ id: removed, before: 'Removed' }],
    });
  });
});
