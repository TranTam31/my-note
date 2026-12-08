// The trash (ARCHITECTURE.md §6.6): pages the user deleted, with Restore and Delete for good.
import { useEffect, useState } from 'react';
import type { TrashEntry } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import { howFromEvent, nav } from '../../services/navigation';
import { purgePages, restorePage } from '../../services/page-actions';
import styles from '../../ui/dialog/Dialog.module.css';
import own from './TrashDialog.module.css';
import { useRevision } from '../../services/workspace';

export function TrashDialog({ onClose }: { onClose(): void }) {
  const revision = useRevision();
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={styles.dialog} role="dialog" aria-label="Trash" data-testid="trash">
        <div className={styles.heading}>
          Trash
          <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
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
                <span>
                  {entry.icon ?? '📄'} {entry.title || 'Untitled'}
                </span>
                <span className={styles.path}>
                  {entry.parentTitle !== null ? `In ${entry.parentTitle || 'Untitled'} · ` : ''}
                  {new Date(entry.deletedAt).toLocaleString()}
                </span>
              </button>
              <button
                type="button"
                className={styles.small}
                data-testid="trash-restore"
                onClick={() => void restorePage(entry.id)}
              >
                Restore
              </button>
              {confirming === entry.id ? (
                <button
                  type="button"
                  className={`${styles.small} ${styles.danger}`}
                  data-testid="trash-purge-confirm"
                  onClick={() => {
                    setConfirming(null);
                    void purgePages([entry.id]);
                  }}
                >
                  Delete for good?
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.small}
                  data-testid="trash-purge"
                  onClick={() => setConfirming(entry.id)}
                >
                  Delete
                </button>
              )}
            </li>
          ))}
        </ul>
        {entries && entries.length > 0 && (
          <div className={styles.footer}>
            {confirming === '*' ? (
              <button
                type="button"
                className={`${styles.small} ${styles.danger}`}
                data-testid="trash-empty-confirm"
                onClick={() => {
                  setConfirming(null);
                  void purgePages();
                }}
              >
                Delete every page in the trash for good?
              </button>
            ) : (
              <button
                type="button"
                className={styles.small}
                data-testid="trash-empty"
                onClick={() => setConfirming('*')}
              >
                Empty trash
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
