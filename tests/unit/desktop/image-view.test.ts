// The image viewer's zoom and pan: fitting, zooming at a point, keeping the picture placed.
import { describe, expect, it } from 'vitest';
import {
  canPan,
  clampView,
  FIT_MARGIN,
  fitScale,
  fittedView,
  MAX_SCALE,
  minScale,
  panBy,
  toggleZoom,
  wheelFactor,
  zoomTo,
} from '../../../apps/desktop/src/renderer/blocks/media/image-view';

const stage = { width: 1000, height: 800 };
const large = { width: 4000, height: 2000 };
const small = { width: 200, height: 100 };

describe('fitting', () => {
  it('shows a large picture whole, within the margin', () => {
    const scale = fitScale(large, stage);
    expect(scale).toBeCloseTo((1000 - 2 * FIT_MARGIN) / 4000);
    const view = fittedView(large, stage);
    expect(view.x).toBeCloseTo(FIT_MARGIN);
    expect(view.y).toBeCloseTo((800 - 2000 * scale) / 2);
  });

  it('never enlarges a small picture, and centres it', () => {
    expect(fittedView(small, stage)).toEqual({ scale: 1, x: 400, y: 350 });
  });

  it('reads a picture without a size as its own size', () => {
    expect(fitScale({ width: 0, height: 0 }, stage)).toBe(1);
  });
});

describe('zooming', () => {
  it('keeps the point under the pointer where it is', () => {
    const view = { scale: 1, x: -1000, y: -500 };
    const at = { x: 300, y: 200 };
    const next = zoomTo(view, 2, at, large, stage);
    // The picture's point under `at` before: (1300, 700); after, still under `at`.
    expect((at.x - next.x) / next.scale).toBeCloseTo(1300);
    expect((at.y - next.y) / next.scale).toBeCloseTo(700);
  });

  it('stays between half the fitted scale and the maximum', () => {
    const fitted = fittedView(large, stage);
    expect(zoomTo(fitted, 100, { x: 0, y: 0 }, large, stage).scale).toBe(MAX_SCALE);
    expect(zoomTo(fitted, 0.0001, { x: 0, y: 0 }, large, stage).scale).toBeCloseTo(
      minScale(large, stage),
    );
  });

  it('centres a picture smaller than the stage, whatever the pointer', () => {
    const next = zoomTo(fittedView(large, stage), 0.1, { x: 0, y: 0 }, large, stage);
    expect(next.x).toBeCloseTo((1000 - 4000 * next.scale) / 2);
    expect(next.y).toBeCloseTo((800 - 2000 * next.scale) / 2);
  });

  it('turns wheel steps and pinches into factors: up magnifies', () => {
    expect(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeGreaterThan(1);
    expect(wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false })).toBeLessThan(1);
    // A line-mode notch moves as far as a pixel-mode one of 120 pixels.
    expect(wheelFactor({ deltaY: 3, deltaMode: 1, ctrlKey: false })).toBeCloseTo(
      wheelFactor({ deltaY: 120, deltaMode: 0, ctrlKey: false }),
    );
    // A pinch's small steps zoom faster per pixel than the wheel.
    expect(wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true })).toBeGreaterThan(
      wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: false }),
    );
  });
});

describe('panning', () => {
  it('keeps a large picture covering the stage', () => {
    const view = { scale: 1, x: 0, y: 0 };
    expect(panBy(view, { x: 500, y: 500 }, large, stage)).toEqual({ scale: 1, x: 0, y: 0 });
    expect(panBy(view, { x: -9000, y: -9000 }, large, stage)).toEqual({
      scale: 1,
      x: 1000 - 4000,
      y: 800 - 2000,
    });
  });

  it('can move only a picture larger than the stage', () => {
    expect(canPan(fittedView(large, stage), large, stage)).toBe(false);
    expect(canPan({ scale: 1, x: 0, y: 0 }, large, stage)).toBe(true);
    expect(clampView({ scale: 1, x: 50, y: 50 }, small, stage)).toEqual(fittedView(small, stage));
  });
});

describe('double-click', () => {
  it('goes from fitted to the own size at the pointer, and back', () => {
    const fitted = fittedView(large, stage);
    const zoomed = toggleZoom(fitted, { x: 500, y: 400 }, large, stage);
    expect(zoomed.scale).toBe(1);
    expect(toggleZoom(zoomed, { x: 500, y: 400 }, large, stage)).toEqual(fitted);
  });

  it('doubles a picture that already fits at its own size', () => {
    const fitted = fittedView(small, stage);
    expect(toggleZoom(fitted, { x: 500, y: 400 }, small, stage).scale).toBe(2);
  });
});
