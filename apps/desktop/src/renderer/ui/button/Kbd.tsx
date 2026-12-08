// A keyboard shortcut shown beside a command, e.g. "Ctrl K".
import styles from './Button.module.css';

export function Kbd({ children, className }: { children: string; className?: string }) {
  return <kbd className={`${styles.kbd} ${className ?? ''}`}>{children}</kbd>;
}
