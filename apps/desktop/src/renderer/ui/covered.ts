// Whether something MyNote draws may lie over the main view: a dialog, a menu, or the floating
// sidebar. A web tab's page is a native view above the window's own drawing (PLAN.md P12.2), so
// while this is true it shows a snapshot instead.
import { useSyncExternalStore } from 'react';

const COVERS = '[role="dialog"], [role="menu"], [data-testid="sidebar"][data-state="floating"]';

export function isCovered(): boolean {
  return document.querySelector(COVERS) !== null;
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['role', 'data-state'],
  });
  return () => observer.disconnect();
}

/** Follows `isCovered()` while the calling component is mounted. */
export function useCovered(): boolean {
  return useSyncExternalStore(subscribe, isCovered);
}
