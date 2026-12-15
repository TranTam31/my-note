// A Journal tab's title (PLAN.md P14.3, ARCHITECTURE.md §14.3).
import { describe, expect, it } from 'vitest';
import { currentWeek, journalTitle } from '../../../apps/desktop/src/renderer/page/journal/today';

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
});
