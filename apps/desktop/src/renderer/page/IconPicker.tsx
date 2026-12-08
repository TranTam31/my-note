// A small emoji grid for page icons. Icons are plain text (an emoji), stored in `props.icon`.
import { useEffect, useRef } from 'react';
import styles from './IconPicker.module.css';

const ICONS = [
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
      <div className={styles.iconGrid}>
        {ICONS.map((icon) => (
          <button key={icon} type="button" onClick={() => onPick(icon)}>
            {icon}
          </button>
        ))}
      </div>
      <button type="button" className={styles.removeIcon} onClick={() => onPick(null)}>
        Remove icon
      </button>
    </div>
  );
}
