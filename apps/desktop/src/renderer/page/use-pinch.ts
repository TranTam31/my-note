// Pinch zoom of a note page on a touchpad (PLAN.md P13.4, ARCHITECTURE.md §9.2): the page's
// scroll area is drawn magnified inside its frame, without changing the layout, as Chrome's pinch
// does. Each view (the main page, the side peek) has its own, gone when it closes; Ctrl+0 resets
// it. While magnified, scrolling moves the magnifier first, then the page.
import { useEffect, type RefObject } from 'react';
import { onPinchReset } from '../services/zoom';
import { ctrlHeld } from '../ui/zoom/ctrl-key';
import {
  clampPinch,
  isPinch,
  NO_PINCH,
  panPinch,
  pinchAt,
  pinchTransform,
  type Pinch,
} from '../ui/zoom/pinch';

/** Pixels per line and per page when a wheel reports them so. */
const LINE = 40;

/** Whether something scrollable inside the area (a code block, a table) takes this scroll. */
function scrolledInside(event: WheelEvent, area: HTMLElement): boolean {
  for (
    let element = event.target instanceof Element ? event.target : null;
    element && element !== area;
    element = element.parentElement
  ) {
    if (!(element instanceof HTMLElement)) continue;
    const style = getComputedStyle(element);
    const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll';
    if (
      event.deltaY !== 0 &&
      scrolls(style.overflowY) &&
      (event.deltaY > 0
        ? element.scrollTop + element.clientHeight < element.scrollHeight - 1
        : element.scrollTop > 0)
    ) {
      return true;
    }
    if (
      event.deltaX !== 0 &&
      scrolls(style.overflowX) &&
      (event.deltaX > 0
        ? element.scrollLeft + element.clientWidth < element.scrollWidth - 1
        : element.scrollLeft > 0)
    ) {
      return true;
    }
  }
  return false;
}

export function usePinch(
  frameRef: RefObject<HTMLElement | null>,
  areaRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const frame = frameRef.current;
    const area = areaRef.current;
    if (!frame || !area) return;
    let pinch: Pinch = NO_PINCH;
    const size = () => ({ width: frame.clientWidth, height: frame.clientHeight });
    const show = (next: Pinch) => {
      // Rounded, so the transform and `data-pinch` (read by code that places things) agree.
      pinch = { ...next, scale: Math.round(next.scale * 10000) / 10000 };
      area.style.transform = pinchTransform(pinch);
      if (pinch.scale === 1) delete area.dataset.pinch;
      else area.dataset.pinch = String(pinch.scale);
    };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        // Ctrl+scroll is the page zoom (shell/App.tsx).
        if (!isPinch(event, ctrlHeld())) return;
        event.preventDefault();
        const box = frame.getBoundingClientRect();
        const point = { x: event.clientX - box.left, y: event.clientY - box.top };
        show(pinchAt(pinch, event.deltaY, point, size()));
        return;
      }
      if (pinch.scale === 1 || scrolledInside(event, area)) return;
      event.preventDefault();
      const unit =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? LINE
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? frame.clientHeight
            : 1;
      const moved = panPinch(pinch, { x: event.deltaX * unit, y: event.deltaY * unit }, size());
      show(moved.pinch);
      // The area's own pixels are magnified.
      area.scrollLeft += moved.rest.x / pinch.scale;
      area.scrollTop += moved.rest.y / pinch.scale;
    };
    frame.addEventListener('wheel', onWheel, { capture: true, passive: false });
    const resized = new ResizeObserver(() => {
      if (pinch.scale !== 1) show(clampPinch(pinch, size()));
    });
    resized.observe(frame);
    const stopReset = onPinchReset(() => show(NO_PINCH));
    return () => {
      frame.removeEventListener('wheel', onWheel, { capture: true });
      resized.disconnect();
      stopReset();
    };
  }, [frameRef, areaRef]);
}
