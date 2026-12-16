// Moving between the Journal's weeks and months (§14.3; design/journal.html, "Choose a week"):
// the weeks view shows one week at a time, reached with ‹ › or from the month button's panel. Kept
// apart from React so the rules are unit-tested.
import {
  addDays,
  addMonths,
  monthKey,
  monthWeekStarts,
  richTextToPlain,
  weekMonth,
  type BlockRow,
  type Inline,
} from '@mynote/model';
import type { ReadWeek } from '../../../shared/bridge';

/**
 * The weeks one can go to: from the oldest stored week to the newest stored week or the current
 * week, whichever is later. Mondays, both ends included.
 */
export interface WeekSpan {
  first: string;
  last: string;
}

export function weekSpan(stored: readonly string[], current: string): WeekSpan {
  let first = current;
  let last = current;
  for (const weekStart of stored) {
    if (weekStart < first) first = weekStart;
    if (weekStart > last) last = weekStart;
  }
  return { first, last };
}

/** The week `step` weeks from `weekStart`, or null when that leaves the span. */
export function stepWeek(span: WeekSpan, weekStart: string, step: number): string | null {
  return clampedStep(addDays(weekStart, 7 * step), weekStart, step, span.first, span.last);
}

/** The month a week belongs to (the month of its Thursday), as a month key. */
export function monthOfWeek(weekStart: string): string {
  const { year, month } = weekMonth(weekStart);
  return monthKey(year, month);
}

export interface SpanMonth {
  /** `YYYY-MM`. */
  key: string;
  year: number;
  month: number;
  /** The month's weeks inside the span, newest first. */
  weeks: string[];
}

/** Every month of the span with its weeks, newest first. */
export function spanMonths(span: WeekSpan): SpanMonth[] {
  const out: SpanMonth[] = [];
  const oldest = monthOfWeek(span.first);
  for (let key = monthOfWeek(span.last); key >= oldest; key = addMonths(key, -1)) {
    const { first, last } = monthWeekStarts(key);
    const weeks: string[] = [];
    for (let w = last; w >= first; w = addDays(w, -7)) {
      if (w >= span.first && w <= span.last) weeks.push(w);
    }
    out.push({
      key,
      year: Number(key.slice(0, 4)),
      month: Number(key.slice(5, 7)),
      weeks,
    });
  }
  return out;
}

/** The month `step` months from `key` inside the list of months (newest first), or null. */
export function stepMonth(months: readonly string[], key: string, step: number): string | null {
  if (months.length === 0) return null;
  const oldest = months.at(-1)!;
  const newest = months[0]!;
  return clampedStep(addMonths(key, step), key, step, oldest, newest);
}

/**
 * `next`, kept between `first` and `last` (keys that sort as text). Something shown outside them
 * (an old link) moves to the nearest end; at an end, a step out of them is none.
 */
function clampedStep(
  next: string,
  from: string,
  step: number,
  first: string,
  last: string,
): string | null {
  if (next < first) return step > 0 || from > first ? first : null;
  if (next > last) return step < 0 || from < last ? last : null;
  return next;
}

/** Most characters of a week's first line in the panel. */
const GIST_LENGTH = 120;

/**
 * What the month button's panel says of a stored week: its first line (the week's own blocks
 * first, then its days) and how many blocks were written in it.
 */
export function weekGist(week: ReadWeek): { first: string; blocks: number } {
  const own = week.items
    .filter((row) => row.parentId === week.id)
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));
  const ownLine = own.map(rowText).find((text) => text !== '');
  const dayLine = week.days.flatMap((day) => day.summary).find((text) => text.trim() !== '');
  const written = week.items.filter((row) => rowText(row) !== '').length;
  const blocks = written + week.days.reduce((sum, day) => sum + day.blocks, 0);
  const first = (ownLine ?? dayLine ?? '').replace(/\s+/g, ' ').trim();
  return {
    first: first.length > GIST_LENGTH ? `${first.slice(0, GIST_LENGTH - 1)}…` : first,
    blocks,
  };
}

function rowText(row: BlockRow): string {
  return Array.isArray(row.content) ? richTextToPlain(row.content as Inline[]).trim() : '';
}
