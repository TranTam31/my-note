// Paste report (ARCHITECTURE.md §11.1): what a paste could not keep exactly. An incomplete paste
// shows a notice; its Details button opens this dialog. Never shown for a complete paste.
import { useEffect, useSyncExternalStore } from 'react';
import { notify } from '../../services/notices';
import styles from '../../ui/dialog/Dialog.module.css';

export interface PasteReportItem {
  code: string;
  message: string;
}

let current: PasteReportItem[] | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

function open(items: PasteReportItem[]): void {
  current = items;
  emit();
}

function close(): void {
  current = null;
  emit();
}

/** Tells the user a paste was incomplete; does nothing when there is nothing to report. */
export function reportPaste(items: readonly PasteReportItem[]): void {
  if (items.length === 0) return;
  const list = [...items];
  notify(
    {
      message: `Pasted with ${list.length} problem${list.length === 1 ? '' : 's'}.`,
      action: { label: 'Details', run: () => open(list) },
    },
    12_000,
  );
}

export function PasteReport() {
  const items = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  useEffect(() => {
    if (!items) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [items]);
  if (!items) return null;
  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-label="Paste report"
        data-testid="paste-report"
      >
        <div className={styles.heading}>
          Paste report
          <button type="button" className={styles.close} aria-label="Close" onClick={close}>
            ×
          </button>
        </div>
        <ul className={styles.list}>
          {items.map((item, index) => (
            <li
              key={index}
              className={styles.empty}
              data-testid="paste-issue"
              data-code={item.code}
            >
              {item.message}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
