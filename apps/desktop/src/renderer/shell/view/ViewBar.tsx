// The bar at the top of the main view (design/ui-prototype.html, `.topbar`): back and forward,
// the breadcrumb of the page, the save status, how many places link here, and the page menu.
// The active tab flows into it, so the breadcrumb reads as that tab's address.
import {
  isoWeek,
  localDate,
  monthKey,
  parseMonthKey,
  topicLabel,
  topicOutline,
  weekMonth,
  weekStartOf,
} from '@mynote/model';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { JournalMode, StudyMode } from '../../../shared/bridge';
import { howFromEvent, nav } from '../../services/navigation';
import { currentTopics, reloadTopics, useTopics } from '../../services/topics';
import { call } from '../../services/bridge';
import { useTarget } from '../../services/targets';
import { usePageZoom, useZoomFlash, zoomPages } from '../../services/zoom';
import { isJournal, isStudy, useRevision } from '../../services/workspace';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import { Menu } from '../../ui/menu/Menu';
import { requestToday } from '../../page/journal/today';
import { setEditedPagesOn, useEditedPagesOn } from '../../services/edited-pages';
import { usePageLayoutPanel } from '../page-layout/PageLayoutPanel';
import { ManageTopics } from '../../dialogs/topics/ManageTopics';
import { Breadcrumbs } from './Breadcrumbs';
import { journalMenuItems } from './journal-menu';
import { LockedBadge } from './LockedBadge';
import { pageMenuItems } from './page-menu';
import { SaveStatus } from './SaveStatus';
import { ZoomIndicator } from './ZoomIndicator';
import styles from './View.module.css';

export interface ViewBarProps {
  pageId: string;
  /** A Journal tab's month, year or topic; its weeks when left out (§14.3). */
  journal?: JournalMode | undefined;
  /** A Journal tab: the Monday of the week at the top of its weeks. */
  journalWeek?: string | undefined;
  /** A study tab's vocabulary view (§14.6). */
  study?: StudyMode | undefined;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack(): void;
  onForward(): void;
}

