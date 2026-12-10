// Zoom of the page area (PLAN.md P13.3): Chrome's steps and keys, shared by the renderer (note
// pages) and the main process (web tabs). Pure, so it is unit-tested.

/** Chrome's zoom steps, as factors. */
export const ZOOM_STEPS = [
  0.25,
  1 / 3,
  0.5,
  2 / 3,
  0.75,
  0.8,
  0.9,
  1,
  1.1,
  1.25,
  1.5,
  1.75,
  2,
  2.5,
  3,
  4,
  5,
] as const;

/** As far as a touchpad pinch magnifies (PLAN.md P13.4): note pages and web tabs alike. */
export const PINCH_MAX = 3;

export const ZOOM_CHANGES = ['in', 'out', 'reset'] as const;
export type ZoomChange = (typeof ZOOM_CHANGES)[number];

/** Factors read back from Chromium are rounded through its zoom levels. */
const CLOSE = 0.005;

/** The step nearest to a factor (a saved value, or one read back from Chromium). */
export function nearestZoom(factor: number): number {
  if (!Number.isFinite(factor)) return 1;
  let best: number = ZOOM_STEPS[0];
  for (const step of ZOOM_STEPS) {
    if (Math.abs(step - factor) < Math.abs(best - factor)) best = step;
  }
  return best;
}

export function isZoomStep(factor: number): boolean {
  return ZOOM_STEPS.some((step) => Math.abs(step - factor) < CLOSE);
}

/** The next step in or out from `factor` (which need not be a step), or 100 % for reset. */
export function changeZoom(factor: number, change: ZoomChange): number {
  if (change === 'reset') return 1;
  if (change === 'in') {
    return ZOOM_STEPS.find((step) => step > factor + CLOSE) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1]!;
  }
  return [...ZOOM_STEPS].reverse().find((step) => step < factor - CLOSE) ?? ZOOM_STEPS[0];
}

/** "110 %" as Chrome shows it: 33 % and 67 % for a third and two thirds. */
export function zoomPercent(factor: number): number {
  return Math.round(factor * 100);
}

/** The parts of a key press the zoom keys read (a DOM `KeyboardEvent` or Electron's `Input`). */
export interface ZoomKeyInput {
  key: string;
  ctrl: boolean;
  alt: boolean;
}

/** Ctrl and + or = zooms in, Ctrl and − out, Ctrl+0 resets (the number row and the keypad). */
export function zoomKey(input: ZoomKeyInput): ZoomChange | null {
  if (!input.ctrl || input.alt) return null;
  if (input.key === '=' || input.key === '+') return 'in';
  if (input.key === '-' || input.key === '_') return 'out';
  if (input.key === '0') return 'reset';
  return null;
}

/** A mouse notch is 100 or 120 pixels of `deltaY`; Ctrl+scroll steps once per notch. */
export const WHEEL_NOTCH = 100;

/**
 * Ctrl+scroll: adds a wheel event's `deltaY` to what is pending and answers the change it makes,
 * if any, and what is left pending. Scrolling up (negative) zooms in.
 */
export function wheelZoom(
  pending: number,
  deltaY: number,
): { change: ZoomChange | null; pending: number } {
  const total = pending + deltaY;
  if (total <= -WHEEL_NOTCH / 2) return { change: 'in', pending: 0 };
  if (total >= WHEEL_NOTCH / 2) return { change: 'out', pending: 0 };
  return { change: null, pending: total };
}
