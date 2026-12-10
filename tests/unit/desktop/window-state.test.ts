// Where the main window opens and what is saved (PLAN.md P13.1, src/main/window-state.ts).
import { describe, expect, it } from 'vitest';
import { boundsToSave, placeWindow } from '../../../apps/desktop/src/main/window-state';

const primary = { x: 0, y: 0, width: 1920, height: 1040 };
const second = { x: 1920, y: 0, width: 1280, height: 984 };
const screens = { primary, all: [primary, second] };
const defaults = { width: 1280, height: 820 };
const minimum = { width: 640, height: 480 };

describe('placeWindow', () => {
  it('centres the default size on the primary screen the first time', () => {
    expect(placeWindow(undefined, screens, defaults, minimum)).toEqual({
      x: 320,
      y: 110,
      width: 1280,
      height: 820,
    });
  });

  it('puts the window back where it was, on either screen', () => {
    const saved = { x: 100, y: 80, width: 1000, height: 700, maximized: false };
    expect(placeWindow(saved, screens, defaults, minimum)).toEqual({
      x: 100,
      y: 80,
      width: 1000,
      height: 700,
    });
    const onSecond = { ...saved, x: 2000, y: 40 };
    expect(placeWindow(onSecond, screens, defaults, minimum)).toMatchObject({ x: 2000, y: 40 });
  });

  it('centres the saved size when its screen is gone or its top edge is off every screen', () => {
    const gone = { x: 3400, y: 100, width: 1000, height: 700, maximized: false };
    expect(placeWindow(gone, screens, defaults, minimum)).toEqual({
      x: 460,
      y: 170,
      width: 1000,
      height: 700,
    });
    // Only a sliver of the top edge on the screen: not enough to grab.
    const sliver = { x: 1850, y: 100, width: 1000, height: 700, maximized: false };
    expect(placeWindow({ ...sliver, x: -950 }, screens, defaults, minimum)).toMatchObject({
      x: 460,
    });
    // Above the top of the screen: the title bar could not be reached.
    const above = { x: 100, y: -30, width: 1000, height: 700, maximized: false };
    expect(placeWindow(above, screens, defaults, minimum)).toMatchObject({ x: 460, y: 170 });
  });

  it('keeps the size within the screen and above the minimum', () => {
    const huge = { x: 0, y: 0, width: 4000, height: 3000, maximized: false };
    expect(placeWindow(huge, screens, defaults, minimum)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1040,
    });
    const tiny = { x: 10, y: 10, width: 200, height: 100, maximized: false };
    expect(placeWindow(tiny, screens, defaults, minimum)).toMatchObject({
      width: 640,
      height: 480,
    });
  });

  it('uses the saved size without a position (hidden test windows save no position)', () => {
    const sizeOnly = { width: 900, height: 650, maximized: false };
    expect(placeWindow(sizeOnly, screens, defaults, minimum)).toMatchObject({
      width: 900,
      height: 650,
    });
  });
});

describe('boundsToSave', () => {
  const asked = { x: 200, y: 150, width: 1002, height: 702 };
  const got = { x: 200, y: 150, width: 1006, height: 707 };

  it('saves what was asked for while the window keeps the bounds it opened with', () => {
    expect(boundsToSave(got, { asked, got })).toEqual(asked);
  });

  it('saves the real bounds once the window was moved or resized', () => {
    const moved = { ...got, x: 260 };
    expect(boundsToSave(moved, { asked, got })).toEqual(moved);
    const resized = { ...got, width: 1200 };
    expect(boundsToSave(resized, { asked, got })).toEqual(resized);
  });

  it('keeps the real position when none was asked for', () => {
    const sizeOnly = { width: 900, height: 650 };
    const opened = { x: -32000, y: -32000, width: 902, height: 652 };
    expect(boundsToSave(opened, { asked: sizeOnly, got: opened })).toEqual({
      x: -32000,
      y: -32000,
      width: 900,
      height: 650,
    });
  });
});
