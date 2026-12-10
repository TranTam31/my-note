// Pinch zoom of note pages on a touchpad (PLAN.md P13.4): telling a pinch from Ctrl+scroll, and
// the magnifier's scale and place.
import { describe, expect, it } from 'vitest';
import { PINCH_MAX } from '../../../apps/desktop/src/shared/zoom';
import {
  clampPinch,
  isPinch,
  NO_PINCH,
  panPinch,
  pinchAt,
  pinchFactor,
  pinchTransform,
} from '../../../apps/desktop/src/renderer/ui/zoom/pinch';

const wheel = (
  deltaY: number,
  more: { ctrlKey?: boolean; deltaMode?: number; deltaX?: number } = {},
) => ({
  ctrlKey: true,
  deltaMode: 0,
  deltaX: 0,
  deltaY,
  ...more,
});

const size = { width: 800, height: 600 };

describe('isPinch', () => {
  it('takes Ctrl-marked fractions of a pixel with the key up as a pinch', () => {
    // Values Chromium sent for a synthesized touchpad pinch (spike, 2026-12-10).
    expect(isPinch(wheel(-6.525201416015625), false)).toBe(true);
    expect(isPinch(wheel(3.489585113525391), false)).toBe(true);
    expect(isPinch(wheel(-2), false)).toBe(true);
  });

  it('leaves Ctrl+scroll to the page zoom', () => {
    // The key is down: Ctrl and a mouse wheel, or Ctrl and two fingers.
    expect(isPinch(wheel(-100), true)).toBe(false);
    expect(isPinch(wheel(-6.5), true)).toBe(false);
    // A mouse notch, even when the key's state was missed (the window was not focused).
    expect(isPinch(wheel(-100), false)).toBe(false);
    expect(isPinch(wheel(120), false)).toBe(false);
    expect(isPinch(wheel(-125), false)).toBe(false);
  });

  it('is never a scroll without Ctrl, in lines or pages, or sideways', () => {
    expect(isPinch(wheel(-3.5, { ctrlKey: false }), false)).toBe(false);
    expect(isPinch(wheel(-3, { deltaMode: 1 }), false)).toBe(false);
    expect(isPinch(wheel(-3.5, { deltaX: 2 }), false)).toBe(false);
  });
});

describe('pinchAt', () => {
  it('scales by the logarithm Chromium sends', () => {
    expect(pinchFactor(-100 * Math.log(1.5))).toBeCloseTo(1.5);
    expect(pinchFactor(0)).toBe(1);
    const steps = [-6.5, -5.9, -8.6, -5.1, -9.6, -4.8];
    const pinch = steps.reduce((p, delta) => pinchAt(p, delta, { x: 400, y: 300 }, size), NO_PINCH);
    expect(pinch.scale).toBeCloseTo(Math.exp(40.5 / 100), 2);
  });

  it('keeps the point under the fingers in place', () => {
    const point = { x: 200, y: 150 };
    const pinch = pinchAt(NO_PINCH, -100 * Math.log(2), point, size);
    expect(pinch.scale).toBeCloseTo(2);
    // The area's point (200, 150) is drawn at x + 200 × scale.
    expect(pinch.x + point.x * pinch.scale).toBeCloseTo(point.x);
    expect(pinch.y + point.y * pinch.scale).toBeCloseTo(point.y);
    // Again from there: the point under the fingers is still the same one.
    const more = pinchAt(pinch, -100 * Math.log(1.25), point, size);
    expect(more.scale).toBeCloseTo(2.5);
    expect(more.x + point.x * more.scale).toBeCloseTo(point.x);
  });

  it('stops at the limits, and pinching back to 100 % takes it away', () => {
    const big = pinchAt(NO_PINCH, -500, { x: 0, y: 0 }, size);
    expect(big.scale).toBe(PINCH_MAX);
    expect(pinchAt(big, 500, { x: 0, y: 0 }, size)).toEqual(NO_PINCH);
    expect(pinchAt(NO_PINCH, 20, { x: 100, y: 100 }, size)).toEqual(NO_PINCH);
    expect(pinchTransform(NO_PINCH)).toBe('');
    expect(pinchTransform({ scale: 2, x: -10, y: -20 })).toBe('translate(-10px, -20px) scale(2)');
  });

  it('never shows past the area’s edges', () => {
    // Near the bottom-right corner, the corner stays in the frame's corner.
    const pinch = pinchAt(NO_PINCH, -100 * Math.log(2), { x: 790, y: 590 }, size);
    expect(pinch.x).toBeGreaterThanOrEqual(-800);
    expect(pinch.y).toBeGreaterThanOrEqual(-600);
    expect(clampPinch({ scale: 2, x: 50, y: -900 }, size)).toEqual({ scale: 2, x: 0, y: -600 });
  });
});

describe('panPinch', () => {
  it('moves the magnifier first and passes on what is left', () => {
    const pinch = { scale: 2, x: -400, y: -300 };
    const down = panPinch(pinch, { x: 0, y: 200 }, size);
    expect(down.pinch).toEqual({ scale: 2, x: -400, y: -500 });
    expect(down.rest).toEqual({ x: 0, y: 0 });
    // Only 100 pixels are left below: the page scrolls by the rest.
    const further = panPinch(down.pinch, { x: 0, y: 250 }, size);
    expect(further.pinch.y).toBe(-600);
    expect(further.rest).toEqual({ x: 0, y: 150 });
    const left = panPinch(pinch, { x: -500, y: 0 }, size);
    expect(left.pinch.x).toBe(0);
    expect(left.rest.x).toBe(-100);
  });
});
