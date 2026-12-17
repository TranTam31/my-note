// A modal dialog (design/ui-prototype.html): a scrim over the window and a panel near the top.
// Escape, a click on the scrim and the optional close button dismiss it, and the focus goes back
// to where it was. Tab and Shift+Tab stay inside the panel while it is open.
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { IconButton } from '../button/IconButton';
import styles from './Dialog.module.css';

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  /** The accessible name; also the heading when `heading` is set. */
  label: string;
  /** Shows the label as a heading row with a close button. */
  heading?: boolean;
  onClose(): void;
  testId?: string;
  width?: number;
  /** A panel filling the window below the title bar, with a margin (the image viewer). */
  large?: boolean;
  children: ReactNode;
}

export function Dialog({
  label,
  heading = false,
  onClose,
  testId,
  width,
  large = false,
  children,
}: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);
  // Captured before the dialog takes the focus, so dismissing gives it back.
  const [previous] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );

  const dismiss = () => {
    onClose();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  };
  const onEscape = useEffectEvent(dismiss);

  useEffect(() => {
    const element = panel.current;
    if (element && !element.contains(document.activeElement)) element.focus();
    const onKey = (event: KeyboardEvent) => {
      // A handler inside (an input reverting a draft, a menu) may have taken Escape already.
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onEscape();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const trapTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panel.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className={large ? `${styles.scrim} ${styles.largeScrim}` : styles.scrim}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div
        ref={panel}
        className={large ? styles.large : styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-testid={testId}
        tabIndex={-1}
        style={width ? { width: `min(${width}px, calc(100vw - 32px))` } : undefined}
        onKeyDown={trapTab}
      >
        {heading && (
          <div className={styles.heading}>
            <span>{label}</span>
            <IconButton icon="x" label="Close" size="small" onClick={dismiss} />
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
