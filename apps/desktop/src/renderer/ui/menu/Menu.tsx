// A small popup menu for ⋯ buttons and context menus (design/ui-prototype.html, `.menu`).
// Arrow keys move between items; an item with a submenu opens it on hover, → or Enter, and ←
// goes back. Escape or a click outside closes the whole menu.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon } from '../icon/Icon';
import type { IconName } from '../icon/icons';
import { fixedSpace, type FixedSpace } from '../zoom/css-zoom';
import styles from './Menu.module.css';

export interface MenuItem {
  label: string;
  /** Not called for an item with a submenu: hovering, Enter or → opens the submenu instead. */
  run(): void;
  disabled?: boolean;
  danger?: boolean;
  icon?: IconName;
  /** A round picture or coloured letter in place of the icon (people, profiles). */
  avatar?: { picture?: string; color: string };
  /** Grey text at the right, such as a shortcut. */
  hint?: string;
  /** Draws a separator line above this item. */
  separated?: boolean;
  /** A small grey heading above this item. */
  heading?: string;
  submenu?: MenuItem[];
  testId?: string;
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

const MENU_WIDTH = 228;

/** A menu's own items, not those of a submenu open inside it. */
function menuButtons(menu: HTMLElement | null): HTMLButtonElement[] {
  return [...(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])].filter(
    (button) => button.closest('[role="menu"]') === menu,
  );
}

/**
 * A label too long for the menu scrolls sideways while its item is hovered or focused, so the
 * menu keeps its width. The distance and a duration matching it go to CSS variables.
 */
function measureLabel(item: HTMLElement): void {
  const label = item.querySelector<HTMLElement>(`.${styles.label}`);
  if (!label) return;
  // The label's own scroll width: an inline element reports none.
  const hidden = label.scrollWidth - label.clientWidth;
  if (hidden <= 1) {
    delete label.dataset.overflow;
    return;
  }
  label.dataset.overflow = '';
  label.style.setProperty('--label-shift', `${-hidden}px`);
  label.style.setProperty('--label-scroll', `${Math.max(2, hidden / 30 + 1.2)}s`);
}

function Avatar({ label, avatar }: { label: string; avatar: { picture?: string; color: string } }) {
  return avatar.picture ? (
    <img className={styles.avatar} src={avatar.picture} alt="" draggable={false} />
  ) : (
    <span className={styles.avatar} style={{ background: avatar.color }} aria-hidden="true">
      {[...label.trim()][0]?.toUpperCase() ?? '?'}
    </span>
  );
}

export function MenuPopup({
  at,
  items,
  onClose,
  onBack,
  focusFirst = true,
  testId,
}: {
  at: { x: number; y: number };
  items: MenuItem[];
  /** Closes the whole menu (an item ran, Escape, a press outside). */
  onClose(): void;
  /** Set for a submenu: ← returns to the parent item. Its parent handles presses and Escape. */
  onBack?(): void;
  /** Moves the focus into the menu when it opens (a submenu opened by hover does not). */
  focusFirst?: boolean;
  testId?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const nested = onBack !== undefined;
  // How screen pixels map to the menu's own, known once it is in the page (before it is painted).
  const [space, setSpace] = useState<FixedSpace>(() => fixedSpace(null));
  useLayoutEffect(() => setSpace(fixedSpace(ref.current)), []);
  // The item whose submenu is open, and where it opens.
  const [sub, setSub] = useState<{ label: string; x: number; y: number; focus: boolean } | null>(
    null,
  );

  useEffect(() => {
    if (focusFirst) menuButtons(ref.current)[0]?.focus();
    if (nested) return;
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose, nested, focusFirst]);

  const ownButtons = () => menuButtons(ref.current);

  const openSub = (item: MenuItem, button: HTMLElement, focus: boolean) => {
    const rect = button.getBoundingClientRect();
    const fits = rect.right + 4 + MENU_WIDTH <= window.innerWidth;
    setSub({
      label: item.label,
      x: fits ? rect.right + 4 : rect.left - MENU_WIDTH - 4,
      y: rect.top - 5,
      focus,
    });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Keys pressed inside an open submenu belong to it.
    const target = event.target as HTMLElement;
    if (target.closest('[role="menu"]') !== ref.current) return;
    if (event.key === 'ArrowLeft' && onBack) {
      event.preventDefault();
      onBack();
      return;
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const buttons = ownButtons();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  };

  const rows = items.length + items.filter((item) => item.heading || item.separated).length * 0.7;
  // Inside a zoomed or pinched note page (PLAN.md P13.3, P13.4) the menu's pixels are the page's;
  // `at` and the window are in screen pixels.
  const left = Math.max(
    space.x(0) + 4,
    Math.min(space.x(at.x), space.x(window.innerWidth) - MENU_WIDTH),
  );
  const top = Math.max(
    space.y(0) + 4,
    Math.min(space.y(at.y), space.y(window.innerHeight) - rows * 31 - 16),
  );
  const subItems = sub ? items.find((item) => item.label === sub.label)?.submenu : undefined;

  return (
    <div
      ref={ref}
      className={styles.menu}
      role="menu"
      // Placed for MENU_WIDTH, it may not grow past the window's edge: a longer label is clipped
      // and scrolls on hover (measureLabel) instead.
      style={{ left, top, maxWidth: space.x(window.innerWidth) - left - 4 }}
      onKeyDown={onKeyDown}
      data-testid={testId}
    >
      {items.map((item) => (
        <div key={item.label} className={styles.entry}>
          {item.separated && <div className={styles.separator} role="separator" />}
          {item.heading && <div className={styles.heading}>{item.heading}</div>}
          <button
            type="button"
            role="menuitem"
            className={`${styles.item} ${item.danger ? styles.danger : ''}`}
            disabled={item.disabled}
            aria-haspopup={item.submenu ? 'menu' : undefined}
            aria-expanded={item.submenu ? sub?.label === item.label : undefined}
            data-testid={item.testId}
            // Mouse moves rather than enters: React's enter events miss menus portaled out of
            // an editor's node views.
            onMouseMove={(event) => {
              measureLabel(event.currentTarget);
              if (item.submenu) {
                if (sub?.label !== item.label) openSub(item, event.currentTarget, false);
              } else if (sub) {
                setSub(null);
              }
            }}
            onFocus={(event) => measureLabel(event.currentTarget)}
            onKeyDown={(event) => {
              if (item.submenu && (event.key === 'ArrowRight' || event.key === 'Enter')) {
                event.preventDefault();
                event.stopPropagation();
                openSub(item, event.currentTarget, true);
              }
            }}
            onClick={(event) => {
              if (item.submenu) {
                openSub(item, event.currentTarget, true);
                return;
              }
              onClose();
              item.run();
            }}
          >
            {item.avatar ? (
              <Avatar label={item.label} avatar={item.avatar} />
            ) : (
              item.icon && <Icon name={item.icon} />
            )}
            <span className={styles.label}>
              <span className={styles.labelText}>{item.label}</span>
            </span>
            {item.hint && <span className={styles.hint}>{item.hint}</span>}
            {item.submenu && (
              <span className={styles.chev}>
                <Icon name="chev" size={12} />
              </span>
            )}
          </button>
        </div>
      ))}
      {sub && subItems && (
        <MenuPopup
          key={sub.label}
          at={sub}
          items={subItems}
          focusFirst={sub.focus}
          onClose={onClose}
          onBack={() => {
            const label = sub.label;
            setSub(null);
            ownButtons()
              .find((button) => button.textContent === label)
              ?.focus();
          }}
        />
      )}
    </div>
  );
}
