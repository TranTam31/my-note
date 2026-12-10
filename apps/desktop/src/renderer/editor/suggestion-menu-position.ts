// Where the slash menu opens: BlockNote's own rules (below the "/" unless that is cramped, flipped
// when needed, no taller than the room or 600 pixels, never narrower than it has been), written
// again so they hold under the zoom of note pages (PLAN.md P13.3). BlockNote keeps the menu from
// narrowing by setting its `min-width` to its measured on-screen width; under CSS `zoom` that
// width is the zoomed one, so the menu grew on every update until it was millions of pixels wide
// and lost its place. Here every length set on the menu is in its own CSS pixels.
import { flip, offset, size, type Middleware } from '@floating-ui/react';
import type { FloatingUIOptions } from '@blocknote/react';
import { drawScale } from '../ui/zoom/css-zoom';

const GAP = 10;
const PADDING = 10;
const MAX_HEIGHT = 600;
/** The height the menu needs below the "/" before it opens above instead. */
const ROOM = 300;

const placeBelowUnlessCramped: Middleware = {
  name: 'placeBelowUnlessCramped',
  async fn(state) {
    const { rects, placement, platform } = state;
    const floating = { ...rects.floating, height: ROOM };
    const below = await platform.detectOverflow(
      {
        ...state,
        rects: { ...rects, floating },
        y: rects.reference.y + rects.reference.height + GAP,
      },
      { padding: PADDING },
    );
    let wanted: typeof placement = 'bottom-start';
    if (below.bottom > 0) {
      const above = await platform.detectOverflow(
        { ...state, rects: { ...rects, floating }, y: rects.reference.y - GAP - ROOM },
        { padding: PADDING },
      );
      if (above.top < below.bottom) wanted = 'top-start';
    }
    return wanted === placement ? {} : { reset: { placement: wanted } };
  },
};

export const suggestionMenuMiddleware: Middleware[] = [
  placeBelowUnlessCramped,
  offset(GAP),
  flip(),
  size({
    padding: PADDING,
    apply({ elements, availableHeight }) {
      const menu = elements.floating;
      // Floating UI measures in the menu's own pixels already (it divides by the zoom it finds
      // on the menu's offset parent, and the pinch's transform); a measured on-screen width does not.
      menu.style.maxHeight = `${Math.max(0, Math.min(availableHeight, MAX_HEIGHT))}px`;
      // Never narrower than it has been while open.
      const width = menu.getBoundingClientRect().width / drawScale(menu);
      if (width >= (parseFloat(menu.style.minWidth) || 0) + 1) {
        menu.style.minWidth = `${Math.ceil(width)}px`;
      }
    },
  }),
];

/** For `SuggestionMenuController`: one object, so BlockNote does not rebuild its options. */
export const suggestionMenuOptions: FloatingUIOptions = {
  useFloatingOptions: { middleware: suggestionMenuMiddleware },
};
