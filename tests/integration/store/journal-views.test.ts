// The Journal's read-only views in the store (PLAN.md P14.7, ARCHITECTURE.md §14.3): the month and
// year views (a week belongs to the month and year of its Thursday), and the topic view built in
// five steps (topics, tagged blocks and pages, dates from ancestors, page activity, mentions).
import { randomUUID } from 'node:crypto';
import { localDate, TOPIC_SOURCES } from '@mynote/model';
import {
  createPage,
  createTopic,
  monthView,
  setUpWeek,
  topicView,
  trashBlock,
  updatePage,
  yearView,
  type TopicItem,
  type TopicViewInput,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { nextKey, openTestWorkspace, paragraph, plain } from '../../helpers/workspace';

const MON = new Date(2026, 11, 14, 10).getTime();
const TUE = new Date(2026, 11, 15, 10).getTime();

function daysOf(ws: Workspace, weekId: string): Record<string, string> {
  const rows = ws.sqlite
    .prepare<[string], { id: string; props: string }>(
      `SELECT id, props FROM blocks WHERE parent_id = ? AND type = 'journalDay'`,
    )
    .all(weekId);
  return Object.fromEntries(
    rows.map((row) => [(JSON.parse(row.props) as { date: string }).date, row.id]),
  );
}

function tagged(id: string, parentId: string, text: string, topics: string[], sortKey = nextKey()) {
  return { ...paragraph(id, parentId, text, sortKey), props: { topics } };
}

function mention(id: string, parentId: string, targetId: string) {
  return {
    ...paragraph(id, parentId, ''),
    content: [...plain('see '), { type: 'mention' as const, targetId }],
  };
}

describe('the month view', () => {
  it('holds the weeks whose Thursday is in the month, newest first, with a line per day', () => {
    const t = openTestWorkspace();
    // Thursday 26 Nov: November. Thursday 3 Dec: December, though it starts in November.
    setUpWeek(t.ws.db, { weekStart: '2026-11-23' });
    const early = setUpWeek(t.ws.db, { weekStart: '2026-11-30' }).week;
    const week = setUpWeek(t.ws.db, { weekStart: '2026-12-14' }, { now: MON }).week;
    // Thursday 31 Dec: still December; the next week is January's.
    setUpWeek(t.ws.db, { weekStart: '2026-12-28' });
    setUpWeek(t.ws.db, { weekStart: '2027-01-04' });
    const days = daysOf(t.ws, week.id);
    const own = randomUUID();
    const scales = randomUUID();
    t.apply(
      [
        paragraph(own, week.id, 'Finish the course', nextKey()),
        paragraph(scales, days['2026-12-14']!, 'Practised scales'),
        paragraph(randomUUID(), scales, 'Both hands'),
        paragraph(randomUUID(), days['2026-12-14']!, '   '),
        paragraph(randomUUID(), days['2026-12-14']!, 'Called home'),
      ],
      { rootId: week.id, now: MON },
    );
    // A page edited on Tuesday.
    createPage(t.ws.db, { parentId: t.ws.rootId, title: 'Notes' }, { now: TUE });

    const view = monthView(t.ws.db, { month: '2026-12' });
    expect(view.weeks.map((w) => w.weekStart)).toEqual(['2026-12-28', '2026-12-14', '2026-11-30']);
    const shown = view.weeks[1]!;
    expect(shown.id).toBe(week.id);
    expect(shown.items.map((row) => row.id)).toContain(own);
    expect(shown.items.every((row) => row.type !== 'journalDay')).toBe(true);
    const monday = shown.days.find((d) => d.date === '2026-12-14')!;
    expect(monday.summary).toEqual(['Practised scales', 'Called home']);
    // Every block written that day, nested ones too; blank lines are not writing.
    expect(monday.blocks).toBe(3);
    expect(shown.days.find((d) => d.date === '2026-12-15')).toMatchObject({ blocks: 0, pages: 1 });
    expect(view.weeks[2]!.id).toBe(early.id);
    expect(monthView(t.ws.db, { month: '2027-02' }).weeks).toEqual([]);
    expect(() => monthView(t.ws.db, { month: '2026-13' })).toThrow(/not valid/);
  });
});

describe('the year view', () => {
  it('counts writing per day, week and month, with the year of each week’s Thursday', () => {
    const t = openTestWorkspace();
    // Thursday 1 Jan 2026: the week of 29 Dec 2025 is 2026's first.
    const first = setUpWeek(t.ws.db, { weekStart: '2025-12-29' }).week;
    const week = setUpWeek(t.ws.db, { weekStart: '2026-12-14' }).week;
    setUpWeek(t.ws.db, { weekStart: '2025-12-22' });
    const music = createTopic(t.ws.db, { name: 'Music' });
    const days = daysOf(t.ws, week.id);
    t.apply(
      [
        paragraph(randomUUID(), week.id, 'Big item'),
        tagged(randomUUID(), days['2026-12-14']!, 'Piano', [music.id]),
        paragraph(randomUUID(), days['2026-12-14']!, 'Reading'),
        paragraph(randomUUID(), days['2026-12-16']!, 'Walk'),
      ],
      { rootId: week.id, now: MON },
    );
    t.apply([paragraph(randomUUID(), daysOf(t.ws, first.id)['2025-12-31']!, 'New year’s eve')], {
      rootId: first.id,
    });
    createPage(t.ws.db, { parentId: t.ws.rootId, title: 'Notes' }, { now: TUE });

    const view = yearView(t.ws.db, { year: 2026 });
    expect(view.weeks.map((w) => w.weekStart)).toEqual(['2025-12-29', '2026-12-14']);
    expect(view.weeks[1]).toMatchObject({ id: week.id, blocks: 4 });
    expect(view.days).toEqual([
      { date: '2025-12-31', blocks: 1, pages: 0 },
      { date: '2026-12-14', blocks: 2, pages: 0 },
      { date: '2026-12-15', blocks: 0, pages: 1 },
      { date: '2026-12-16', blocks: 1, pages: 0 },
    ]);
    expect(view.months[0]).toMatchObject({ month: '2026-01', weeks: 1, blocks: 1 });
    expect(view.months[11]).toMatchObject({ month: '2026-12', weeks: 1, blocks: 4, pages: 1 });
    expect(view.stats).toEqual({ weeksWritten: 2, blocks: 5, pagesEdited: 1, topicsUsed: 1 });
    expect(yearView(t.ws.db, { year: 2025 }).weeks.map((w) => w.weekStart)).toEqual(['2025-12-22']);
  });
});

const ALL: TopicViewInput['sources'] = [...TOPIC_SOURCES];
const items = (view: { weeks: { items: TopicItem[] }[] }) => view.weeks.flatMap((w) => w.items);
const blockIds = (view: { weeks: { items: TopicItem[] }[] }) =>
  items(view).flatMap((item) => (item.kind === 'block' ? [item.id] : []));

describe('the topic view', () => {
  function seed() {
    const t = openTestWorkspace();
    const music = createTopic(t.ws.db, { name: 'Music' });
    const piano = createTopic(t.ws.db, { name: 'Piano', parentId: music.id });
    const week = setUpWeek(t.ws.db, { weekStart: '2026-12-14' }).week;
    const days = daysOf(t.ws, week.id);
    const ids = {
      weekItem: randomUUID(),
      monday: randomUUID(),
      inner: randomUUID(),
      untagged: randomUUID(),
      inPage: randomUUID(),
      mention: randomUUID(),
    };
    t.apply(
      [
        tagged(ids.weekItem, week.id, 'Practice plan', [music.id], nextKey()),
        tagged(ids.monday, days['2026-12-14']!, 'Thirty minutes of piano', [piano.id]),
        // Inside a tagged block: shown once, with the outer one.
        tagged(ids.inner, ids.monday, 'Hands separately', [music.id]),
        paragraph(ids.untagged, days['2026-12-15']!, 'Long call'),
      ],
      { rootId: week.id, now: MON },
    );
    // A tagged page with a sub-page edited on Tuesday, and a tagged block in another page.
    const practice = createPage(
      t.ws.db,
      { parentId: t.ws.rootId, title: 'Piano practice' },
      {
        now: MON,
      },
    ).page.id;
    updatePage(t.ws.db, { id: practice, topics: [piano.id] }, { now: MON });
    const songs = createPage(t.ws.db, { parentId: practice, title: 'Songs' }, { now: TUE }).page.id;
    t.apply([paragraph(randomUUID(), songs, 'Nocturne')], { rootId: songs, now: TUE });
    t.apply([tagged(ids.inPage, t.pageId, 'Left hand rushes', [piano.id])], { now: TUE });
    // Untagged, but mentions the tagged page: counted unless switched off.
    t.apply([mention(ids.mention, days['2026-12-16']!, practice)], { rootId: week.id, now: TUE });
    return { t, music, piano, week, days, ids, practice, songs };
  }

  it('dates each item by where it sits and groups the items by week', () => {
    const { t, music, week, ids, practice, songs } = seed();
    const view = topicView(t.ws.db, { topicId: music.id, subTopics: true, sources: ALL });
    expect(view.topicIds).toHaveLength(2);
    expect(view.weeks.map((w) => w.weekStart)).toEqual(['2026-12-14']);
    expect(view.weeks[0]).toMatchObject({ weekId: week.id });
    const list = items(view);
    // The week's own block first, then by day.
    expect(list[0]).toMatchObject({ kind: 'block', id: ids.weekItem, weekLevel: true });
    const monday = list.find((i) => i.kind === 'block' && i.id === ids.monday)!;
    expect(monday).toMatchObject({ source: 'journal', date: '2026-12-14', weekId: week.id });
    expect(monday.kind === 'block' && monday.rows.map((r) => r.id)).toEqual([
      ids.monday,
      ids.inner,
    ]);
    expect(blockIds(view)).not.toContain(ids.inner);
    expect(blockIds(view)).not.toContain(ids.untagged);
    // A block in a page: the day it was created, with its page.
    expect(list.find((i) => i.kind === 'block' && i.id === ids.inPage)).toMatchObject({
      source: 'blocks',
      date: localDate(new Date(TUE)),
      page: { title: 'Getting started' },
    });
    // Pages through their activity: the tagged page, and its sub-page.
    const activity = list.filter((i) => i.kind === 'activity');
    expect(activity.map((i) => [i.page.title, i.via, i.date])).toEqual(
      expect.arrayContaining([
        ['Piano practice', 'tagged', '2026-12-14'],
        ['Songs', 'sub-page', '2026-12-15'],
      ]),
    );
    const songsRow = activity.find((i) => i.page.id === songs)!;
    expect(songsRow.added).toBeGreaterThan(0);
    expect(songsRow.page.path).toEqual(['Piano practice']);
    // An untagged mention of a tagged page.
    expect(list.find((i) => i.kind === 'block' && i.id === ids.mention)).toMatchObject({
      source: 'mentions',
      date: '2026-12-16',
      mentions: { id: practice, title: 'Piano practice' },
    });
    expect(view.counts).toEqual({ journal: 2, blocks: 1, pages: 2, mentions: 1 });
    expect(view.pageCount).toBe(2);
  });

  it('narrows to this level, a range of days and the sources asked for', () => {
    const { t, music, piano, ids } = seed();
    const level = topicView(t.ws.db, { topicId: music.id, subTopics: false, sources: ALL });
    // Hands separately is tagged Music but sits in a Piano block: at this level it is its own.
    expect(blockIds(level)).toEqual([ids.weekItem, ids.inner]);
    const only = topicView(t.ws.db, { topicId: piano.id, subTopics: false, sources: ALL });
    expect(blockIds(only)).toEqual(expect.arrayContaining([ids.monday, ids.inPage, ids.mention]));

    const tuesday = topicView(t.ws.db, {
      topicId: music.id,
      subTopics: true,
      sources: ALL,
      from: '2026-12-15',
      to: '2026-12-15',
    });
    expect(blockIds(tuesday)).toEqual([ids.inPage]);
    expect(tuesday.counts).toEqual({ journal: 0, blocks: 1, pages: 1, mentions: 0 });

    const journalOnly = topicView(t.ws.db, {
      topicId: music.id,
      subTopics: true,
      sources: ['journal'],
    });
    expect(blockIds(journalOnly)).toEqual([ids.weekItem, ids.monday]);
    // Counts stay for every source, so a switched-off source still shows how many it holds.
    expect(journalOnly.counts.mentions).toBe(1);
  });

  it('leaves out the trash and reads a few weeks at a time', () => {
    const { t, music, ids } = seed();
    trashBlock(t.ws.db, { id: ids.monday });
    const older = setUpWeek(t.ws.db, { weekStart: '2026-11-02' }).week;
    const block = randomUUID();
    t.apply([tagged(block, daysOf(t.ws, older.id)['2026-11-04']!, 'Old lesson', [music.id])], {
      rootId: older.id,
    });
    const input = { topicId: music.id, subTopics: true, sources: ALL, weeks: 1 };
    const first = topicView(t.ws.db, input);
    expect(blockIds(first)).not.toContain(ids.monday);
    expect(first.weeks.map((w) => w.weekStart)).toEqual(['2026-12-14']);
    expect(first.next).toBe('2026-12-14');
    const second = topicView(t.ws.db, { ...input, before: first.next! });
    expect(second.weeks.map((w) => w.weekStart)).toEqual(['2026-11-02']);
    expect(blockIds(second)).toEqual([block]);
    expect(second.next).toBeNull();
    expect(() => topicView(t.ws.db, { ...input, topicId: randomUUID() })).toThrow(/deleted/);
  });
});
