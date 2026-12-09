// A small emoji grid for page and callout icons. Icons are plain text (an emoji), stored in
// `props.icon`.
import { useEffect, useRef } from 'react';
import styles from './IconPicker.module.css';

export const ICONS = [
  '📄',
  '📝',
  '📚',
  '📌',
  '📎',
  '📅',
  '📊',
  '📈',
  '🗂️',
  '🗒️',
  '💡',
  '⭐',
  '🔥',
  '✅',
  '❗',
  '❓',
  '🎯',
  '🚀',
  '🧭',
  '🧪',
  '🏠',
  '💼',
  '🎓',
  '💰',
  '🛒',
  '✈️',
  '🍜',
  '☕',
  '🎵',
  '🎮',
  '❤️',
  '🌱',
  '🌙',
  '☀️',
  '🐱',
  '🐶',
  '🔒',
  '🔑',
  '⚙️',
  '🧩',
];

/** The emoji grid and a remove button; `onPick(null)` removes the icon. */
export function IconChoices({ onPick }: { onPick(icon: string | null): void }) {
  return (
    <>
      <div className={styles.iconGrid}>
        {ICONS.map((icon) => (
          <button key={icon} type="button" data-icon={icon} onClick={() => onPick(icon)}>
            {icon}
          </button>
        ))}
      </div>
      <button type="button" className={styles.removeIcon} onClick={() => onPick(null)}>
        Remove icon
      </button>
    </>
  );
}

export function IconPicker({
  onPick,
  onClose,
}: {
  onPick(icon: string | null): void;
  onClose(): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [onClose]);
  return (
    <div ref={ref} className={styles.iconPicker} data-testid="icon-picker">
      <IconChoices onPick={onPick} />
    </div>
  );
}