export function ViewBar({
  pageId,
  journal: mode,
  journalWeek,
  study,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
}: ViewBarProps) {
  const target = useTarget(pageId);
  const journal = isJournal(pageId);
  const vocabulary = study?.kind === 'vocabulary';
  // The Journal and the vocabulary have no backlinks or page menu of their own (§14.3, §14.6).
  const live = target?.state === 'live' && !journal && !vocabulary;
  const zoom = usePageZoom();
  const zoomFlash = useZoomFlash('page');
  const menuRef = useRef<HTMLSpanElement>(null);
  const layout = usePageLayoutPanel(pageId, 'main');
  const editedPages = useEditedPagesOn();
  const [managingTopics, setManagingTopics] = useState(false);
  const topics = useTopics();
  const topicMode = mode?.kind === 'topic' ? mode : null;
  /** Topics in the bar: the view of the first topic, or the tree to make one when there is none. */
  const openTopics = async () => {
    if (currentTopics().length === 0) await reloadTopics();
    const first = topicOutline(currentTopics())[0];
    if (first) nav.openJournal({ mode: { kind: 'topic', topicId: first.topic.id } }, 'replace');
    else setManagingTopics(true);
  };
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
        <span className={[styles.crumbs, styles.journalCrumb].join(' ')} data-testid="breadcrumb">
          {mode ? (
            <button
              type="button"
              className={styles.crumbButton}
              data-testid="journal-crumb"
              onClick={() => nav.openJournal({}, 'replace')}
            >
              <Icon name="journal" size={14} />
              Journal
            </button>
          ) : (
            <span className={styles.current}>
              <Icon name="journal" size={14} />
              Journal
            </span>
          )}
          {topicMode && (
            <>
              <span className={styles.crumbSep}>/</span>
              <span>Topics</span>
              <span className={styles.crumbSep}>/</span>
              <span className={styles.current}>
                <Icon name="hash" size={14} />
                {topicLabel(topics, topicMode.topicId) || 'Topic'}
              </span>
            </>
          )}
        </span>
      ) : vocabulary ? (
        <span className={[styles.crumbs, styles.journalCrumb].join(' ')} data-testid="breadcrumb">
          <button
            type="button"
            className={styles.crumbButton}
            data-testid="vocab-crumb-study"
            onClick={(event) => nav.openPage(pageId, howFromEvent(event))}
          >
            {target?.icon ? <span>{target.icon}</span> : <Icon name="book" size={14} />}
            {target?.title || 'English'}
          </button>
          <span className={styles.crumbSep}>/</span>
          <span className={styles.current}>
            <Icon name="collect" size={14} />
            Vocabulary
          </span>
        </span>
      ) : (
        <Breadcrumbs key={pageId} pageId={pageId} />
      )}
      <SaveStatus />
      <div className={styles.actions}>
        <ZoomIndicator zoom={zoom} flash={zoomFlash} onChange={zoomPages} />
        {journal && !topicMode && <ModeSwitch mode={mode} journalWeek={journalWeek} />}
        {journal && !topicMode && (
          // The topic view; the tree itself is managed from there (§14.3).
          <button
            type="button"
            className={styles.textButton}
            title="Read by topic"
            data-testid="journal-topics"
            onClick={() => void openTopics()}
          >
            <Icon name="hash" size={15} />
            Topics
          </button>
        )}
        {topicMode && (
          <button
            type="button"
            className={styles.textButton}
            title="Rename, colour, nest and delete topics"
            data-testid="journal-manage-topics"
            onClick={() => setManagingTopics(true)}
          >
            <Icon name="edit" size={15} />
            Manage topics
          </button>
        )}
        {managingTopics &&
          // Over the whole window: the bar's own layer sits under the Journal's month headings.
          createPortal(<ManageTopics onClose={() => setManagingTopics(false)} />, document.body)}
        {journal && !topicMode && (
          // The switch is one setting for this device, for every Journal tab (§14.3). It acts on
          // the weeks only; in a month or a year it stays in place, disabled, so the bar keeps
          // its layout.
          <button
            type="button"
            className={[styles.textButton, styles.toggleButton].join(' ')}
            title={
              mode ? 'Edited pages shows under the days in Weeks' : 'Show the pages edited each day'
            }
            disabled={mode !== undefined}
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
            onClick={() => {
              // From a month, a year or a topic, back to the weeks first.
              if (mode) nav.openJournal({}, 'replace');
              requestToday();
            }}
          >
            <Icon name="today" size={15} />
            Today
          </button>
        )}
        {journal && (
          <Menu
            label="Journal actions"
            testId="journal-menu"
            className={styles.menuButton}
            items={() =>
              journalMenuItems(pageId, {
                weeks: mode === undefined,
                onManageTopics: () => setManagingTopics(true),
              })
            }
          >
            <Icon name="dots" />
          </Menu>
        )}
        {live && isStudy(pageId) && (
          // design/english.html: Vocabulary in the English page's bar.
          <button
            type="button"
            className={styles.textButton}
            title="Every collected term"
            data-testid="study-vocabulary"
            onClick={(event) => {
              const how = howFromEvent(event);
              nav.openVocabulary({ kind: 'vocabulary' }, how === 'peek' ? 'replace' : how);
            }}
          >
            <Icon name="collect" size={15} />
            Vocabulary
          </button>
        )}
        {live && target.locked && <LockedBadge pageId={pageId} testId="page-locked" />}
        {live && <BacklinkCount pageId={pageId} />}
        {/* A term is changed from its own view (§14.6): no page menu. */}
        {live && target.type !== 'term' && (
          // `display: contents`: the span only lets the Page layout panel find the button.
          <span ref={menuRef} style={{ display: 'contents' }}>
            <Menu
              label="Page actions"
              testId="page-menu"
              className={styles.menuButton}
              items={() =>
                pageMenuItems(pageId, {
                  role: 'main',
                  lock: target.type === 'page' ? { locked: target.locked === true } : undefined,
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

/** Weeks, Month and Year (design/journal.html): each a step in the tab's history. */
function ModeSwitch({
  mode,
  journalWeek,
}: {
  mode: JournalMode | undefined;
  journalWeek: string | undefined;
}) {
  const today = localDate(new Date());
  // The month and year to open: those of what the tab shows now.
  let year: number;
  let month: number;
  if (mode?.kind === 'month') ({ year, month } = parseMonthKey(mode.month));
  else if (mode?.kind === 'year') {
    year = mode.year;
    month = year === isoWeek(today).year ? weekMonth(weekStartOf(today)).month : 12;
  } else ({ year, month } = weekMonth(weekStartOf(journalWeek ?? today)));
  const shown = mode?.kind ?? 'weeks';
  const choices: { kind: 'weeks' | 'month' | 'year'; label: string; mode?: JournalMode }[] = [
    { kind: 'weeks', label: 'Weeks' },
    { kind: 'month', label: 'Month', mode: { kind: 'month', month: monthKey(year, month) } },
    { kind: 'year', label: 'Year', mode: { kind: 'year', year } },
  ];
  return (
    <div className={styles.seg} role="group" aria-label="Show">
      {choices.map((choice) => (
        <button
          key={choice.kind}
          type="button"
          aria-pressed={shown === choice.kind}
          data-testid={`journal-mode-${choice.kind}`}
          onClick={() =>
            shown !== choice.kind &&
            nav.openJournal(choice.mode ? { mode: choice.mode } : {}, 'replace')
          }
        >
          {choice.label}
        </button>
      ))}
    </div>
  );
}
