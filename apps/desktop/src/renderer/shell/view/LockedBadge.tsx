// The "Locked" button in a locked page's bar (§6.3), as in Notion: it says why the page takes no
// typing, and a click unlocks it.
import { setPageLocked } from '../../services/page-actions';
import { Icon } from '../../ui/icon/Icon';
import styles from './View.module.css';

export function LockedBadge({ pageId, testId }: { pageId: string; testId: string }) {
  return (
    <button
      type="button"
      className={styles.textButton}
      title="This page is locked against editing. Click to unlock it."
      data-testid={testId}
      onClick={() => void setPageLocked(pageId, false)}
    >
      <Icon name="lock" size={15} />
      Locked
    </button>
  );
}
