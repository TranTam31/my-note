// The image viewer's zoom and pan (ARCHITECTURE.md §7.4): where the picture sits on the stage and
// at what scale. Pure, so it is unit-tested; ImageViewer.tsx draws it as a transform.

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** The picture's scale and its top-left corner on the stage, in stage pixels. */
export interface View {
  scale: number;
  x: number;
  y: number;
}

/** The most the viewer magnifies: 1,000 %. */
export const MAX_SCALE = 10;

/** Room left around a fitted picture, in pixels. */
export const FIT_MARGIN = 48;

/** One step of the zoom buttons and keys. */
export const ZOOM_STEP = 1.25;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The scale that shows the whole picture with a margin, never above its own size. */
export function fitScale(image: Size, stage: Size): number {
  if (image.width <= 0 || image.height <= 0) return 1;
  const width = Math.max(1, stage.width - 2 * FIT_MARGIN) / image.width;
  const height = Math.max(1, stage.height - 2 * FIT_MARGIN) / image.height;
  return Math.min(1, width, height);
}

/** The smallest scale: half the fitted one, so zooming out stays useful but bounded. */
export function minScale(image: Size, stage: Size): number {
  return fitScale(image, stage) / 2;
}

/**
 * Keeps the picture placed sensibly: on an axis where it is smaller than the stage it is centred,
 * where it is larger its edges never come inside the stage.
 */
export function clampView(view: View, image: Size, stage: Size): View {
  const axis = (offset: number, length: number, room: number) =>
    length <= room ? (room - length) / 2 : clamp(offset, room - length, 0);
  return {
    scale: view.scale,
    x: axis(view.x, image.width * view.scale, stage.width),
    y: axis(view.y, image.height * view.scale, stage.height),
  };
}

/** The whole picture, centred. */
export function fittedView(image: Size, stage: Size): View {
  return clampView({ scale: fitScale(image, stage), x: 0, y: 0 }, image, stage);
}

/** Zooms to `scale` keeping the picture's point under `at` (stage pixels) where it is. */
export function zoomTo(view: View, scale: number, at: Point, image: Size, stage: Size): View {
  const next = clamp(scale, minScale(image, stage), MAX_SCALE);
  const k = next / view.scale;
  return clampView(
    { scale: next, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k },
    image,
    stage,
  );
}

/** Moves the picture by a drag or a key, within the stage. */
export function panBy(view: View, delta: Point, image: Size, stage: Size): View {
  return clampView({ ...view, x: view.x + delta.x, y: view.y + delta.y }, image, stage);
}

/** Whether the picture is larger than the stage on either axis, so it can be dragged. */
export function canPan(view: View, image: Size, stage: Size): boolean {
  return (
    image.width * view.scale > stage.width + 0.5 || image.height * view.scale > stage.height + 0.5
  );
}

/**
 * The zoom factor of a wheel event. A touchpad pinch arrives with `ctrlKey` set and small
 * fractional steps (ui/zoom/pinch.ts); a mouse notch is about 100 pixels, or 3 lines.
 */
export function wheelFactor(event: {
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
}): number {
  const pixels = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY;
  return Math.exp(-pixels / (event.ctrlKey ? 100 : 600));
}

/**
 * Double-click: from the fitted view to the picture's own size (twice the fitted size when it
 * already fits), at the pointer; from any closer view back to the fitted one.
 */
export function toggleZoom(view: View, at: Point, image: Size, stage: Size): View {
  const fit = fitScale(image, stage);
  if (view.scale > fit * 1.01) return fittedView(image, stage);
  return zoomTo(view, fit < 0.99 ? 1 : 2 * fit, at, image, stage);
}
