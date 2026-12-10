// A reading position kept as a block rather than pixels (PLAN.md P13.2): the block at the top of
// the view and how far its top edge is from the view's top. Content above it that loads later
// (images, code colours, equations, database views) changes the height, not the place.
import type { ScrollAnchor } from '../../shared/bridge';

const BLOCK = '.bn-block-outer[data-id]';

/** The block at the top of a scroll area, or undefined above the first block or when hidden. */
export function topAnchor(scroller: HTMLElement, content: HTMLElement): ScrollAnchor | undefined {
  const view = scroller.getBoundingClientRect();
  if (view.height === 0) return undefined;
  const column = content.getBoundingClientRect();
  const x = column.left + column.width / 2;
  // A few pixels in, then a little lower when that is the gap between two blocks; menus and
  // cards drawn over the page are skipped.
  for (const depth of [4, 12, 24, 40]) {
    for (const element of document.elementsFromPoint(x, view.top + depth)) {
      if (!scroller.contains(element)) continue;
      const block = element.closest<HTMLElement>(BLOCK);
      if (!block || !scroller.contains(block)) continue;
      const blockId = block.dataset.id;
      if (!blockId) continue;
      return { blockId, offset: block.getBoundingClientRect().top - view.top };
    }
  }
  return undefined;
}

/** Scrolls so the anchored block's top is where it was; false when the block is not shown. */
export function applyAnchor(scroller: HTMLElement, anchor: ScrollAnchor): boolean {
  const block = scroller.querySelector<HTMLElement>(
    `.bn-block-outer[data-id="${CSS.escape(anchor.blockId)}"]`,
  );
  // Gone, or inside a closed toggle.
  if (!block || block.getClientRects().length === 0) return false;
  const delta =
    block.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchor.offset;
  if (Math.abs(delta) >= 1) scroller.scrollTop += delta;
  return true;
}
