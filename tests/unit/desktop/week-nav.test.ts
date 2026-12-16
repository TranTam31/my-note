// Moving between the Journal's weeks and months (PLAN.md P14.3, ARCHITECTURE.md §14.3): the span
// of weeks one can go to, ‹ › steps, the months of the month button's panel and what it says of a
// week.
import { describe, expect, it } from 'vitest';
import type { BlockRow } from '@mynote/model';
import type { ReadWeek } from '../../../apps/desktop/src/shared/bridge';
import {
  monthOfWeek,
  spanMonths,
  stepMonth,
  stepWeek,
  weekGist,
  weekSpan,
} from '../../../apps/desktop/src/renderer/page/journal/week-nav';

const CURRENT = '2026-12-14';

describe('the span of weeks', () => {
  it('runs from the oldest stored week to the current week', () => {
    expect(weekSpan(['2026-11-30', '2025-06-30', '2026-12-14'], CURRENT)).toEqual({
      first: '2025-06-30',
      last: CURRENT,
    });
  });

  it('is the current week alone when nothing is stored, and reaches a later stored week', () => {
    expect(weekSpan([], CURRENT)).toEqual({ first: CURRENT, last: CURRENT });
    expect(weekSpan(['2026-12-28'], CURRENT)).toEqual({ first: CURRENT, last: '2026-12-28' });
  });
});

describe('‹ › between weeks', () => {
  const span = { first: '2026-11-02', last: CURRENT };

  it('steps a week at a time, across a month boundary', () => {
    expect(stepWeek(span, '2026-12-07', -1)).toBe('2026-11-30');
    expect(stepWeek(span, '2026-11-30', -1)).toBe('2026-11-23');
    expect(stepWeek(span, '2026-11-30', 1)).toBe('2026-12-07');
  });

  it('stops at both ends of the span', () => {
    expect(stepWeek(span, '2026-11-02', -1)).toBeNull();
    expect(stepWeek(span, CURRENT, 1)).toBeNull();
  });

  it('brings a week outside the span back to its nearest end', () => {
    expect(stepWeek(span, '2027-03-01', -1)).toBe(CURRENT);
    expect(stepWeek(span, '2020-01-06', 1)).toBe('2026-11-02');
    expect(stepWeek(span, '2027-03-01', 1)).toBeNull();
  });
});

describe('months of the panel', () => {
  it('belong to a week by its Thursday', () => {
    expect(monthOfWeek('2026-11-30')).toBe('2026-12'); // Thursday 3 Dec
    expect(monthOfWeek('2025-12-29')).toBe('2026-01'); // Thursday 1 Jan
  });

  it('are listed newest first with their weeks inside the span, newest first', () => {
    const months = spanMonths({ first: '2026-11-16', last: CURRENT });
    expect(months.map((m) => m.key)).toEqual(['2026-12', '2026-11']);
    expect(months[0]).toMatchObject({
      year: 2026,
      month: 12,
      weeks: ['2026-12-14', '2026-12-07', '2026-11-30'],
    });
    // November's weeks before the span (2 and 9 Nov) are left out.
    expect(months[1]!.weeks).toEqual(['2026-11-23', '2026-11-16']);
  });

  it('run across a year', () => {
    const months = spanMonths({ first: '2025-12-01', last: '2026-01-26' });
    expect(months.map((m) => m.key)).toEqual(['2026-01', '2025-12']);
    expect(months[0]!.weeks).toContain('2025-12-29');
  });
});

describe('‹ › between months', () => {
  const keys = ['2026-12', '2026-11', '2026-10'];

  it('steps a month at a time and stops at both ends', () => {
    expect(stepMonth(keys, '2026-11', -1)).toBe('2026-10');
    expect(stepMonth(keys, '2026-11', 1)).toBe('2026-12');
    expect(stepMonth(keys, '2026-10', -1)).toBeNull();
    expect(stepMonth(keys, '2026-12', 1)).toBeNull();
    expect(stepMonth([], '2026-12', 1)).toBeNull();
  });

  it('brings a month outside the list back to its nearest end', () => {
    expect(stepMonth(keys, '2027-05', -1)).toBe('2026-12');
    expect(stepMonth(keys, '2020-01', 1)).toBe('2026-10');
  });
});

describe("a week's gist", () => {
  const row = (id: string, parentId: string, sortKey: string, text: string): BlockRow =>
    ({
      id,
      parentId,
      sortKey,
      type: 'paragraph',
      props: {},
      content: text ? [{ type: 'text', text, styles: {} }] : [],
    }) as unknown as BlockRow;
  const week = (items: BlockRow[], days: ReadWeek['days']): ReadWeek => ({
    id: 'w',
    weekStart: CURRENT,
    items,
    days,
  });
  const day = (summary: string[], blocks: number) => ({
    id: `d${blocks}`,
    date: CURRENT,
    summary,
    blocks,
    pages: 0,
  });

  it("starts with the week's own first line, then counts every block written", () => {
    const gist = weekGist(
      week(
        [row('b', 'w', 'a1', 'Second'), row('a', 'w', 'a0', ''), row('c', 'w', 'a0V', 'First')],
        [day(['On Monday'], 3)],
      ),
    );
    expect(gist).toEqual({ first: 'First', blocks: 5 });
  });

  it("falls back on the days' first line, and shortens a long one", () => {
    expect(weekGist(week([], [day([], 0), day(['  - went   out '], 2)]))).toEqual({
      first: '- went out',
      blocks: 2,
    });
    const long = 'x'.repeat(200);
    expect(weekGist(week([], [day([long], 1)])).first).toHaveLength(120);
  });

  it('is empty for a week with nothing written', () => {
    expect(weekGist(week([row('a', 'w', 'a0', '')], [day([], 0)]))).toEqual({
      first: '',
      blocks: 0,
    });
  });
});
