// The Journal in the store (PLAN.md P14.2–P14.3, ARCHITECTURE.md §14.3): created with every
// workspace, weeks set up in one transaction, editor batches rooted at a week, and no page or
// database anywhere under the Journal.
import { randomUUID } from 'node:crypto';
import { weekDays } from '@mynote/model';
import {
  checkWorkspace,
  createDatabase,
  createPage,
  ensureWorkspaceContent,
  findJournal,
  findWeek,
  listChildPages,
  loadTree,
  moveBlock,
  setUpWeek,
  setWeekTitle,
  trashBlock,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import {
  countRows,
  getRow,
  nextKey,
  openTestWorkspace,
  paragraph,
  plain,
} from '../../helpers/workspace';

const WEEK = '2026-12-14';

function children(ws: Workspace, parentId: string) {
  return ws.sqlite
    .prepare<[string], { id: string; type: string; props: string; sort_key: string }>(
      `SELECT id, type, props, sort_key FROM blocks
       WHERE parent_id = ? AND deleted_at IS NULL ORDER BY sort_key, id`,
    )
    .all(parentId);
}

function daysOf(ws: Workspace, weekId: string) {
  return children(ws, weekId)
    .filter((row) => row.type === 'journalDay')
    .map((row) => ({ id: row.id, date: (JSON.parse(row.props) as { date: string }).date }));
}

describe('the Journal', () => {
  it('is created with a new workspace, under the root, and is not a page', () => {
    const { ws } = openTestWorkspace();
    const journalId = findJournal(ws.db)!;
    expect(journalId).toBeDefined();
    expect(getRow(ws, journalId)).toMatchObject({ type: 'journal', parent_id: ws.rootId });
    expect(listChildPages(ws.db, ws.rootId).map((p) => p.id)).not.toContain(journalId);
  });

  it('is added at open to a workspace made before it, once', () => {
    const { ws } = openTestWorkspace();
    ws.sqlite.prepare(`DELETE FROM blocks WHERE type = 'journal'`).run();
    expect(findJournal(ws.db)).toBeUndefined();
    ws.db.transaction((tx) => ensureWorkspaceContent(tx));
    ws.db.transaction((tx) => ensureWorkspaceContent(tx));
    const count = ws.sqlite
      .prepare<[], { n: number }>(`SELECT count(*) AS n FROM blocks WHERE type = 'journal'`)
      .get()!.n;
    expect(count).toBe(1);
  });

  it('its structure cannot be trashed or moved', () => {
    const { ws, pageId } = openTestWorkspace();
    const journalId = findJournal(ws.db)!;
    const { week } = setUpWeek(ws.db, { weekStart: WEEK });
    const day = daysOf(ws, week.id)[0]!;
    for (const id of [journalId, week.id, day.id]) {
      expect(() => trashBlock(ws.db, { id })).toThrow(/cannot be deleted/);
    }
    expect(() => moveBlock(ws.db, { id: journalId, parentId: ws.rootId })).toThrow(
      /cannot be moved/,
    );
    expect(() => moveBlock(ws.db, { id: day.id, parentId: pageId })).toThrow();
    expect(() => moveBlock(ws.db, { id: day.id, parentId: week.id })).toThrow(/cannot be moved/);
  });
});

describe('setting up a week', () => {
  it('writes the week, a block for its own items and seven days with one block each', () => {
    const { ws } = openTestWorkspace();
    const before = countRows(ws);
    const { week, created } = setUpWeek(ws.db, { weekStart: WEEK });
    expect(created).toBe(true);
    expect(week).toMatchObject({ type: 'journalWeek', props: { weekStart: WEEK } });
    expect(countRows(ws) - before).toBe(1 + 1 + 7 + 7);

    const top = children(ws, week.id);
    expect(top.map((r) => r.type)).toEqual(['paragraph', ...Array(7).fill('journalDay')]);
    expect(daysOf(ws, week.id).map((d) => d.date)).toEqual(weekDays(WEEK));
    for (const day of daysOf(ws, week.id)) {
      expect(children(ws, day.id).map((r) => r.type)).toEqual(['paragraph']);
    }
    // The week opens in an editor rooted at it: its days and their blocks load with it.
    const tree = loadTree(ws.db, week.id);
    expect(tree.root.id).toBe(week.id);
    expect(tree.rows).toHaveLength(15);
  });

  it('does nothing when the week exists already', () => {
    const { ws } = openTestWorkspace();
    const first = setUpWeek(ws.db, { weekStart: WEEK });
    const rows = countRows(ws);
    const again = setUpWeek(ws.db, { weekStart: WEEK });
    expect(again).toEqual({ week: first.week, created: false });
    expect(countRows(ws)).toBe(rows);
    expect(findWeek(ws.db, WEEK)?.id).toBe(first.week.id);
  });

  it('refuses a week that does not start on a Monday', () => {
    const { ws } = openTestWorkspace();
    expect(() => setUpWeek(ws.db, { weekStart: '2026-12-15' })).toThrow(/Monday/);
    expect(() => setUpWeek(ws.db, { weekStart: '2026-02-30' })).toThrow(/Monday/);
  });

  it('keeps weeks in date order whatever order they are set up in', () => {
    const { ws } = openTestWorkspace();
    for (const weekStart of ['2026-12-14', '2026-11-30', '2027-01-04', '2026-12-07'])
      setUpWeek(ws.db, { weekStart });
    const order = children(ws, findJournal(ws.db)!).map(
      (r) => (JSON.parse(r.props) as { weekStart: string }).weekStart,
    );
    expect(order).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2027-01-04']);
  });
});

describe('editing a week', () => {
  it('saves blocks written in a day and moved between days', () => {
    const t = openTestWorkspace();
    const { week } = setUpWeek(t.ws.db, { weekStart: WEEK });
    const [monday, tuesday] = daysOf(t.ws, week.id);
    const id = randomUUID();
    t.apply([paragraph(id, monday!.id, 'practised scales')], { rootId: week.id });
    expect(getRow(t.ws, id)).toMatchObject({ parent_id: monday!.id, text: 'practised scales' });
    t.apply([{ op: 'place', id, parentId: tuesday!.id, sortKey: nextKey() }], {
      rootId: week.id,
    });
    expect(getRow(t.ws, id)?.parent_id).toBe(tuesday!.id);
    // A block of the week's own sits beside the days.
    const own = randomUUID();
    t.apply([paragraph(own, week.id, 'big item')], { rootId: week.id });
    expect(getRow(t.ws, own)?.parent_id).toBe(week.id);
  });

  it('refuses a day outside the week or twice in it', () => {
    const t = openTestWorkspace();
    const { week } = setUpWeek(t.ws.db, { weekStart: WEEK });
    const day = (date: string) => ({
      op: 'upsert' as const,
      id: randomUUID(),
      type: 'journalDay',
      parentId: week.id,
      sortKey: nextKey(),
      content: null,
      props: { date },
    });
    expect(() => t.apply([day('2026-12-21')], { rootId: week.id })).toThrow(/not in its week/);
    expect(() => t.apply([day('2026-12-15')], { rootId: week.id })).toThrow(/exists already/);
  });

  it('restores a deleted day with its ID (undo), and refuses a changed date that clashes', () => {
    const t = openTestWorkspace();
    const { week } = setUpWeek(t.ws.db, { weekStart: WEEK });
    const [monday, tuesday] = daysOf(t.ws, week.id);
    const mondayRow = children(t.ws, week.id).find((r) => r.id === monday!.id)!;
    t.apply([{ op: 'delete', id: monday!.id }], { rootId: week.id });
    t.apply(
      [
        {
          op: 'upsert',
          id: monday!.id,
          type: 'journalDay',
          parentId: week.id,
          sortKey: mondayRow.sort_key,
          content: null,
          props: { date: monday!.date },
        },
      ],
      { rootId: week.id },
    );
    expect(getRow(t.ws, monday!.id)?.deleted_at).toBeNull();
    expect(() =>
      t.apply(
        [
          {
            op: 'upsert',
            id: tuesday!.id,
            type: 'journalDay',
            parentId: week.id,
            sortKey: nextKey(),
            content: null,
            props: { date: monday!.date },
          },
        ],
        { rootId: week.id },
      ),
    ).toThrow(/exists already/);
  });

  it('cannot create a week from an editor rooted elsewhere', () => {
    const t = openTestWorkspace();
    expect(() =>
      t.apply([
        {
          op: 'upsert',
          id: randomUUID(),
          type: 'journalWeek',
          parentId: findJournal(t.ws.db)!,
          sortKey: nextKey(),
          content: null,
          props: { weekStart: WEEK },
        },
      ]),
    ).toThrow();
  });
});

describe('no pages or databases in the Journal', () => {
  it('refuses a new page or database anywhere under it', () => {
    const t = openTestWorkspace();
    const { week } = setUpWeek(t.ws.db, { weekStart: WEEK });
    const day = daysOf(t.ws, week.id)[0]!;
    const toggle = randomUUID();
    t.apply(
      [
        {
          op: 'upsert',
          id: toggle,
          type: 'toggleListItem',
          parentId: day.id,
          sortKey: nextKey(),
          content: plain('folded'),
          props: {},
        },
      ],
      { rootId: week.id },
    );
    for (const parentId of [findJournal(t.ws.db)!, week.id, day.id, toggle]) {
      expect(() => createPage(t.ws.db, { parentId }), parentId).toThrow();
      expect(() => createDatabase(t.ws.db, { parentId, layout: 'table' }), parentId).toThrow(
        /cannot go/,
      );
    }
  });

  it('refuses moving in a page, or a block that holds one', () => {
    const t = openTestWorkspace();
    const { week } = setUpWeek(t.ws.db, { weekStart: WEEK });
    const day = daysOf(t.ws, week.id)[0]!;
    const toggle = randomUUID();
    t.apply([
      {
        op: 'upsert',
        id: toggle,
        type: 'toggleListItem',
        parentId: t.pageId,
        sortKey: nextKey(),
        content: plain('holds a page'),
        props: {},
      },
    ]);
    const { page } = createPage(t.ws.db, { parentId: toggle, title: 'Inside' });
    expect(() => moveBlock(t.ws.db, { id: toggle, parentId: day.id })).toThrow(/Journal/);
    expect(() => moveBlock(t.ws.db, { id: page.id, parentId: day.id })).toThrow();
    // A toggle with no page in it moves in.
    const plainToggle = randomUUID();
    t.apply([paragraph(plainToggle, t.pageId, 'no page')]);
    moveBlock(t.ws.db, { id: plainToggle, parentId: day.id });
    expect(getRow(t.ws, plainToggle)?.parent_id).toBe(day.id);
  });

  it('the workspace check reports what the operations refuse', () => {
    const t = openTestWorkspace({ check: false });
    const { week } = setUpWeek(t.ws.db, { weekStart: WEEK });
    const day = daysOf(t.ws, week.id)[0]!;
    expect(checkWorkspace(t.ws.db, t.ws.sqlite)).toEqual([]);
    const insert = t.ws.sqlite.prepare(
      `INSERT INTO blocks (id, type, parent_id, sort_key, content, props, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, 0, 0)`,
    );
    insert.run(
      randomUUID(),
      'journalWeek',
      findJournal(t.ws.db)!,
      nextKey(),
      JSON.stringify({ weekStart: WEEK }),
    );
    insert.run(
      randomUUID(),
      'journalDay',
      week.id,
      nextKey(),
      JSON.stringify({ date: '2026-12-25' }),
    );
    insert.run(randomUUID(), 'page', day.id, nextKey(), JSON.stringify({ title: '' }));
    const kinds = checkWorkspace(t.ws.db, t.ws.sqlite).filter((p) => p.kind === 'journal');
    expect(kinds.map((p) => p.message)).toEqual(
      expect.arrayContaining([
        `Two weeks start on ${WEEK}.`,
        'The day 2026-12-25 is not in its week.',
        'A page sits in the Journal.',
      ]),
    );
  });
});

describe("a week's own title", () => {
  it('is set, tidied, found by search text, and removed by a blank one', () => {
    const { ws } = openTestWorkspace();
    const { week } = setUpWeek(ws.db, { weekStart: WEEK });
    const titled = setWeekTitle(ws.db, { id: week.id, title: '  Recital   week ' });
    expect(titled.props).toEqual({ weekStart: WEEK, title: 'Recital week' });
    expect(JSON.parse(getRow(ws, week.id)!.props)).toEqual({
      weekStart: WEEK,
      title: 'Recital week',
    });
    const text = ws.sqlite
      .prepare<[string], { search_text: string }>('SELECT search_text FROM blocks WHERE id = ?')
      .get(week.id)!.search_text;
    expect(text).toContain('Recital week');
    expect(setWeekTitle(ws.db, { id: week.id, title: '   ' }).props).toEqual({ weekStart: WEEK });
    expect(JSON.parse(getRow(ws, week.id)!.props)).toEqual({ weekStart: WEEK });
  });

  it('is refused for anything but a live week, and over 500 characters', () => {
    const { ws } = openTestWorkspace();
    const { week } = setUpWeek(ws.db, { weekStart: WEEK });
    const page = listChildPages(ws.db, ws.rootId)[0]!;
    expect(() => setWeekTitle(ws.db, { id: page.id, title: 'x' })).toThrow(/does not exist/);
    expect(() => setWeekTitle(ws.db, { id: randomUUID(), title: 'x' })).toThrow(/does not exist/);
    expect(() => setWeekTitle(ws.db, { id: week.id, title: 'x'.repeat(501) })).toThrow(/500/);
  });
});
