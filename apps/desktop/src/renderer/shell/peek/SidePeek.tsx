// The side peek (ARCHITECTURE.md §9.2, design/ui-prototype.html "Side peek"): a second page beside
// the main view, which makes room for it. Its bar has Close, Open as full page, the peek's own
// save status and the page menu. The left edge is a separator: drag it, use the arrow keys, or
// double-click it to go back to the default width.
import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useTarget } from '../../services/targets';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import { Menu } from '../../ui/menu/Menu';
import { usePageLayoutPanel } from '../page-layout/PageLayoutPanel';
import { DEFAULT_PEEK_WIDTH, MAX_PEEK_WIDTH, MIN_PEEK_WIDTH } from '../tabs/tabs';
import { pageMenuItems } from '../view/page-menu';
import { LockedBadge } from '../view/LockedBadge';
import { SaveStatus } from '../view/SaveStatus';
import styles from './SidePeek.module.css';

/** One arrow key press; with Shift, four times as much. */
const KEY_STEP = 16;

export interface SidePeekProps {
  pageId: string;
  width: number;
  onResize(width: number): void;
  onClose(): void;
  onExpand(): void;
  children: ReactNode;
}

export function SidePeek({ pageId, width, onResize, onClose, onExpand, children }: SidePeekProps) {
  const target = useTarget(pageId);
  const menuRef = useRef<HTMLSpanElement>(null);
  const layout = usePageLayoutPanel(pageId, 'peek');
  const [resizing, setResizing] = useState(false);

  const startResize = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    handle.focus();
    const startX = event.clientX;
    const startWidth = width;
    setResizing(true);
    const move = (e: globalThis.PointerEvent) => onResize(startWidth + (startX - e.clientX));
    const end = () => {
      setResizing(false);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? KEY_STEP * 4 : KEY_STEP;
    let next: number | null = null;
    // The separator is on the peek's left: moving it left makes the peek wider.
    if (event.key === 'ArrowLeft') next = width + step;
    else if (event.key === 'ArrowRight') next = width - step;
    else if (event.key === 'Home') next = MIN_PEEK_WIDTH;
    else if (event.key === 'End') next = MAX_PEEK_WIDTH;
    else if (event.key === 'Enter') next = DEFAULT_PEEK_WIDTH;
    if (next === null) return;
    event.preventDefault();
    onResize(next);
  };

  return (
    <aside
      className={`${styles.peek} ${resizing ? styles.resizing : ''}`}
      style={{ width }}
      data-testid="side-peek"
      aria-label="Side peek"
    >
      <div
        className={styles.resizer}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side peek"
        aria-valuenow={width}
        aria-valuemin={MIN_PEEK_WIDTH}
        aria-valuemax={MAX_PEEK_WIDTH}
        tabIndex={0}
        title="Drag to resize · double-click to reset"
        data-testid="peek-resize"
        onPointerDown={startResize}
        onDoubleClick={() => onResize(DEFAULT_PEEK_WIDTH)}
        onKeyDown={onKeyDown}
      />
      <span className={styles.size} aria-hidden="true" data-testid="peek-size">
        {width} px
      </span>
      <div className={styles.peekBar}>
        <IconButton
          icon="dchev-left"
          label="Close side peek"
          className={styles.close}
          data-testid="peek-close"
          onClick={onClose}
        />
        <IconButton
          icon="expand"
          label="Open as full page"
          data-testid="peek-expand"
          onClick={onExpand}
        />
        <span className={styles.spacer} />
        <SaveStatus statusKey={`peek:${pageId}`} testId="peek-save-status" />
        {target?.state === 'live' && target.locked && (
          <LockedBadge pageId={pageId} testId="peek-locked" />
        )}
        {/* A term is changed from its own view (§14.6): no page menu. */}
        {target?.state === 'live' && target.type !== 'term' && (
          // `display: contents`: the span only lets the Page layout panel find the button.
          <span ref={menuRef} style={{ display: 'contents' }}>
            <Menu
              label="Page actions"
              testId="peek-menu"
              className={styles.menuButton}
              items={() =>
                pageMenuItems(pageId, {
                  role: 'peek',
                  lock: target.type === 'page' ? { locked: target.locked === true } : undefined,
                  onPageLayout: () => layout.open(menuRef.current?.querySelector('button') ?? null),
                })
              }
            >
              <Icon name="dots" />
            </Menu>
          </span>
        )}
        {layout.panel}
      </div>
      {children}
    </aside>
  );
}
