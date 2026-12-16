// The Journal in the model (PLAN.md P14.2, ARCHITECTURE.md §14.3): calendar rules, block types,
// containment and codecs.
import {
  addDays,
  addMonths,
  allowsChild,
  blockTypes,
  daysBetween,
  inWeek,
  isIsoDate,
  isMonthKey,
  monthWeekStarts,
  shortDayLabel,
  yearWeekStarts,
  isoWeek,
  isWeekStart,
  localDate,
  weekDays,
  weekLabel,
  weekMonth,
  weekRange,
  weekStartOf,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const def = (type: string) => blockTypes.get(type)!;

describe('week ranges under a month heading', () => {
  it('name the days without the year, both months when the week spans two', () => {
    expect(weekRange('2026-12-14')).toBe('14 – 20 Dec');
    expect(weekRange('2026-11-30')).toBe('30 Nov – 6 Dec');
    expect(weekRange('2025-12-29')).toBe('29 Dec – 4 Jan');
  });
});

describe('calendar dates', () => {
  it('accepts real calendar days only', () => {
    for (const ok of ['2026-12-14', '2024-02-29', '2000-02-29', '1000-01-01'])
      expect(isIsoDate(ok), ok).toBe(true);
    for (const bad of [
      '0001-01-01',
      '2025-02-29',
      '1900-02-29',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '2026-1-5',
      '2026-12-14T00:00',
      '',
      20261214,
      null,
    ])
      expect(isIsoDate(bad), String(bad)).toBe(false);
  });

  it('counts days across months, years and leap days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365);
    expect(daysBetween('2027-01-01', '2026-12-25')).toBe(-7);
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
  });

  it('reads the local day of an instant, whatever the time zone offset', () => {
    expect(localDate(new Date(2026, 11, 15, 0, 0, 1))).toBe('2026-12-15');
    expect(localDate(new Date(2026, 11, 15, 23, 59, 59))).toBe('2026-12-15');
    // A day where clocks move (spring forward in many zones) is still one day long here.
    expect(localDate(new Date(2026, 2, 29, 12))).toBe('2026-03-29');
  });
});

