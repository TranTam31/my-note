// A Journal tab's title (PLAN.md P14.3, ARCHITECTURE.md §14.3).
import { describe, expect, it } from 'vitest';
import type { Topic } from '@mynote/model';
import {
  currentWeek,
  journalTitle,
  journalViewTitle,
} from '../../../apps/desktop/src/renderer/page/journal/today';

const NOW = new Date(2026, 11, 16, 9, 0); // Wednesday 16 Dec 2026, local time

describe('Journal tab titles', () => {
  it('say Journal at the current week, and the month of any other', () => {
    expect(currentWeek(NOW)).toBe('2026-12-14');
    expect(journalTitle(undefined, NOW)).toBe('Journal');
    expect(journalTitle('2026-12-14', NOW)).toBe('Journal');
    expect(journalTitle('2026-11-09', NOW)).toBe('Journal · November 2026');
    // A week across two months belongs to the month of its Thursday.
    expect(journalTitle('2026-11-30', NOW)).toBe('Journal · December 2026');
    expect(journalTitle('2025-12-29', NOW)).toBe('Journal · January 2026');
  });

  it('name a month, a year or a topic (P14.7)', () => {
    const topics: Topic[] = [
      { id: 'm', name: 'Music', color: 'purple' },
      { id: 'p', name: 'Piano', color: 'purple', parentId: 'm' },
    ];
    const title = (journal: NonNullable<Parameters<typeof journalViewTitle>[0]['journal']>) =>
      journalViewTitle({ journal }, topics, NOW);
    expect(title({ kind: 'month', month: '2026-03' })).toBe('Journal · March 2026');
    expect(title({ kind: 'year', year: 2025 })).toBe('Journal · 2025');
    expect(title({ kind: 'topic', topicId: 'p' })).toBe('# Music › Piano');
    expect(title({ kind: 'topic', topicId: 'gone' })).toBe('Topic');
    expect(journalViewTitle({ journalWeek: '2026-11-09' }, topics, NOW)).toBe(
      'Journal · November 2026',
    );
  });
});
