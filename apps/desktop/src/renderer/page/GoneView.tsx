// A page that is in the trash or deleted for good, shown inside its tab (design/ui-prototype.html,
// `.gone-view`): what happened, and what can be done about it.
import { displayTitle, useTarget } from '../services/targets';
import { Button } from '../ui/button/Button';
import styles from './GoneView.module.css';

export interface GoneViewProps {
  pageId: string;
  reason: 'trash' | 'missing';
  onRestore(): void;
  /** Main view only: the tab's history has somewhere to go back to. */
  onBack?: (() => void) | undefined;
  /** Main view only. */
  onCloseTab?: (() => void) | undefined;
}

export function GoneView({ pageId, reason, onRestore, onBack, onCloseTab }: GoneViewProps) {
  const target = useTarget(pageId);
  const title = target && target.state !== 'missing' ? displayTitle(target) : null;
  return (
    <div className={styles.gone} role="status" data-testid="page-gone" data-reason={reason}>
      <div className={styles.icon} aria-hidden="true">
        {reason === 'trash' ? (target?.icon ?? '📄') : '🕳️'}
      </div>
      {reason === 'trash' ? (
        <>
          <h2>{title ? `“${title}” is in the trash` : 'This page is in the trash'}</h2>
          <p>Restore it to keep working here, or close this tab.</p>
        </>
      ) : (
        <>
          <h2>This page was deleted</h2>
          <p>It is no longer in the trash. Links to it now show as missing.</p>
        </>
      )}
      <div className={styles.row}>
        {reason === 'trash' && (
          <Button variant="primary" icon="restore" onClick={onRestore}>
            Restore
          </Button>
        )}
        {reason === 'missing' && onBack && (
          <Button icon="back" onClick={onBack}>
            Go back
          </Button>
        )}
        {onCloseTab && (
          <Button variant={reason === 'missing' ? 'primary' : 'outline'} onClick={onCloseTab}>
            Close tab
          </Button>
        )}
      </div>
    </div>
  );
}
