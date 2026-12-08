// Whether the open editors' changes are saved (ARCHITECTURE.md §8.3): a dot and a word in the
// view bar. Nothing shows before the first change; a failure offers Retry.
import { useSaveStatus } from '../../editor/saving/save-status';
import styles from './View.module.css';

export function SaveStatus() {
  const { status, retry } = useSaveStatus();
  return (
    <div
      className={styles.saveStatus}
      data-testid="save-status"
      data-state={status.state}
      role="status"
      title={status.state === 'error' ? status.error.message : undefined}
    >
      {status.state !== 'idle' && <span className={styles.saveDot} aria-hidden="true" />}
      {status.state === 'saving' && <span>Saving…</span>}
      {status.state === 'saved' && <span>Saved</span>}
      {status.state === 'error' && (
        <span>
          Not saved ·{' '}
          <button
            type="button"
            className={styles.retry}
            onClick={() => retry?.()}
            disabled={!retry}
          >
            Retry
          </button>
        </span>
      )}
    </div>
  );
}
