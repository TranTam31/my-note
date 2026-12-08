// A small popup menu for ⋯ buttons and tab context menus (design/ui-prototype.html, `.menu`).
// Arrow keys move between items; Escape or a click outside closes it.
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon } from '../icon/Icon';
import type { IconName } from '../icon/icons';
import styles from './Menu.module.css';

export interface MenuItem {
  label: string;
  run(): void;
  disabled?: boolean;
  danger?: boolean;
  icon?: IconName;
  /** Draws a separator line above this item. */
  separated?: boolean;
}

export interface MenuProps {
  label: string;
  items(): MenuItem[];
  children: ReactNode;
  className?: string;
  testId?: string;
}

export function Menu({ label, items, children, className, testId }: MenuProps) {
  const [open, setOpen] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        data-testid={testId}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setOpen({ x: rect.left, y: rect.bottom + 2 });
        }}
      >
        {children}
      </button>
      {open && <MenuPopup at={open} items={items()} onClose={() => setOpen(null)} />}
    </>
  );
}

export function MenuPopup({
  at,
  items,
  onClose,
}: {
  at: { x: number; y: number };
  items: MenuItem[];
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);
  const left = Math.min(at.x, window.innerWidth - 228);
  const top = Math.min(at.y, window.innerHeight - items.length * 31 - 16);
  const moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0 || !ref.current) return;
    event.preventDefault();
    const buttons = [...ref.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  };
  return (
    <div ref={ref} className={styles.menu} role="menu" style={{ left, top }} onKeyDown={moveFocus}>
      {items.map((item) => (
        <div key={item.label} className={styles.entry}>
          {item.separated && <div className={styles.separator} role="separator" />}
          <button
            type="button"
            role="menuitem"
            className={`${styles.item} ${item.danger ? styles.danger : ''}`}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            {item.icon && <Icon name={item.icon} />}
            {item.label}
          </button>
        </div>
      ))}
    </div>
  );
}
