// A page tab kept mounted while another tab is shown (PLAN.md P13.2). Its views render through a
// portal into a host element of their own, which sits in the views slot while the tab is shown
// and is taken out of the document while it is hidden. Editors, save queues and React state stay
// alive, so switching back shows the tab as it was, with nothing to load; while hidden, nothing
// in it can be clicked, focused, found or matched by a test.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './KeptTab.module.css';

interface Saved {
  /** Scroll offsets, which an element loses when it leaves the document. */
  scroll: Map<Element, { top: number; left: number }>;
  /** The element last focused in the tab (the editor, whose caret ProseMirror keeps). */
  focus: HTMLElement | null;
}

export function KeptTab({
  tabId,
  shown,
  slot,
  children,
}: {
  tabId: string;
  shown: boolean;
  slot: HTMLElement | null;
  children: ReactNode;
}) {
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.className = styles.host!;
    element.dataset.tabId = tabId;
    return element;
  });
  const saved = useRef<Saved | null>(null);
  // As a browser does, a tab gives the focus back to what was last focused in it, even when the
  // focus had already moved elsewhere (the sidebar, the tab strip) before it was hidden.
  const lastFocus = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) lastFocus.current = event.target;
    };
    host.addEventListener('focusin', onFocus);
    return () => host.removeEventListener('focusin', onFocus);
  }, [host]);

  // Before paint: the host goes in (offsets and focus put back) or comes out (offsets kept).
  useLayoutEffect(() => {
    if (!slot || !shown) return;
    slot.appendChild(host);
    const state = saved.current;
    saved.current = null;
    if (state) {
      for (const [element, { top, left }] of state.scroll) {
        element.scrollTop = top;
        element.scrollLeft = left;
      }
      if (state.focus?.isConnected) state.focus.focus({ preventScroll: true });
    }
    return () => {
      const scroll = new Map<Element, { top: number; left: number }>();
      for (const element of host.querySelectorAll('*')) {
        if (element.scrollTop !== 0 || element.scrollLeft !== 0) {
          scroll.set(element, { top: element.scrollTop, left: element.scrollLeft });
        }
      }
      const focus = lastFocus.current;
      saved.current = { scroll, focus: focus && host.contains(focus) ? focus : null };
      // Entrance animations (the page sliding in) are not run again when it comes back.
      host.dataset.keptReturned = '';
      host.remove();
    };
  }, [shown, slot, host]);

  return createPortal(children, host);
}
