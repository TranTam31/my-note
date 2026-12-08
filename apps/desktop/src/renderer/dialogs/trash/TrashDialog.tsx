// The trash (ARCHITECTURE.md §6.6): pages the user deleted, with Restore and Delete for good.
import { useEffect, useState } from 'react';
import type { TrashEntry } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import { howFromEvent, nav } from '../../services/navigation';
import { purgePages, restorePage } from '../../services/page-actions';
import { Button } from '../../ui/button/Button';
import { Dialog } from '../../ui/dialog/Dialog';
import styles from '../../ui/dialog/Dialog.module.css';
import own from './TrashDialog.module.css';
import { useRevision } from '../../services/workspace';
import { relativeTime } from '../../ui/when';

export function TrashDialog({ onClose }: { onClose(): void }) {
  const revision = useRevision();
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    void call('trash.list', {})
      .then((list) => {
        if (!cancelled) setEntries(list);
      })
      .catch(() => setEntries([]));
    return () => {
      cancelled = true;
    };
  }, [revision]);

  return (
    <Dialog label="Trash" heading onClose={onClose} testId="trash">
      <ul className={styles.list}>
        {entries === null && <li className={styles.empty}>Loading…</li>}
        {entries?.length === 0 && <li className={styles.empty}>The trash is empty.</li>}
        {entries?.map((entry) => (
          <li
            key={entry.id}
            className={own.trashRow}
            data-testid="trash-item"
            data-page-id={entry.id}
          >
            <button
              type="button"
              className={styles.option}
              onClick={(event) => {
                nav.openPage(entry.id, howFromEvent(event));
                onClose();
              }}
            >
              <span className={styles.optionIcon} aria-hidden="true">
                {entry.icon ?? '📄'}
              </span>
              <span className={styles.optionMain}>
                <span className={styles.optionTitle}>{entry.title || 'Untitled'}</span>
                <span className={styles.path}>
                  {entry.parentTitle !== null ? `In ${entry.parentTitle || 'Untitled'} · ` : ''}
                  Deleted {relativeTime(entry.deletedAt, now)}
                </span>
              </span>
            </button>
            <Button
              size="small"
              data-testid="trash-restore"
              onClick={() => void restorePage(entry.id)}
            >
              Restore
            </Button>
            {confirming === entry.id ? (
              <Button
                size="small"
                variant="danger"
                data-testid="trash-purge-confirm"
                onClick={() => {
                  setConfirming(null);
                  void purgePages([entry.id]);
                }}
              >
                Delete for good?
              </Button>
            ) : (
              <Button
                size="small"
                data-testid="trash-purge"
                onClick={() => setConfirming(entry.id)}
              >
                Delete
              </Button>
            )}
          </li>
        ))}
      </ul>
      {entries && entries.length > 0 && (
        <div className={styles.footer}>
          {confirming === '*' ? (
            <Button
              size="small"
              variant="danger"
              data-testid="trash-empty-confirm"
              onClick={() => {
                setConfirming(null);
                void purgePages();
              }}
            >
              Delete every page in the trash for good?
            </Button>
          ) : (
            <Button size="small" data-testid="trash-empty" onClick={() => setConfirming('*')}>
              Empty trash
            </Button>
          )}
        </div>
      )}
    </Dialog>
  );
}
