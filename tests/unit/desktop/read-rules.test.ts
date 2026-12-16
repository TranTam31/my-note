// Rules of the Journal's read-only views (PLAN.md P14.7, ARCHITECTURE.md §14.3).
import { describe, expect, it } from 'vitest';
import {
  dayMeta,
  heatLevel,
  rangeDays,
} from '../../../apps/desktop/src/renderer/page/journal/read/read-rules';

describe('the read-only views', () => {
  it('turn a topic view’s range into days counted back from today', () => {
    const today = '2026-12-16';
    expect(rangeDays(undefined, today)).toEqual({});
    expect(rangeDays('all', today)).toEqual({});
    expect(rangeDays('30d', today)).toEqual({ from: '2026-11-17' });
    expect(rangeDays('12m', today)).toEqual({ from: '2025-12-17' });
    expect(rangeDays('year', today)).toEqual({ from: '2026-01-01' });
    expect(rangeDays('lastYear', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });

  it('shade a day by its share of the busiest day', () => {
    expect(heatLevel(0, 10)).toBe(0);
    expect(heatLevel(1, 10)).toBe(1);
    expect(heatLevel(5, 10)).toBe(2);
    expect(heatLevel(7, 10)).toBe(3);
    expect(heatLevel(10, 10)).toBe(4);
    expect(heatLevel(3, 0)).toBe(0);
  });

  it('count a day’s blocks and pages, leaving out what is none', () => {
    expect(dayMeta(2, 1)).toBe('2 · 1 page');
    expect(dayMeta(0, 3)).toBe('3 pages');
    expect(dayMeta(4, 0)).toBe('4');
    expect(dayMeta(0, 0)).toBe('');
  });
});
