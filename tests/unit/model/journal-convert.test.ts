// Planning a Notion journal's conversion (PLAN.md P14.8, ARCHITECTURE.md §14.3): how a day cell
// becomes paragraphs, how rows are dated, and what is reported. The store's tests cover writing.
import {
  cellParagraphs,
  planJournalConversion,
  richTextToPlain,
  splitLines,
  type BlockRow,
  type Inline,
  type TextInline,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const text = (value: string, styles = {}): TextInline => ({ type: 'text', text: value, styles });

let n = 0;
const nextId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const key = (i: number) => `a${i}`;

/** A tiny tree builder: rows with parents and sort keys in order. */
function tree() {
  const rows: BlockRow[] = [];
  const add = (type: string, parentId: string | null, props: unknown, content: unknown) => {
    const siblings = rows.filter((r) => r.parentId === parentId).length;
    const row = { id: nextId(), type, parentId, sortKey: key(siblings), props, content };
    rows.push(row);
    return row.id;
  };
  const root = add('page', null, { title: 'Journal' }, null);
  const table = (parentId: string, cells: [string, string][]) =>
    add(
      'table',
      parentId,
      {},
      {
        columns: [{ id: nextId() }, { id: nextId() }],
        rows: cells.map(([label, body]) => ({
          id: nextId(),
          cells: [
            { id: nextId(), content: label ? [text(label)] : [] },
            { id: nextId(), content: body ? [text(body)] : [] },
          ],
        })),
      },
    );
  const month = (parentId: string, label: string) => {
    const toggle = add('toggleListItem', parentId, {}, [text(label)]);
    return add('database', toggle, { title: '' }, null);
  };
  const week = (database: string, title: string, cells?: [string, string][]) => {
    const page = add('page', database, { title }, null);
    if (cells) table(page, cells);
    return page;
  };
  return { rows, root, add, month, week, table };
}

describe('day cells', () => {
  it('cuts at line breaks only, a link included, and keeps every character', () => {
    const content: Inline[] = [
      text('- one\nstill one '),
      { type: 'link', href: 'https://lessons.example/', content: [text('a\nb', { bold: true })] },
      text('\n- two'),
    ];
    expect(splitLines(content).map(richTextToPlain)).toEqual([
      '- one',
      'still one a',
      'b',
      '- two',
    ]);
    const paragraphs = cellParagraphs(content);
    expect(paragraphs.map(richTextToPlain)).toEqual(['- one\nstill one a\nb', '- two']);
    expect(paragraphs.map(richTextToPlain).join('\n')).toBe(richTextToPlain(content));
    // The link keeps its address on both sides of the cut.
    expect(paragraphs[0]!.filter((i) => i.type === 'link')).toHaveLength(2);
  });

  it('starts a paragraph at the first line even without a dash', () => {
    expect(cellParagraphs([text('Năm mới\n- Đi chơi\n\n- Về')]).map(richTextToPlain)).toEqual([
      'Năm mới',
      '- Đi chơi\n',
      '- Về',
    ]);
  });
});

describe('dating rows', () => {
  it('reads bare days across a month end and a table longer than a week', () => {
    const t = tree();
    const november = t.month(t.root, 'Tháng 11');
    t.week(november, 'Tuần 5', [
      ['30/11', '- a'],
      ['1/12', '- b'],
      ['2', '- c'],
      ['3', ''],
      ['4', ''],
      ['5', ''],
      ['6', ''],
      ['7', '- d'],
    ]);
    const plan = planJournalConversion({ rootId: t.root, rows: t.rows, today: '2026-12-31' });
    const dates = plan.weeks.flatMap((w) => w.days.map((d) => d.date));
    expect(dates).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-07']);
    expect(plan.weeks.map((w) => w.weekStart)).toEqual(['2026-11-30', '2026-12-07']);
    // Months outside a year page, with no year page at all: this year.
    expect(plan.notices.find((x) => x.kind === 'year')!.message).toContain(
      'read as 2026, this year',
    );
  });

  it('reports writing dated after today', () => {
    const t = tree();
    const december = t.month(t.root, 'Tháng 12');
    t.week(december, 'Tuần 4', [['23', '- later']]);
    const plan = planJournalConversion({ rootId: t.root, rows: t.rows, today: '2026-12-16' });
    expect(plan.notices.filter((x) => x.kind === 'future').map((x) => x.weekStart)).toEqual([
      '2026-12-21',
    ]);
  });

  it('dates a table with no date at all like a page without a table', () => {
    const t = tree();
    const june = t.month(t.root, 'Month 6');
    t.week(june, 'Tuần 1', [['1/6', '- first']]);
    t.week(june, 'Tuần 2', [
      ['', '- no date'],
      ['', ''],
    ]);
    const plan = planJournalConversion({ rootId: t.root, rows: t.rows, today: '2026-12-31' });
    expect(plan.weeks.flatMap((w) => w.days.map((d) => d.date))).toEqual([
      '2026-06-01',
      '2026-06-08',
    ]);
    expect(plan.notices.map((x) => x.kind)).toContain('no-table');
    expect(plan.notices.map((x) => x.kind)).toContain('no-label');
  });

  it('accounts for every character: placed, or repeated', () => {
    const t = tree();
    const may = t.month(t.root, 'Tháng 5');
    t.week(may, 'Tuần 1', [
      ['4/5\nvui', '- a'],
      ['5/5', '- b'],
    ]);
    t.week(may, 'Tuần 2', [
      ['4/5\nvui', '- a'],
      ['5/5', '- b'],
    ]);
    const plan = planJournalConversion({ rootId: t.root, rows: t.rows, today: '2026-12-31' });
    expect(plan.stats).toMatchObject({ placedChars: 9, repeatedChars: 9, days: 2 });
    expect(plan.notices.filter((x) => x.kind === 'copy')).toHaveLength(1);
  });
});
