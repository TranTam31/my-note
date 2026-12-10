// Opening pages and blocks from anywhere (sidebar, page blocks, mentions, backlinks, deep links).
// A module-level router, so BlockNote's node views can use it without React context.
import type { MouseEvent as ReactMouseEvent } from 'react';

/** How to open: in the current view, in the side peek, or in a new tab (behind or in front). */
export type OpenHow = 'replace' | 'peek' | 'newTab' | 'newTabFront';

export interface Navigator {
  openPage(pageId: string, how: OpenHow): void;
  /** Opens the block's page and reveals the block (opens toggles, scrolls, highlights). */
  openBlock(blockId: string, how: OpenHow): void;
  /**
   * Opens a web address in a new web tab, in front or behind (PLAN.md P12.2); null opens the
   * start page (in front).
   */
  openWeb(url: string | null, front: boolean): void;
}

let current: Navigator | null = null;

export function setNavigator(next: Navigator | null): void {
  current = next;
}

export const nav: Navigator = {
  openPage: (pageId, how) => current?.openPage(pageId, how),
  openBlock: (blockId, how) => current?.openBlock(blockId, how),
  openWeb: (url, front) => current?.openWeb(url, front),
};

/** Click → current view; Shift → side peek; Ctrl or middle button → new tab (Ctrl+Shift: in front). */
export function howFromEvent(event: MouseEvent | ReactMouseEvent): OpenHow {
  const newTab = event.ctrlKey || event.metaKey || event.button === 1;
  if (newTab) return event.shiftKey ? 'newTabFront' : 'newTab';
  return event.shiftKey ? 'peek' : 'replace';
}
