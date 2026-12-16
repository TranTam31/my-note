// Calendar rules of the Journal (PLAN.md P14.2, ARCHITECTURE.md §14.3). Dates are local calendar
// days written as ISO strings (`2026-12-14`), never instants: arithmetic runs on UTC midnights so
// daylight saving never moves a day. Weeks start on Monday. A week belongs entirely to the month
// and the year that hold its Thursday (four or more of its days), as ISO weeks do.

/** A calendar day, `YYYY-MM-DD`. */
export type IsoDate = string;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Milliseconds of the date's UTC midnight, or undefined when it is not a real calendar day. */
function toTime(date: IsoDate): number | undefined {
  const match = ISO_DATE.exec(date);
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  // Four-digit years only: Date.UTC maps years 0–99 to 1900–1999.
  if (year < 1000 || month < 1 || month > 12 || day < 1) return undefined;
  const time = Date.UTC(year, month - 1, day);
  const back = new Date(time);
  // Date.UTC rolls 31 April over to 1 May.
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1) return undefined;
  if (back.getUTCDate() !== day) return undefined;
  return time;
}

function fromTime(time: number): IsoDate {
  const d = new Date(time);
  const year = String(d.getUTCFullYear()).padStart(4, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function timeOf(date: IsoDate): number {
  const time = toTime(date);
  if (time === undefined) throw new RangeError(`Not a calendar date: ${date}`);
  return time;
}

/** Whether `value` is a real calendar day written `YYYY-MM-DD` (no 31 April, no 29 Feb 2025). */
export function isIsoDate(value: unknown): value is IsoDate {
  return typeof value === 'string' && toTime(value) !== undefined;
}

/** The local calendar day of an instant on this computer. */
export function localDate(instant: Date): IsoDate {
  return fromTime(Date.UTC(instant.getFullYear(), instant.getMonth(), instant.getDate()));
}

/** The day `days` after `date` (before, when negative). */
export function addDays(date: IsoDate, days: number): IsoDate {
  return fromTime(timeOf(date) + days * DAY_MS);
}

/** Days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((timeOf(to) - timeOf(from)) / DAY_MS);
}

/** 0 for Monday … 6 for Sunday. */
export function weekdayIndex(date: IsoDate): number {
  return (new Date(timeOf(date)).getUTCDay() + 6) % 7;
}

/** The Monday of the week holding `date`. */
export function weekStartOf(date: IsoDate): IsoDate {
  return addDays(date, -weekdayIndex(date));
}

/** Whether `date` is a Monday, the only valid start of a week. */
export function isWeekStart(date: unknown): date is IsoDate {
  return isIsoDate(date) && weekdayIndex(date) === 0;
}

/** The seven days of the week starting on `weekStart`, Monday first. */
export function weekDays(weekStart: IsoDate): IsoDate[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

/** Whether `date` falls in the week starting on `weekStart`. */
export function inWeek(weekStart: IsoDate, date: IsoDate): boolean {
  const offset = daysBetween(weekStart, date);
  return offset >= 0 && offset < 7;
}

function parts(date: IsoDate): { year: number; month: number; day: number } {
  const d = new Date(timeOf(date));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/**
 * The year and month a week belongs to: those of its Thursday. The week of 29 Dec 2025 belongs
 * to January 2026; the week of 26 Jan 2026 (Thursday 29 Jan) to January.
 */
export function weekMonth(weekStart: IsoDate): { year: number; month: number } {
  const { year, month } = parts(addDays(weekStart, 3));
  return { year, month };
}

/** ISO 8601 week number and week-based year (the year of the week's Thursday). */
export function isoWeek(date: IsoDate): { year: number; week: number } {
  const thursday = addDays(weekStartOf(date), 3);
  const year = parts(thursday).year;
  const firstThursday = addDays(weekStartOf(`${String(year).padStart(4, '0')}-01-04`), 3);
  return { year, week: daysBetween(firstThursday, thursday) / 7 + 1 };
}

/** "14 Dec 2026". */
export function dayLabel(date: IsoDate): string {
  const { year, month, day } = parts(date);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** "Mon" … "Sun". */
export function weekdayLabel(date: IsoDate): string {
  return WEEKDAYS[weekdayIndex(date)]!;
}

/** "December 2026". */
export function monthLabel(year: number, month: number): string {
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/**
 * A week's days under its month heading (design/journal.html): "14 – 20 Dec", "30 Nov – 6 Dec",
 * "29 Dec – 4 Jan".
 */
export function weekRange(weekStart: IsoDate): string {
  const start = parts(weekStart);
  const end = parts(addDays(weekStart, 6));
  if (start.month === end.month) return `${start.day} – ${end.day} ${MONTHS[end.month - 1]}`;
  return `${start.day} ${MONTHS[start.month - 1]} – ${end.day} ${MONTHS[end.month - 1]}`;
}

/**
 * The computed heading of a week: "Week 51 · 14–20 Dec 2026", "Week 5 · 26 Jan – 1 Feb 2026",
 * "Week 1 · 29 Dec 2025 – 4 Jan 2026".
 */
export function weekLabel(weekStart: IsoDate): string {
  const start = parts(weekStart);
  const end = parts(addDays(weekStart, 6));
  const { week } = isoWeek(weekStart);
  let range: string;
  if (start.year !== end.year)
    range = `${dayLabel(weekStart)} – ${dayLabel(addDays(weekStart, 6))}`;
  else if (start.month !== end.month)
    range = `${start.day} ${MONTHS[start.month - 1]} – ${end.day} ${MONTHS[end.month - 1]} ${end.year}`;
  else range = `${start.day}–${end.day} ${MONTHS[end.month - 1]} ${end.year}`;
  return `Week ${week} · ${range}`;
}

/** A month as the Journal's month view names it: `YYYY-MM`. */
export type MonthKey = string;

const MONTH_KEY = /^(\d{4})-(\d{2})$/;

/** Whether `value` is a month written `YYYY-MM` (years 1000–9999). */
export function isMonthKey(value: unknown): value is MonthKey {
  if (typeof value !== 'string') return false;
  const match = MONTH_KEY.exec(value);
  if (!match) return false;
  const [year, month] = [Number(match[1]), Number(match[2])];
  return year >= 1000 && month >= 1 && month <= 12;
}

/** `2026-12` from a year and a month (1–12). */
export function monthKey(year: number, month: number): MonthKey {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/** The year and month (1–12) a month key names. */
export function parseMonthKey(key: MonthKey): { year: number; month: number } {
  if (!isMonthKey(key)) throw new RangeError(`Not a month: ${key}`);
  return { year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) };
}

/** The month `months` after `key` (before, when negative). */
export function addMonths(key: MonthKey, months: number): MonthKey {
  const { year, month } = parseMonthKey(key);
  const index = year * 12 + (month - 1) + months;
  return monthKey(Math.floor(index / 12), (index % 12) + 1);
}

/** The Mondays of the first and last weeks whose Thursday is between `first` and `last`. */
function weeksWithThursdayIn(first: IsoDate, last: IsoDate): { first: IsoDate; last: IsoDate } {
  const firstThursday = addDays(first, (3 - weekdayIndex(first) + 7) % 7);
  const lastThursday = addDays(last, -((weekdayIndex(last) - 3 + 7) % 7));
  return { first: addDays(firstThursday, -3), last: addDays(lastThursday, -3) };
}

/** The Mondays of the first and last weeks belonging to a month (by their Thursday). */
export function monthWeekStarts(key: MonthKey): { first: IsoDate; last: IsoDate } {
  if (!isMonthKey(key)) throw new RangeError(`Not a month: ${key}`);
  const first = `${key}-01`;
  const last = addDays(`${addMonths(key, 1)}-01`, -1);
  return weeksWithThursdayIn(first, last);
}

/** The Mondays of the first and last weeks belonging to a year (by their Thursday). */
export function yearWeekStarts(year: number): { first: IsoDate; last: IsoDate } {
  const y = String(year).padStart(4, '0');
  return weeksWithThursdayIn(`${y}-01-01`, `${y}-12-31`);
}

/** "Mon 14": a day under its week. */
export function shortDayLabel(date: IsoDate): string {
  return `${weekdayLabel(date)} ${parts(date).day}`;
}

/** "Dec": a month's short name (1–12). */
export function shortMonthName(month: number): string {
  return MONTHS[month - 1]!;
}
