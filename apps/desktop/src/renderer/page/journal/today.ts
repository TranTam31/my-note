// Today (PLAN.md P14.3, ARCHITECTURE.md §14.3): Ctrl+J asks the Journal view on screen to go to
// the current week with the caret in today. The tab may only just be opening or coming forward,
// so the request waits here until a shown Journal view takes it.
import {
  localDate,
  monthLabel,
  parseMonthKey,
  topicLabel,
  weekMonth,
  weekStartOf,
  type Topic,
} from '@mynote/model';
import type { View } from '../../../shared/bridge';

let pending = false;
const listeners = new Set<() => void>();

export function requestToday(): void {
  pending = true;
  for (const listener of [...listeners]) listener();
}

/** True once per request: the Journal view that takes it goes to today. */
export function takeToday(): boolean {
  const was = pending;
  pending = false;
  return was;
}

export function subscribeToday(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current week's Monday. */
export function currentWeek(now = new Date()): string {
  return weekStartOf(localDate(now));
}

/** A Journal tab's title: "Journal", or "Journal · March 2026" when away from the current week. */
export function journalTitle(weekStart: string | undefined, now = new Date()): string {
  if (!weekStart || weekStart === currentWeek(now)) return 'Journal';
  const { year, month } = weekMonth(weekStart);
  return `Journal · ${monthLabel(year, month)}`;
}

/**
 * A Journal tab's title for what it shows: the weeks as `journalTitle` names them, "Journal ·
 * December 2026" for a month, "Journal · 2026" for a year, "# Music › Piano" for a topic.
 */
export function journalViewTitle(
  view: Pick<View, 'journal' | 'journalWeek'>,
  topics: readonly Topic[],
  now = new Date(),
): string {
  const mode = view.journal;
  if (!mode) return journalTitle(view.journalWeek, now);
  if (mode.kind === 'month') {
    const { year, month } = parseMonthKey(mode.month);
    return `Journal · ${monthLabel(year, month)}`;
  }
  if (mode.kind === 'year') return `Journal · ${mode.year}`;
  const label = topicLabel(topics, mode.topicId);
  return label ? `# ${label}` : 'Topic';
}
