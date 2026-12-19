// A panel that opens under a button (filters, sorts, property menus, option pickers). It closes on
// a click outside or Escape. Fixed position, so a scrolling page or table does not clip it.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ISLAND_ATTRIBUTE } from '../islands';
import { fixedSpace } from '../zoom/css-zoom';
import styles from './Popover.module.css';

export interface Anchor {
  x: number;
  y: number;
}

export function anchorBelow(element: Element): Anchor {
  const rect = element.getBoundingClientRect();
  return { x: rect.left, y: rect.bottom + 4 };
}

export function Popover({
  at,
  onClose,
  children,
  testId,
  width = 320,
  above = false,
}: {
  at: Anchor;
  /** Opens above the anchor (its bottom edge at `at.y`) instead of below it. */
  above?: boolean;
  onClose(): void;
  children: ReactNode;
  testId?: string;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 0;
    // Inside a zoomed or pinched note page (PLAN.md P13.3, P13.4) its own pixels are the page's:
    // the anchor and the window are in screen pixels.
    const space = fixedSpace(ref.current);
    setPosition({
      left: Math.max(
        space.x(0) + 8,
        Math.min(space.x(at.x), space.x(window.innerWidth) - width - 8),
      ),
      top: Math.max(
        space.y(0) + 8,
        Math.min(space.y(at.y) - (above ? height : 0), space.y(window.innerHeight) - height - 8),
      ),
    });
  }, [at.x, at.y, width, above]);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (ref.current?.contains(target)) return;
      // A panel opened from inside this one (an option picker) counts as inside.
      if (target?.closest?.('[data-popover]')) return;
      onClose();
    };
    // Escape closes it wherever the focus is (an input inside reverts its draft first).
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      className={styles.popover}
      style={{ ...position, width }}
      data-popover=""
      data-testid={testId}
      {...{ [ISLAND_ATTRIBUTE]: '' }}
    >
      {children}
    </div>
  );
}
