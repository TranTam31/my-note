// Whether the open editors' changes are saved (ARCHITECTURE.md §8.3): a dot and a word in the
// view bar, or one editor's in the side peek's bar. Nothing shows before the first change; a
// failure offers Retry.
import { useEditorStatus, useSaveStatus } from '../../editor/saving/save-status';
import styles from './View.module.css';

export function SaveStatus({ statusKey, testId = 'save-status' }: SaveStatusProps) {
  return statusKey ? (
    <EditorSaveStatus statusKey={statusKey} testId={testId} />
  ) : (
    <AllSaveStatus testId={testId} />
  );
}

export interface SaveStatusProps {
  /** One editor (`<role>:<pageId>`); every open editor when left out. */
  statusKey?: string;
  testId?: string;
}

function AllSaveStatus({ testId }: { testId: string }) {
  return <StatusView {...useSaveStatus()} testId={testId} />;
}

function EditorSaveStatus({ statusKey, testId }: { statusKey: string; testId: string }) {
  return <StatusView {...useEditorStatus(statusKey)} testId={testId} />;
}

function StatusView({
  status,
  retry,
  testId,
}: ReturnType<typeof useSaveStatus> & { testId: string }) {
  return (
    <div
      className={styles.saveStatus}
      data-testid={testId}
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
