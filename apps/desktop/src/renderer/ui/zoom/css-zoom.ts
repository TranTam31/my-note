// CSS `zoom` (PLAN.md P13.3): note pages are zoomed with it, so lengths set on an element inside
// a page are multiplied by the page's zoom, while `getBoundingClientRect()` and pointer events
// already give zoomed (screen) pixels. Code that places something inside a page from those
// pixels divides by the element's zoom first.

/** The zoom an element is drawn at (Chromium's `currentCSSZoom`), 1 when there is none. */
export function cssZoom(element: Element | null | undefined): number {
  const zoom = (element as (Element & { currentCSSZoom?: number }) | null | undefined)
    ?.currentCSSZoom;
  return typeof zoom === 'number' && zoom > 0 ? zoom : 1;
}
