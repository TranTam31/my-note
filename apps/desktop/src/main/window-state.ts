// The main window's size, position and maximized state, kept per device in `settings.json`
// (PLAN.md P13.1). Plain functions over rectangles, so they are unit-tested without Electron.
import type { BrowserWindow, Rectangle } from 'electron';
import { z } from 'zod';

export const windowStateSchema = z.object({
  x: z.number().int().optional(),
  y: z.number().int().optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  maximized: z.boolean(),
});

export type WindowState = z.infer<typeof windowStateSchema>;

export interface WindowSize {
  width: number;
  height: number;
}

/** How much of the window's top edge must lie on a screen for a saved position to be used. */
const VISIBLE_WIDTH = 120;
const VISIBLE_HEIGHT = 40;

/**
 * Where the window opens: the saved bounds when enough of the top edge (where it is dragged)
 * is on one of the screens' work areas, else the saved size centred on the primary screen. The
 * size never goes below the minimum or beyond the screen it lands on.
 */
export function placeWindow(
  saved: WindowState | undefined,
  screens: { primary: Rectangle; all: readonly Rectangle[] },
  defaults: WindowSize,
  minimum: WindowSize,
): Partial<Rectangle> & WindowSize {
  const size = saved ?? defaults;
  const fit = (area: Rectangle) => ({
    width: Math.max(minimum.width, Math.min(size.width, area.width)),
    height: Math.max(minimum.height, Math.min(size.height, area.height)),
  });
  if (saved?.x !== undefined && saved.y !== undefined) {
    const top = { x: saved.x, y: saved.y, width: saved.width, height: VISIBLE_HEIGHT };
    const area = screens.all.find((screen) => {
      const overlap = intersect(top, screen);
      return overlap !== null && overlap.width >= VISIBLE_WIDTH && overlap.height >= VISIBLE_HEIGHT;
    });
    // The top edge must also not sit above the screen, where the title bar could not be reached.
    if (area && saved.y >= area.y) return { x: saved.x, y: saved.y, ...fit(area) };
  }
  const area = screens.primary;
  const { width, height } = fit(area);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

function intersect(a: Rectangle, b: Rectangle): Rectangle | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** Wait after the last move or resize before writing `settings.json`. */
const SAVE_DELAY_MS = 500;

/**
 * The bounds to save. Electron does not give a window the exact size it was asked for at a
 * fractional display scale (at 125 % a window asked for 1002 × 702 reports 1006 × 707), so saving
 * what it reports would grow the window on every restart. While the window still has the bounds
 * it opened with, the bounds it was asked for are saved instead.
 */
export function boundsToSave(
  current: Rectangle,
  opened: { asked: Partial<Rectangle> & WindowSize; got: Rectangle },
): Rectangle {
  const same =
    current.x === opened.got.x &&
    current.y === opened.got.y &&
    current.width === opened.got.width &&
    current.height === opened.got.height;
  if (!same) return current;
  return {
    x: opened.asked.x ?? current.x,
    y: opened.asked.y ?? current.y,
    width: opened.asked.width,
    height: opened.asked.height,
  };
}

/**
 * Saves the window's state after it moves, resizes or (un)maximizes, and when it closes. The
 * normal bounds are saved, so a maximized window comes back maximized over the place it had.
 * `withPosition: false` (hidden test windows, which sit off-screen) saves the size only. Call it
 * right after the window is created with the bounds it was created with (`asked`).
 */
export function trackWindowState(
  window: BrowserWindow,
  save: (state: WindowState) => void,
  options: { withPosition: boolean; asked: Partial<Rectangle> & WindowSize },
): void {
  let timer: NodeJS.Timeout | null = null;
  const opened = { asked: options.asked, got: window.getNormalBounds() };
  const current = (): WindowState => {
    const bounds = boundsToSave(window.getNormalBounds(), opened);
    return {
      ...(options.withPosition ? { x: bounds.x, y: bounds.y } : {}),
      width: bounds.width,
      height: bounds.height,
      maximized: window.isMaximized(),
    };
  };
  const write = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
    try {
      save(current());
    } catch {
      // A settings file that cannot be written must not stop the window; the next change retries.
    }
  };
  const later = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(write, SAVE_DELAY_MS);
  };
  window.on('resize', later);
  window.on('move', later);
  window.on('maximize', later);
  window.on('unmaximize', later);
  window.on('close', write);
}
