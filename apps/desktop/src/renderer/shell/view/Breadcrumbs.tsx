// The breadcrumb of the page in the main view: the pages above it, then the page itself. A page
// in the trash reads "Trash / title", struck through; a deleted page shows its last known title.
import { useEffect, useState } from 'react';
import type { PagePath } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import { howFromEvent, nav } from '../../services/navigation';
import { displayTitle, useTarget } from '../../services/targets';
import { useRevision } from '../../services/workspace';
import { Icon } from '../../ui/icon/Icon';
import styles from './View.module.css';

export function Breadcrumbs({ pageId }: { pageId: string }) {
  const revision = useRevision();
  const target = useTarget(pageId);
  const [path, setPath] = useState<{ pageId: string; value: PagePath } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void call('pages.path', { id: pageId })
      .then((value) => {
        if (!cancelled) setPath({ pageId, value });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pageId, revision]);
  const current = path?.pageId === pageId ? path.value : null;
  const state = target?.state ?? current?.state ?? 'live';
  const gone = state !== 'live';
  const ancestors = gone ? [] : (current?.ancestors ?? []);

  return (
    <nav className={styles.crumbs} aria-label="Breadcrumb" data-testid="breadcrumb">
      {state === 'trash' && (
        <>
          <span className={`${styles.crumb} ${styles.static}`}>
            <Icon name="trash" size={13} />
            Trash
          </span>
          <span className={styles.separator} aria-hidden="true">
            /
          </span>
        </>
      )}
      {ancestors.map((page) => (
        <span key={page.id} className={styles.crumbItem}>
          <button
            type="button"
            className={styles.crumb}
            onClick={(event) =>
              // A database opens its page at the database.
              page.database
                ? nav.openBlock(page.id, howFromEvent(event))
                : nav.openPage(page.id, howFromEvent(event))
            }
          >
            {page.icon && <span aria-hidden="true">{page.icon}</span>}
            <span className={styles.crumbTitle}>
              {page.title || (page.database ? 'Untitled database' : 'Untitled')}
            </span>
          </button>
          <span className={styles.separator} aria-hidden="true">
            /
          </span>
        </span>
      ))}
      {target !== undefined && (
        <span
          className={`${styles.crumb} ${styles.static} ${styles.current} ${gone ? styles.gone : ''}`}
          aria-current="page"
        >
          <span aria-hidden="true">{target.icon ?? '📄'}</span>
          <span className={styles.crumbTitle}>{displayTitle(target)}</span>
        </span>
      )}
    </nav>
  );
}
