// The side peek (ARCHITECTURE.md §9.2): a second page beside the main view, resizable from its
// left edge, with Open as full page and Close.
import styles from './SidePeek.module.css';
import { IconButton } from '../../ui/button/IconButton';

export function SidePeek({
  width,
  onResize,
  onClose,
  onExpand,
  children,
}: {
  width: number;
  onResize(width: number): void;
  onClose(): void;
  onExpand(): void;
  children: React.ReactNode;
}) {
  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const move = (e: MouseEvent) => onResize(width + (startX - e.clientX));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  return (
    <aside className={styles.peek} style={{ width }} data-testid="side-peek">
      <div className={styles.resizer} onMouseDown={startResize} aria-hidden="true" />
      <div className={styles.peekBar}>
        <IconButton
          icon="expand"
          label="Open as full page"
          data-testid="peek-expand"
          onClick={onExpand}
        />
        <span className={styles.spacer} />
        <IconButton
          icon="x"
          label="Close side peek"
          title="Close (Esc)"
          data-testid="peek-close"
          onClick={onClose}
        />
      </div>
      {children}
    </aside>
  );
}
