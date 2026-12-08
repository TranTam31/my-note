// The side peek (ARCHITECTURE.md §9.2): a second page beside the main view, resizable from its
// left edge, with Open as full page and Close.
import styles from './SidePeek.module.css';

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
        <button
          type="button"
          data-testid="peek-expand"
          onClick={onExpand}
          title="Open as full page"
        >
          ⤢ Open
        </button>
        <span className={styles.spacer} />
        <button
          type="button"
          data-testid="peek-close"
          aria-label="Close side peek"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {children}
    </aside>
  );
}
