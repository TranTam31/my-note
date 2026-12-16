// The bar at the top of the main view (design/ui-prototype.html, `.topbar`): back and forward,
// the breadcrumb of the page, the save status, how many places link here, and the page menu.
// The active tab flows into it, so the breadcrumb reads as that tab's address.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { call } from '../../services/bridge';
import { useTarget } from '../../services/targets';
import { usePageZoom, useZoomFlash, zoomPages } from '../../services/zoom';
import { isJournal, useRevision } from '../../services/workspace';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import { Menu } from '../../ui/menu/Menu';
import { requestToday } from '../../page/journal/today';
import { setEditedPagesOn, useEditedPagesOn } from '../../services/edited-pages';
import { usePageLayoutPanel } from '../page-layout/PageLayoutPanel';
import { ManageTopics } from '../../dialogs/topics/ManageTopics';
import { Breadcrumbs } from './Breadcrumbs';
import { pageMenuItems } from './page-menu';
import { SaveStatus } from './SaveStatus';
import { ZoomIndicator } from './ZoomIndicator';
import styles from './View.module.css';

export interface ViewBarProps {
  pageId: string;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack(): void;
  onForward(): void;
}

export function ViewBar({ pageId, canGoBack, canGoForward, onBack, onForward }: ViewBarProps) {
  const target = useTarget(pageId);
  const journal = isJournal(pageId);
  // The Journal has no backlinks or page menu of its own (§14.3).
  const live = target?.state === 'live' && !journal;
  const zoom = usePageZoom();
  const zoomFlash = useZoomFlash('page');
  const menuRef = useRef<HTMLSpanElement>(null);
  const layout = usePageLayoutPanel(pageId, 'main');
  const editedPages = useEditedPagesOn();
  const [managingTopics, setManagingTopics] = useState(false);
  return (
    <header className={styles.bar} data-testid="view-bar">
      <div className={styles.nav}>
        <IconButton
          icon="back"
          label="Back"
          title="Back (Alt+Left)"
          data-testid="history-back"
          disabled={!canGoBack}
          onClick={onBack}
        />
        <IconButton
          icon="fwd"
          label="Forward"
          title="Forward (Alt+Right)"
          data-testid="history-forward"
          disabled={!canGoForward}
          onClick={onForward}
        />
      </div>
      {journal ? (
        <span
          className={[styles.crumbs, styles.current, styles.journalCrumb].join(' ')}
          data-testid="breadcrumb"
        >
          <Icon name="journal" size={14} />
          Journal
        </span>
      ) : (
        <Breadcrumbs key={pageId} pageId={pageId} />
      )}
      <SaveStatus />
      <div className={styles.actions}>
        <ZoomIndicator zoom={zoom} flash={zoomFlash} onChange={zoomPages} />
        {journal && (
          // The topic tree is defined on the Journal (§14.3); the topic view joins it in P14.7.
          <button
            type="button"
            className={styles.textButton}
            title="Manage the topics blocks and pages are tagged with"
            data-testid="journal-topics"
            onClick={() => setManagingTopics(true)}
          >
            <Icon name="hash" size={15} />
            Topics
          </button>
        )}
        {managingTopics &&
          // Over the whole window: the bar's own layer sits under the Journal's month headings.
          createPortal(<ManageTopics onClose={() => setManagingTopics(false)} />, document.body)}
        {journal && (
          // The switch is one setting for this device, for every Journal tab (§14.3).
          <button
            type="button"
            className={[styles.textButton, styles.toggleButton].join(' ')}
            title="Show the pages edited each day"
            aria-pressed={editedPages}
            data-testid="journal-edited"
            onClick={() => setEditedPagesOn(!editedPages)}
          >
            <Icon name="history" size={15} />
            Edited pages
          </button>
        )}
        {journal && (
          // design/journal.html: Today in the Journal's bar (Ctrl+J anywhere).
          <button
            type="button"
            className={[styles.textButton, styles.todayButton].join(' ')}
            title="Today (Ctrl+J)"
            data-testid="journal-today"
            onClick={requestToday}
          >
            <Icon name="today" size={15} />
            Today
          </button>
        )}
        {live && <BacklinkCount pageId={pageId} />}
        {live && (
          // `display: contents`: the span only lets the Page layout panel find the button.
          <span ref={menuRef} style={{ display: 'contents' }}>
            <Menu
              label="Page actions"
              testId="page-menu"
              className={styles.menuButton}
              items={() =>
                pageMenuItems(pageId, {
                  role: 'main',
                  onPageLayout: () => layout.open(menuRef.current?.querySelector('button') ?? null),
                })
              }
            >
              <Icon name="dots" />
            </Menu>
          </span>
        )}
        {layout.panel}
      </div>
    </header>
  );
}

/** "🔗 3": how many places link to the page; a click scrolls to "Linked from". */
function BacklinkCount({ pageId }: { pageId: string }) {
  const revision = useRevision();
  const [count, setCount] = useState<{ pageId: string; value: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void call('pages.backlinks', { id: pageId })
      .then((links) => {
        if (!cancelled) setCount({ pageId, value: links.length });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pageId, revision]);
  const value = count?.pageId === pageId ? count.value : 0;
  if (value === 0) return null;
  const label = `Linked from ${value === 1 ? '1 place' : `${value} places`}`;
  return (
    <button
      type="button"
      className={styles.textButton}
      title={label}
      aria-label={label}
      data-testid="backlink-count"
      onClick={() => {
        const section = document.querySelector<HTMLElement>(
          '[data-testid="main-view"] [data-testid="backlinks"]',
        );
        if (!section) return;
        if (section.dataset.open === 'false') {
          section.querySelector<HTMLButtonElement>('[data-testid="backlinks-toggle"]')?.click();
        }
        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }}
    >
      <Icon name="link" size={14} />
      {value}
    </button>
  );
}
