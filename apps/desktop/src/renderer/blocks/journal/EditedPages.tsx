// Edited pages under a Journal day (ARCHITECTURE.md §14.3, design/journal.html `.act`): one row
// per page edited that day, with its icon, title, path and counts. Frame chrome outside the
// editable slot, so typing never reaches it. A click opens the page in the side peek with that
// day's changes tinted; Ctrl or the middle button opens it in a new tab.
import type { MouseEvent } from 'react';
import { showDayChanges, useEditedDay, type EditedPageRow } from '../../services/edited-pages';
import { howFromEvent, nav } from '../../services/navigation';
import { Icon } from '../../ui/icon/Icon';
import styles from './journal.module.css';

export function EditedPages({ date }: { date: string }) {
  const day = useEditedDay(date);
  if (!day) return null;
  return (
    <div
      className={styles.edited}
      contentEditable={false}
      data-no-box-select
      data-testid="edited-pages"
      data-approximate={day.approximate ? 'true' : undefined}
    >
      <div className={styles.editedLabel}>
        <Icon name="history" size={12} />
        Edited pages
        {day.approximate && (
          <span
            className={styles.approximate}
            title="Before history was kept: from the pages’ created and edited times"
          >
            ≈ approximate
          </span>
        )}
      </div>
      {day.pages.map((page) => (
        <EditedRow key={page.pageId} date={date} page={page} />
      ))}
    </div>
  );
}

function EditedRow({ date, page }: { date: string; page: EditedPageRow }) {
  const open = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const how = howFromEvent(event);
    showDayChanges(page.pageId, date);
    nav.openPage(page.pageId, how === 'replace' ? 'peek' : how);
  };
  const title = page.title || 'Untitled';
  return (
    <button
      type="button"
      className={styles.editedRow}
      data-testid="edited-page"
      data-page-id={page.pageId}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={open}
      onAuxClick={(event) => event.button === 1 && open(event)}
    >
      <span aria-hidden="true">{page.icon ?? '📄'}</span>
      <span className={styles.editedTitle}>{title}</span>
      <span className={styles.editedPath}>{page.path.join(' › ')}</span>
      <span className={styles.counts}>
        {page.added > 0 && (
          <span className={styles.added} title={`${page.added} added`}>
            +{page.added}
          </span>
        )}
        {page.changed > 0 && (
          <span className={styles.changed} title={`${page.changed} changed`}>
            ~{page.changed}
          </span>
        )}
        {page.removed > 0 && (
          <span className={styles.removed} title={`${page.removed} removed`}>
            −{page.removed}
          </span>
        )}
      </span>
    </button>
  );
}
