// Small rules of the Journal's read-only views (§14.3), kept apart from React so they are
// unit-tested: what a topic view's date range covers, how dark a day is in the year's heat map,
// and the counts beside a day in the month view.
import { addDays } from '@mynote/model';
import type { TopicRange } from '../../../../shared/bridge';

/** The days a range covers, counted back from `today` (both ends included). */
export function rangeDays(
  range: TopicRange | undefined,
  today: string,
): { from?: string; to?: string } {
  const year = Number(today.slice(0, 4));
  switch (range) {
    case '30d':
      return { from: addDays(today, -29) };
    case '12m':
      return { from: addDays(today, -364) };
    case 'year':
      return { from: `${year}-01-01` };
    case 'lastYear':
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    default:
      return {};
  }
}

/** 0 for nothing, 1–4 by the share of the year's busiest day. */
export function heatLevel(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4)));
}

/** "2 · 1 page": blocks written and pages edited, each left out when none. */
export function dayMeta(blocks: number, pages: number): string {
  const parts: string[] = [];
  if (blocks > 0) parts.push(String(blocks));
  if (pages > 0) parts.push(pages === 1 ? '1 page' : `${pages} pages`);
  return parts.join(' · ');
}
