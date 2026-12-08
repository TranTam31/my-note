import { describe, expect, it } from 'vitest';
import { relativeTime } from '../../../apps/desktop/src/renderer/page/when';

const now = Date.UTC(2026, 11, 8, 12, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('relativeTime', () => {
  it('describes recent moments in minutes and hours', () => {
    expect(relativeTime(now - 20_000, now)).toBe('just now');
    expect(relativeTime(now + 5_000, now)).toBe('just now');
    expect(relativeTime(now - MINUTE, now)).toBe('1 minute ago');
    expect(relativeTime(now - 59 * MINUTE, now)).toBe('59 minutes ago');
    expect(relativeTime(now - HOUR, now)).toBe('1 hour ago');
    expect(relativeTime(now - 23 * HOUR, now)).toBe('23 hours ago');
  });

  it('uses days for the last week, then the date', () => {
    expect(relativeTime(now - DAY, now)).toBe('yesterday');
    expect(relativeTime(now - 6 * DAY, now)).toBe('6 days ago');
    expect(relativeTime(now - 30 * DAY, now)).toBe('8 Nov 2026');
  });
});
