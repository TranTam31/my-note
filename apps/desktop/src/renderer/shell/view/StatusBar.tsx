// The status bar under the views: the data worker's state and the save status of the open
// editors (ARCHITECTURE.md §8.3).
import { useSaveStatus } from '../../editor/saving/save-status';
import type { SaveStatus } from '../../editor/saving/save-queue';
import styles from './StatusBar.module.css';

export function StatusBar({
  workerState,
  children,
}: {
  workerState: string;
  children: React.ReactNode;
}) {
  const { status, retry } = useSaveStatus();
  return (
    <footer className={styles.status}>
      <span data-testid="worker-status" data-state={workerState}>
        {children}
      </span>
      <span className={styles.spacer} />
      <SaveText status={status} retry={retry} />
    </footer>
  );
}

function SaveText({ status, retry }: { status: SaveStatus; retry: (() => void) | null }) {
  const label = (() => {
    switch (status.state) {
      case 'idle':
        return null;
      case 'saving':
        return <span>Saving…</span>;
      case 'saved':
        return <span>Saved</span>;
      case 'error':
        return (
          <span className={styles.error} title={status.error.message}>
            Not saved ·{' '}
            <button
              type="button"
              className={styles.link}
              onClick={() => retry?.()}
              disabled={!retry}
            >
              Retry
            </button>
          </span>
        );
    }
  })();
  return (
    <span data-testid="save-status" data-state={status.state}>
      {label}
    </span>
  );
}
