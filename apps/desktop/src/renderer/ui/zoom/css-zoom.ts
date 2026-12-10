// CSS `zoom` (PLAN.md P13.3): note pages are zoomed with it, so lengths set on an element inside
// a page are multiplied by the page's zoom, while `getBoundingClientRect()` and pointer events
// already give zoomed (screen) pixels. Code that places something inside a page from those
// pixels divides by the element's zoom first.
//
// A pinch (PLAN.md P13.4, `pinch.ts`) scales the page's scroll area with a transform on top,
// marked `data-pinch` with its scale. A transformed element is also the containing block of the
// fixed elements inside it, so a menu opened in a pinched page is placed from that element's
// corner, and scrolls with it.

/** The zoom an element is drawn at (Chromium's `currentCSSZoom`), 1 when there is none. */
export function cssZoom(element: Element | null | undefined): number {
  const zoom = (element as (Element & { currentCSSZoom?: number }) | null | undefined)
    ?.currentCSSZoom;
  return typeof zoom === 'number' && zoom > 0 ? zoom : 1;
}

/** The pinched scroll area an element is in, if any. */
export function pinchedArea(element: Element | null | undefined): HTMLElement | null {
  return element?.closest<HTMLElement>('[data-pinch]') ?? null;
}

/** The pinch scale an element is drawn at, 1 when its page is not pinched. */
export function pinchScale(element: Element | null | undefined): number {
  const scale = Number(pinchedArea(element)?.dataset.pinch);
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** Screen pixels per CSS pixel of an element: its zoom and its page's pinch together. */
export function drawScale(element: Element | null | undefined): number {
  return cssZoom(element) * pinchScale(element);
}

/** Turns screen coordinates into a fixed element's own `left` and `top`. */
export interface FixedSpace {
  x(screenX: number): number;
  y(screenY: number): number;
}

export function fixedSpace(element: Element | null | undefined): FixedSpace {
  const zoom = cssZoom(element);
  const area = pinchedArea(element);
  if (!area) return { x: (v) => v / zoom, y: (v) => v / zoom };
  const scale = pinchScale(area);
  const box = area.getBoundingClientRect();
  return {
    x: (v) => ((v - box.left) / scale + area.scrollLeft) / zoom,
    y: (v) => ((v - box.top) / scale + area.scrollTop) / zoom,
  };
}

/** The part of an element's box shown on screen: a pinched area is clipped by its frame. */
export function shownRect(element: HTMLElement): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  const box = element.getBoundingClientRect();
  const frame = pinchedArea(element) === element ? element.parentElement : null;
  if (!frame) return box;
  const clip = frame.getBoundingClientRect();
  return {
    left: Math.max(box.left, clip.left),
    top: Math.max(box.top, clip.top),
    right: Math.min(box.right, clip.right),
    bottom: Math.min(box.bottom, clip.bottom),
  };
}
