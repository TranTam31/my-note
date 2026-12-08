// Short notices at the bottom of the window (services/notices.ts), with an optional action.
import { dismiss, useNotices } from '../../services/notices';
import styles from './Notices.module.css';

export function Notices() {
  const notices = useNotices();
  if (notices.length === 0) return null;
  return (
    <div className={styles.notices} aria-live="polite">
      {notices.map((notice) => (
        <div
          key={notice.id}
          className={`${styles.notice} ${notice.tone === 'error' ? styles.noticeError : ''}`}
          data-testid="notice"
        >
          <span>{notice.message}</span>
          {notice.action && (
            <button
              type="button"
              data-testid="notice-action"
              onClick={() => {
                dismiss(notice.id);
                notice.action!.run();
              }}
            >
              {notice.action.label}
            </button>
          )}
          <button
            type="button"
            className={styles.noticeClose}
            aria-label="Dismiss"
            onClick={() => dismiss(notice.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
