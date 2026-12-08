// Whether the sidebar is open, kept per device in localStorage like the tree's expansion
// (docs/UI-REDESIGN.md stage 4). While it is closed, hovering the left edge or the open button
// shows it floating over the page until the pointer leaves it.
import { useCallback, useEffect, useRef, useState } from 'react';

const OPEN_KEY = 'mynote-sidebar-open';
/** How long the floating sidebar stays after the pointer leaves it. */
const FLOAT_HIDE_MS = 280;

function loadOpen(): boolean {
  return window.localStorage.getItem(OPEN_KEY) !== 'false';
}

/** A menu or dialog opened from the floating sidebar keeps it up. */
function popupOpen(): boolean {
  return document.querySelector('[role="menu"], [role="dialog"]') !== null;
}

export interface SidebarState {
  open: boolean;
  floating: boolean;
  toggle(): void;
  /** Pointer entered the left edge, the open button or the floating sidebar. */
  enter(): void;
  /** Pointer left one of them. */
  leave(): void;
}

export function useSidebar(): SidebarState {
  const [open, setOpen] = useState(loadOpen);
  const [floating, setFloating] = useState(false);
  const hideTimer = useRef<number | undefined>(undefined);

  const toggle = useCallback(() => {
    window.clearTimeout(hideTimer.current);
    setFloating(false);
    setOpen((current) => {
      window.localStorage.setItem(OPEN_KEY, String(!current));
      return !current;
    });
  }, []);

  const enter = useCallback(() => {
    window.clearTimeout(hideTimer.current);
    if (!open) setFloating(true);
  }, [open]);

  const leave = useCallback(() => {
    window.clearTimeout(hideTimer.current);
    const hide = () => {
      if (popupOpen()) hideTimer.current = window.setTimeout(hide, FLOAT_HIDE_MS);
      else setFloating(false);
    };
    hideTimer.current = window.setTimeout(hide, FLOAT_HIDE_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  return { open, floating: floating && !open, toggle, enter, leave };
}
