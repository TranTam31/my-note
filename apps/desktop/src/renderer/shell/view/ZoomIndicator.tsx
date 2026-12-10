// The zoom indicator in a view's bar (PLAN.md P13.3), like Chrome's: a magnifier pill while the
// page is not at 100 %. Each change opens it for a moment to show "110 %  −  +  Reset"; a click
// keeps it open until a click elsewhere or Escape. It opens inside the bar rather than as a
// bubble below it: a web tab's page is a native view drawn over anything below the bar.
import { useEffect, useRef, useState } from 'react';
import { zoomPercent, type ZoomChange } from '../../../shared/zoom';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import styles from './ZoomIndicator.module.css';

/** How long the controls stay after a change, as in Chrome. */
export const ZOOM_FLASH_MS = 1500;

export interface ZoomIndicatorProps {
  zoom: number;
  /** Bumped on each change the person asks for: the controls open. */
  flash: number;
  onChange(change: ZoomChange): void;
}

export function ZoomIndicator({ zoom, flash, onChange }: ZoomIndicatorProps) {
  const root = useRef<HTMLDivElement>(null);
  const [flashing, setFlashing] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const seen = useRef(flash);

  useEffect(() => {
    if (flash === seen.current) return;
    seen.current = flash;
    setFlashing(true);
    const timer = window.setTimeout(() => setFlashing(false), ZOOM_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flash]);

  useEffect(() => {
    if (!pinned) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setPinned(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPinned(false);
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [pinned]);

  const open = flashing || pinned || hovered;
  if (zoom === 1 && !open) return null;
  const percent = `${zoomPercent(zoom)} %`;
  return (
    <div
      ref={root}
      className={styles.zoom}
      data-testid="zoom-indicator"
      data-open={open || undefined}
      data-zoom={zoomPercent(zoom)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        className={styles.pill}
        aria-label={`Zoom: ${percent}`}
        title={`Zoom: ${percent}`}
        aria-expanded={open}
        data-testid="zoom-pill"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setPinned((value) => !value)}
      >
        <Icon name="search" size={14} />
        {open && <span className={styles.percent}>{percent}</span>}
      </button>
      {open && (
        <>
          <IconButton
            icon="minus"
            label="Zoom out"
            title="Zoom out (Ctrl+−)"
            size="small"
            data-testid="zoom-out"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange('out')}
          />
          <IconButton
            icon="plus"
            label="Zoom in"
            title="Zoom in (Ctrl++)"
            size="small"
            data-testid="zoom-in"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange('in')}
          />
          <button
            type="button"
            className={styles.reset}
            title="Reset (Ctrl+0)"
            data-testid="zoom-reset"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onChange('reset')}
          >
            Reset
          </button>
        </>
      )}
    </div>
  );
}
