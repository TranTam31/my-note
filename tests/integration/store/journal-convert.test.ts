// Converting a Notion journal into the Journal (PLAN.md P14.8, ARCHITECTURE.md §14.3): previewed
// without writing; written in one transaction that copies (the source stays as it was), merges a
// week cut by the year's end, takes a copied week page once, points mentions to the Journal's
// copies, keeps what an existing week holds, and refuses a second run or a changed source.
import { randomUUID } from 'node:crypto';
import { richTextToPlain, type Inline } from '@mynote/model';
import {
  convertJournal,
  findJournal,
  findWeek,
  loadTree,
  previewJournalConversion,
  setUpWeek,
  updatePage,
  writeImport,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { notionJournal } from '../../helpers/notion-journal';
import { openTestWorkspace, paragraph } from '../../helpers/workspace';

const TODAY = '2026-01-26';

function seed(ws: Workspace) {
  const journal = notionJournal();
  writeImport(ws.db, {
    runId: randomUUID(),
    source: 'notion-html',
    name: 'Export.zip',
    parentId: ws.rootId,
    roots: [journal.root],
    origins: [],
    report: {},
  });
  return journal.ids;
}

interface Row {
  id: string;
  type: string;
  content: unknown;
  props: Record<string, unknown>;
}

function childrenOf(ws: Workspace, parentId: string): Row[] {
  return ws.sqlite
    .prepare<[string], { id: string; type: string; content: string | null; props: string }>(
      `SELECT id, type, content, props FROM blocks
       WHERE parent_id = ? AND deleted_at IS NULL ORDER BY sort_key, id`,
    )
    .all(parentId)
    .map((r) => ({
      id: r.id,
      type: r.type,
      content: r.content === null ? null : (JSON.parse(r.content) as unknown),
      props: JSON.parse(r.props) as Record<string, unknown>,
    }));
}

const textOf = (row: Row) =>
  Array.isArray(row.content) ? richTextToPlain(row.content as Inline[]) : '';

/** The blocks of a day, as text (italic notes marked with underscores). */
function day(ws: Workspace, date: string): string[] {
  const week = findWeek(ws.db, weekStartOf(date))!;
  const dayRow = childrenOf(ws, week.id).find(
    (r) => r.type === 'journalDay' && r.props.date === date,
  )!;
  return childrenOf(ws, dayRow.id).map((row) => {
    const content = (row.content ?? []) as Inline[];
    const italic = content.length > 0 && content.every((i) => i.type !== 'text' || i.styles.italic);
    return italic ? `_${textOf(row)}_` : textOf(row);
  });
}

function weekItems(ws: Workspace, weekStart: string): Row[] {
  return childrenOf(ws, findWeek(ws.db, weekStart)!.id).filter((r) => r.type !== 'journalDay');
}

function weekStartOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

describe('converting a Notion journal (P14.8)', () => {
  it('previews every guess without writing', () => {
    const { ws } = openTestWorkspace();
    const ids = seed(ws);
    const before = ws.sqlite.prepare('SELECT count(*) AS n FROM blocks').get() as { n: number };
    const preview = previewJournalConversion(ws.db, { rootId: ids.root, today: TODAY });

    expect(preview.title).toBe('Nhật ký');
    expect(preview.weeks.map((w) => [w.weekStart, w.title ?? '', w.days])).toEqual([
      ['2025-12-29', '', 5],
      ['2026-01-05', 'bận', 0],
      ['2026-01-12', '', 4],
    ]);
    const kinds = (kind: string) => preview.notices.filter((n) => n.kind === kind);
    expect(kinds('year')[0]!.message).toContain('read as 2026, the year after 2025');
    // The slip ("8/11" in January) and the row without a date are placed by their place.
    expect(kinds('label').map((n) => n.date)).toEqual(['2026-01-14']);
    expect(kinds('no-label').map((n) => n.date)).toEqual(['2026-01-16']);
    expect(kinds('no-table')).toMatchObject([
      { sourceId: ids.januaryWeek2, weekStart: '2026-01-05', choice: 'weekStart' },
    ]);
    expect(kinds('copy')).toMatchObject([{ sourceId: ids.januaryWeek4, weekStart: '2025-12-29' }]);
    expect(kinds('only-in-copy')[0]!.message).toContain('Chỉ ở bản sao');
    expect(kinds('date-heading')).toMatchObject([
      { blockId: ids.datedHeading, date: '2025-12-30', choice: 'intoDay' },
    ]);
    expect(kinds('two-places').map((n) => n.date)).toEqual(['2026-01-01']);
    expect(kinds('merged').map((n) => n.weekStart)).toEqual(['2025-12-29']);
    expect(kinds('left').map((n) => n.sourceId)).toEqual([ids.stray]);
    expect(kinds('future')).toEqual([]);
    expect(preview.convertedAt).toBeUndefined();
    expect(ws.sqlite.prepare('SELECT count(*) AS n FROM blocks').get()).toEqual(before);
  });

  it('writes weeks and days, keeps the source and refuses a second run', () => {
    const { ws } = openTestWorkspace();
    const ids = seed(ws);
    const source = loadTree(ws.db, ids.root).rows;
    const history = () => ws.sqlite.prepare('SELECT count(*) AS n FROM block_history').get();
    const historyBefore = history();
    const preview = previewJournalConversion(ws.db, { rootId: ids.root, today: TODAY });
    const result = convertJournal(ws.db, {
      rootId: ids.root,
      today: TODAY,
      sourceHash: preview.sourceHash,
    });
    expect(result).toMatchObject({ weeks: 3, createdWeeks: 3, days: 9 });

    // Each "- " line is a paragraph with its dash; other lines join the one above; the note
    // after the date comes first, in italics. The week cut by the year's end is one week.
    expect(day(ws, '2025-12-29')).toEqual(['_mệt_', '- Sáng đi làm', '- Chiều họp\nnối dòng trên']);
    expect(day(ws, '2026-01-01')).toEqual(['- Đêm giao thừa', '- Năm mới']);
    expect(day(ws, '2026-01-14')).toEqual(['- Ghi nhầm ngày']);
    expect(day(ws, '2026-01-16')).toEqual(['- Không có ngày']);
    // A day without writing keeps one empty block, as a week set up by hand.
    expect(day(ws, '2025-12-30')).toEqual(['']);

    // The week's own blocks: the heading beside each table, once, and the block only the copy has.
    const items = weekItems(ws, '2025-12-29');
    expect(items.map(textOf)).toEqual(['Suy ngẫm 30/12', 'Chuyện đi làm', 'Chỉ ở bản sao']);
    expect(childrenOf(ws, items[1]!.id).map(textOf)).toEqual(['Đi làm là học.']);
    expect(weekItems(ws, '2026-01-05').map(textOf)).toEqual(['Cả tuần bận.', 'Không kịp viết.']);
    expect(findWeek(ws.db, '2026-01-05')!.props).toEqual({ weekStart: '2026-01-05', title: 'bận' });

    // The mention of the heading points to its copy in the Journal, not to the source.
    const friday = childrenOf(
      ws,
      childrenOf(ws, findWeek(ws.db, '2025-12-29')!.id).find((r) => r.props.date === '2026-01-02')!
        .id,
    );
    expect(friday[1]!.content).toEqual([
      { type: 'text', text: '- Ngẫm thêm - ', styles: {} },
      { type: 'mention', targetId: items[1]!.id },
    ]);

    // Weeks are in date order in the Journal, and the source did not change at all.
    expect(childrenOf(ws, findJournal(ws.db)!).map((w) => w.props.weekStart)).toEqual([
      '2025-12-29',
      '2026-01-05',
      '2026-01-12',
    ]);
    expect(loadTree(ws.db, ids.root).rows).toEqual(source);
    expect(history()).toEqual(historyBefore);

    // Converting again would copy everything twice: refused, and the preview says when it ran.
    expect(previewJournalConversion(ws.db, { rootId: ids.root, today: TODAY }).convertedAt).toEqual(
      expect.any(Number),
    );
    expect(() =>
      convertJournal(ws.db, { rootId: ids.root, today: TODAY, sourceHash: preview.sourceHash }),
    ).toThrow(/converted into the Journal before/);
  });

  it('follows the review: a week for a page, a heading into its day', () => {
    const { ws } = openTestWorkspace();
    const ids = seed(ws);
    const choices = {
      weekStarts: { [ids.januaryWeek2]: '2026-01-19' },
      intoDay: { [ids.datedHeading]: '2025-12-30' },
    };
    const preview = previewJournalConversion(ws.db, { rootId: ids.root, today: TODAY, choices });
    expect(preview.weeks.map((w) => w.weekStart)).toEqual([
      '2025-12-29',
      '2026-01-12',
      '2026-01-19',
    ]);
    convertJournal(ws.db, {
      rootId: ids.root,
      today: TODAY,
      choices,
      sourceHash: preview.sourceHash,
    });
    expect(day(ws, '2025-12-30')).toEqual(['Suy ngẫm 30/12']);
    expect(weekItems(ws, '2025-12-29').map(textOf)).toEqual(['Chuyện đi làm', 'Chỉ ở bản sao']);
    expect(weekItems(ws, '2026-01-19').map(textOf)).toEqual(['Cả tuần bận.', 'Không kịp viết.']);
    expect(findWeek(ws.db, '2026-01-05')).toBeUndefined();
  });

  it('keeps what a week already holds: the new lines go first in each day', () => {
    const { ws, apply } = openTestWorkspace();
    const ids = seed(ws);
    const { week } = setUpWeek(ws.db, { weekStart: '2026-01-12' });
    const monday = childrenOf(ws, week.id).find((r) => r.props.date === '2026-01-12')!;
    const own = childrenOf(ws, week.id)[0]!;
    const typed = randomUUID();
    apply([paragraph(typed, monday.id, 'Viết trong MyNote', 'b0')], { rootId: week.id });
    const before = childrenOf(ws, monday.id).map((r) => r.id);

    const preview = previewJournalConversion(ws.db, { rootId: ids.root, today: TODAY });
    expect(preview.weeks.find((w) => w.weekStart === '2026-01-12')!.existing).toBe(true);
    const result = convertJournal(ws.db, {
      rootId: ids.root,
      today: TODAY,
      sourceHash: preview.sourceHash,
    });
    expect(result.createdWeeks).toBe(2);
    expect(day(ws, '2026-01-12')).toEqual(['- Thứ hai', '', 'Viết trong MyNote']);
    expect(
      childrenOf(ws, monday.id)
        .slice(1)
        .map((r) => r.id),
    ).toEqual(before);
    expect(findWeek(ws.db, '2026-01-12')!.id).toBe(week.id);
    expect(childrenOf(ws, week.id)[0]!.id).toBe(own.id);
  });

  it('refuses when the source changed since the review, writing nothing', () => {
    const { ws } = openTestWorkspace();
    const ids = seed(ws);
    const preview = previewJournalConversion(ws.db, { rootId: ids.root, today: TODAY });
    updatePage(ws.db, { id: ids.januaryWeek3, title: 'Tuần 3 - đổi' });
    const count = () => ws.sqlite.prepare('SELECT count(*) AS n FROM blocks').get();
    const before = count();
    expect(() =>
      convertJournal(ws.db, { rootId: ids.root, today: TODAY, sourceHash: preview.sourceHash }),
    ).toThrow(/changed since it was reviewed/);
    expect(count()).toEqual(before);
    expect(
      previewJournalConversion(ws.db, { rootId: ids.root, today: TODAY }).convertedAt,
    ).toBeUndefined();
  });

  it('converts only a page outside the Journal', () => {
    const { ws, pageId } = openTestWorkspace();
    const journalId = findJournal(ws.db)!;
    expect(() => previewJournalConversion(ws.db, { rootId: journalId, today: TODAY })).toThrow(
      /Only a page/,
    );
    expect(previewJournalConversion(ws.db, { rootId: pageId, today: TODAY }).weeks).toEqual([]);
  });
});
