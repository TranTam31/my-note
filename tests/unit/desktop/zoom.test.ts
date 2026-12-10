// Zoom of the page area (PLAN.md P13.3): Chrome's steps, the keys and Ctrl+scroll.
import { describe, expect, it } from 'vitest';
import {
  changeZoom,
  isZoomStep,
  nearestZoom,
  wheelZoom,
  ZOOM_STEPS,
  zoomKey,
  zoomPercent,
} from '../../../apps/desktop/src/shared/zoom';

describe('zoom steps', () => {
  it("are Chrome's, from 25 % to 500 %", () => {
    expect(ZOOM_STEPS.map(zoomPercent)).toEqual([
      25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500,
    ]);
  });

  it('step in and out one at a time and stop at the ends', () => {
    expect(changeZoom(1, 'in')).toBe(1.1);
    expect(changeZoom(1.1, 'in')).toBe(1.25);
    expect(changeZoom(1, 'out')).toBe(0.9);
    expect(changeZoom(0.5, 'out')).toBeCloseTo(1 / 3);
    expect(changeZoom(5, 'in')).toBe(5);
    expect(changeZoom(0.25, 'out')).toBe(0.25);
    expect(changeZoom(2.5, 'reset')).toBe(1);
  });

  it('step from a factor between steps, or one read back from Chromium a little off', () => {
    expect(changeZoom(1.05, 'in')).toBe(1.1);
    expect(changeZoom(1.05, 'out')).toBe(1);
    expect(changeZoom(1.0999999, 'in')).toBe(1.25);
    expect(changeZoom(0.6666, 'in')).toBe(0.75);
    expect(nearestZoom(1.2499)).toBe(1.25);
    expect(nearestZoom(Number.NaN)).toBe(1);
    expect(nearestZoom(9)).toBe(5);
  });

  it('accept only steps as saved values', () => {
    expect(isZoomStep(1.25)).toBe(true);
    expect(isZoomStep(2 / 3)).toBe(true);
    expect(isZoomStep(1.2)).toBe(false);
    expect(isZoomStep(0)).toBe(false);
  });
});

describe('zoom keys', () => {
  const key = (k: string, ctrl = true, alt = false) => zoomKey({ key: k, ctrl, alt });

  it('Ctrl with + or = zooms in, − out, 0 resets', () => {
    expect(key('=')).toBe('in');
    expect(key('+')).toBe('in');
    expect(key('-')).toBe('out');
    expect(key('_')).toBe('out');
    expect(key('0')).toBe('reset');
  });

  it('need Ctrl and no Alt, and leave other keys alone', () => {
    expect(key('=', false)).toBeNull();
    expect(key('0', true, true)).toBeNull();
    expect(key('1')).toBeNull();
    expect(key('w')).toBeNull();
  });
});

describe('Ctrl+scroll', () => {
  it('steps once per mouse notch, up to zoom in', () => {
    expect(wheelZoom(0, -100)).toEqual({ change: 'in', pending: 0 });
    expect(wheelZoom(0, 120)).toEqual({ change: 'out', pending: 0 });
  });

  it('adds small deltas until they make half a notch', () => {
    let pending = 0;
    const changes: (string | null)[] = [];
    for (let i = 0; i < 6; i += 1) {
      const result = wheelZoom(pending, -10);
      pending = result.pending;
      changes.push(result.change);
    }
    expect(changes).toEqual([null, null, null, null, 'in', null]);
    expect(pending).toBe(-10);
  });
});
