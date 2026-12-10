// The top of a screen without the tab row (startup, the password screen): the window's title bar,
// so the window can still be moved and Windows' window buttons have their row (PLAN.md P13.1).
import styles from './DragStrip.module.css';

export function DragStrip() {
  return <div className={styles.strip} aria-hidden="true" data-testid="window-drag-strip" />;
}