describe('weeks', () => {
  it('start on Monday and hold seven days', () => {
    expect(weekStartOf('2026-12-15')).toBe('2026-12-14');
    expect(weekStartOf('2026-12-14')).toBe('2026-12-14');
    expect(weekStartOf('2026-12-20')).toBe('2026-12-14');
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28');
    expect(weekDays('2026-12-28')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    expect(isWeekStart('2026-12-14')).toBe(true);
    expect(isWeekStart('2026-12-15')).toBe(false);
    expect(isWeekStart('2026-02-30')).toBe(false);
    expect(inWeek('2026-12-14', '2026-12-20')).toBe(true);
    expect(inWeek('2026-12-14', '2026-12-21')).toBe(false);
    expect(inWeek('2026-12-14', '2026-12-13')).toBe(false);
  });

  it('belong to the month and the year of their Thursday, never split', () => {
    // 26 Jan – 1 Feb 2026: Thursday 29 Jan.
    expect(weekMonth('2026-01-26')).toEqual({ year: 2026, month: 1 });
    // 29 Dec 2025 – 4 Jan 2026: Thursday 1 Jan.
    expect(weekMonth('2025-12-29')).toEqual({ year: 2026, month: 1 });
    // 27 Apr – 3 May 2026: Thursday 30 Apr.
    expect(weekMonth('2026-04-27')).toEqual({ year: 2026, month: 4 });
    // 28 Sep – 4 Oct 2026: Thursday 1 Oct.
    expect(weekMonth('2026-09-28')).toEqual({ year: 2026, month: 10 });
  });

  it('are numbered as ISO weeks', () => {
    expect(isoWeek('2026-12-14')).toEqual({ year: 2026, week: 51 });
    expect(isoWeek('2025-12-29')).toEqual({ year: 2026, week: 1 });
    expect(isoWeek('2021-01-03')).toEqual({ year: 2020, week: 53 });
    expect(isoWeek('2026-12-28')).toEqual({ year: 2026, week: 53 });
    expect(isoWeek('2027-01-04')).toEqual({ year: 2027, week: 1 });
  });

  it('have a computed heading', () => {
    expect(weekLabel('2026-12-14')).toBe('Week 51 · 14–20 Dec 2026');
    expect(weekLabel('2026-01-26')).toBe('Week 5 · 26 Jan – 1 Feb 2026');
    expect(weekLabel('2025-12-29')).toBe('Week 1 · 29 Dec 2025 – 4 Jan 2026');
  });
});

describe('months and years of weeks (P14.7)', () => {
  it('read and step through months written YYYY-MM', () => {
    expect(isMonthKey('2026-12')).toBe(true);
    for (const bad of ['2026-13', '2026-00', '2026-1', '26-12', 2026, '0999-01']) {
      expect(isMonthKey(bad)).toBe(false);
    }
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-05', -17)).toBe('2024-12');
  });

  it('hold the weeks whose Thursday falls in them', () => {
    // December 2026: Thursday 3 Dec (week of 30 Nov) to Thursday 31 Dec (week of 28 Dec).
    expect(monthWeekStarts('2026-12')).toEqual({ first: '2026-11-30', last: '2026-12-28' });
    // February 2026 starts on a Sunday: its first Thursday is 5 Feb.
    expect(monthWeekStarts('2026-02')).toEqual({ first: '2026-02-02', last: '2026-02-23' });
    // 2026 begins with the week of 29 Dec 2025 (Thursday 1 Jan) and has 53 weeks.
    expect(yearWeekStarts(2026)).toEqual({ first: '2025-12-29', last: '2026-12-28' });
    expect(yearWeekStarts(2027)).toEqual({ first: '2027-01-04', last: '2027-12-27' });
    for (const year of [2024, 2025, 2026, 2027]) {
      const { first, last } = yearWeekStarts(year);
      expect(isoWeek(first)).toEqual({ year, week: 1 });
      expect(isoWeek(addDays(last, 7)).week).toBe(1);
    }
    expect(shortDayLabel('2026-12-14')).toBe('Mon 14');
  });
});

describe('Journal block types', () => {
  it('nest as Journal → weeks → days, under the workspace root only', () => {
    expect(allowsChild(def('workspace'), def('journal'))).toBe(true);
    for (const parent of ['page', 'paragraph', 'toggleListItem', 'column', 'journalWeek'])
      expect(allowsChild(def(parent), def('journal')), parent).toBe(false);

    expect(allowsChild(def('journal'), def('journalWeek'))).toBe(true);
    for (const child of ['paragraph', 'page', 'database', 'journalDay', 'journal'])
      expect(allowsChild(def('journal'), def(child)), child).toBe(false);
    for (const parent of ['workspace', 'page', 'paragraph', 'journalDay', 'journalWeek'])
      expect(allowsChild(def(parent), def('journalWeek')), parent).toBe(false);

    expect(allowsChild(def('journalWeek'), def('journalDay'))).toBe(true);
    for (const parent of ['page', 'paragraph', 'journal', 'journalDay', 'column'])
      expect(allowsChild(def(parent), def('journalDay')), parent).toBe(false);
  });

  it('weeks and days hold ordinary blocks, never pages or databases', () => {
    for (const parent of ['journalWeek', 'journalDay']) {
      for (const child of [
        'paragraph',
        'toggleListItem',
        'callout',
        'image',
        'table',
        'columnList',
      ])
        expect(allowsChild(def(parent), def(child)), `${parent} ${child}`).toBe(true);
      for (const child of ['page', 'database'])
        expect(allowsChild(def(parent), def(child)), `${parent} ${child}`).toBe(false);
    }
  });

  it('the workspace root still holds pages, and nothing else', () => {
    expect(allowsChild(def('workspace'), def('page'))).toBe(true);
    expect(allowsChild(def('workspace'), def('paragraph'))).toBe(false);
    expect(allowsChild(def('workspace'), def('column'))).toBe(false);
  });

  it('a week starts on a Monday; a day is a real date', () => {
    const week = def('journalWeek').props;
    expect(week.safeParse({ weekStart: '2026-12-14' }).success).toBe(true);
    expect(week.safeParse({ weekStart: '2026-12-14', title: 'Exams' }).success).toBe(true);
    expect(week.safeParse({ weekStart: '2026-12-15' }).success).toBe(false);
    expect(week.safeParse({ weekStart: '2026-12-14', title: '' }).success).toBe(false);
    expect(week.safeParse({ weekStart: '2026-12-14', extra: 1 }).success).toBe(false);
    const day = def('journalDay').props;
    expect(day.safeParse({ date: '2026-12-15' }).success).toBe(true);
    expect(day.safeParse({ date: '2026-02-30' }).success).toBe(false);
    expect(day.safeParse({}).success).toBe(false);
    expect(def('journal').props.safeParse({}).success).toBe(true);
  });

  it('a day round-trips through the editor codec', () => {
    const codec = def('journalDay').editor!;
    const decoded = codec.decode({ props: { date: '2026-12-15' }, content: null });
    expect(decoded).toEqual({ props: { date: '2026-12-15' }, content: undefined });
    const block = { id: 'd', type: 'journalDay', props: decoded.props, content: undefined };
    expect(codec.encode({ ...block, children: [] }, null)).toEqual({
      props: { date: '2026-12-15' },
      content: null,
    });
  });

  it('exports a week as Markdown headings', () => {
    const week = def('journalWeek');
    const day = def('journalDay');
    const dayText = day.markdown({ props: { date: '2026-12-15' }, content: null }, '- practised');
    expect(dayText).toBe('### Tue 15 Dec 2026\n\n- practised');
    expect(
      week.markdown({ props: { weekStart: '2026-12-14', title: 'Exams' }, content: null }, dayText),
    ).toBe(`## Week 51 · 14–20 Dec 2026 — Exams\n\n${dayText}`);
    expect(week.text({ props: { weekStart: '2026-12-14', title: 'Exams' }, content: null })).toBe(
      'Exams',
    );
  });
});
