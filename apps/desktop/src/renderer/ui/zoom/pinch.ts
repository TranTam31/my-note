// Pinch zoom of note pages on a touchpad (PLAN.md P13.4, ARCHITECTURE.md §9.2): a magnifier over
// the page area, as Chrome's pinch is. The layout does not change; the scroll area is drawn
// `scale`d and moved by (`x`, `y`) inside its frame, which clips it. Pure, so it is unit-tested.
import { PINCH_MAX } from '../../../shared/zoom';

export interface Pinch {
  scale: number;
  /** Where the scaled area's top-left corner is in its frame, in screen pixels (0 or less). */
  x: number;
  y: number;
}

export const NO_PINCH: Pinch = { scale: 1, x: 0, y: 0 };

interface Size {
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

/** The parts of a `WheelEvent` that tell a pinch from a scroll. */
export interface WheelValues {
  ctrlKey: boolean;
  deltaMode: number;
  deltaX: number;
  deltaY: number;
}

/**
 * Chromium sends a touchpad pinch as `wheel` events with `ctrlKey` set while the Ctrl key is not
 * down, each a small fraction of a pixel (100 × the logarithm of the step's scale). Ctrl+scroll
 * has the key down; a mouse notch is a whole 100 or 120 pixels besides.
 */
export function isPinch(event: WheelValues, ctrlHeld: boolean): boolean {
  if (!event.ctrlKey || ctrlHeld || event.deltaMode !== 0 || event.deltaX !== 0) return false;
  const notch = Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50;
  return !notch;
}

/** The scale a pinch step makes: spreading the fingers (a negative `deltaY`) magnifies. */
export function pinchFactor(deltaY: number): number {
  return Math.exp(-deltaY / 100);
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Keeps the scaled area covering its frame. */
export function clampPinch(pinch: Pinch, size: Size): Pinch {
  const scale = clamp(pinch.scale, 1, PINCH_MAX);
  if (scale < 1.005) return NO_PINCH;
  return {
    scale,
    x: clamp(pinch.x, size.width * (1 - scale), 0),
    y: clamp(pinch.y, size.height * (1 - scale), 0),
  };
}

/** One pinch step at `point` (in the frame): what is under the fingers stays there. */
export function pinchAt(pinch: Pinch, deltaY: number, point: Point, size: Size): Pinch {
  const scale = clamp(pinch.scale * pinchFactor(deltaY), 1, PINCH_MAX);
  const ratio = scale / pinch.scale;
  return clampPinch(
    {
      scale,
      x: point.x - (point.x - pinch.x) * ratio,
      y: point.y - (point.y - pinch.y) * ratio,
    },
    size,
  );
}

/**
 * Two fingers (or the wheel) while magnified: the magnifier moves first, as Chrome's visual
 * viewport does; what it cannot take (`rest`, in screen pixels) scrolls the page.
 */
export function panPinch(pinch: Pinch, delta: Point, size: Size): { pinch: Pinch; rest: Point } {
  const moved = clampPinch({ ...pinch, x: pinch.x - delta.x, y: pinch.y - delta.y }, size);
  return {
    pinch: moved,
    rest: { x: delta.x - (pinch.x - moved.x), y: delta.y - (pinch.y - moved.y) },
  };
}

export function pinchTransform(pinch: Pinch): string {
  if (pinch.scale === 1) return '';
  return `translate(${pinch.x}px, ${pinch.y}px) scale(${pinch.scale})`;
}
