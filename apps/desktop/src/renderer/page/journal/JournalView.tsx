// The Journal view (PLAN.md P14.1, P14.3; ARCHITECTURE.md §14.3): one week at a time, edited in
// its own editor rooted at the week. Above it, the month's name is a button that opens a panel of
// months and their weeks, and ‹ › step to the previous and next week (Ctrl+Alt+← →). Each move to
// another week is a step in the tab's history: the tab's `journalWeek` names the week shown, and
// its scroll anchor the place in it. Opening the view sets up the current week.
import {
  isoWeek,
  localDate,
  monthLabel,
  weekLabel,
  weekMonth,
  weekRange,
  type BlockRow,
  type JournalWeekProps,
} from '@mynote/model';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { RecoveryEntry, ScrollAnchor } from '../../../shared/bridge';
import { PageEditor } from '../../editor/PageEditor';
import { editorFor } from '../../editor/saving/open-editors';
import { call, errorMessage } from '../../services/bridge';
import { subscribeJournalWeeks } from '../../services/journal-events';
import { nav } from '../../services/navigation';
import { notify } from '../../services/notices';
import { bumpRevision } from '../../services/workspace';
import { Button } from '../../ui/button/Button';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import { EditorBoundary } from '../EditorBoundary';
import pageStyles from '../PageView.module.css';
import { usePinch } from '../use-pinch';
import styles from './JournalView.module.css';
import { currentWeek, subscribeToday, takeToday } from './today';
import { useEditedPages } from './use-edited-pages';
import { useStepKeys } from './use-step-keys';
import { spanMonths, stepWeek, weekSpan } from './week-nav';
import { MonthButton, useMonthPanel, WeekChooser } from './WeekChooser';

export interface JournalViewProps {
  journalId: string;
  recoveries: RecoveryEntry[];
  onRecoveryHandled(pageId: string): void;
  /** The week this view shows (the tab's `journalWeek`); the current week when left out. */
  weekStart?: string | undefined;
  /**
   * Where the view was scrolled: the week's block and how far its top was from the view's top.
   * A link to a week (from the month, year or topic views) names the week this way.
   */
  anchor?: ScrollAnchor | undefined;
  /** How far the view was scrolled with that anchor. */
  top?: number | undefined;
  /** The place changed: the week shown (anchor and Monday). */
  onScroll?(top: number, anchor: ScrollAnchor | undefined, weekStart: string | undefined): void;
}

type Load =
  | { state: 'loading' }
  | { state: 'ready'; weeks: BlockRow[] }
  | { state: 'failed'; message: string };

const weekStartOfRow = (row: BlockRow) => (row.props as JournalWeekProps).weekStart;

/** The Journal's weeks, newest first, after setting up `weekStart` when it is missing. */
async function loadWeeks(journalId: string, weekStart: string): Promise<BlockRow[]> {
  await call('journal.setUpWeek', { weekStart });
  // Weeks have their own editors, so the Journal's tree holds them as leaves.
  const tree = await call('blocks.loadTree', { rootId: journalId });
  return tree.rows
    .filter((row) => row.type === 'journalWeek')
    .sort((a, b) => (weekStartOfRow(a) < weekStartOfRow(b) ? 1 : -1));
}

/** How long Today and Write in this week wait for the week's editor. */
const WEEK_WAIT_MS = 5000;

export function JournalView({
  journalId,
  recoveries,
  onRecoveryHandled,
  weekStart,
  anchor,
  top,
  onScroll,
}: JournalViewProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  /** Raised when weeks were written elsewhere: the week is read again from the store. */
  const [generation, setGeneration] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  // A touchpad pinch magnifies the week without changing its layout, as on a page (use-pinch.ts).
  const frameRef = useRef<HTMLDivElement>(null);
  usePinch(frameRef, scrollRef);

  useEffect(() => {
    let cancelled = false;
    loadWeeks(journalId, currentWeek()).then(
      (weeks) => !cancelled && setLoad({ state: 'ready', weeks }),
      (error: unknown) => !cancelled && setLoad({ state: 'failed', message: errorMessage(error) }),
    );
    // Weeks written elsewhere (a conversion): the list is read again, and the week with it (its
    // editor is rebuilt from the store, since a patch would not bring new blocks' children).
    // Editors were saved first, and the dialog that wrote them kept the keys from them.
    const unsubscribe = subscribeJournalWeeks(() => {
      loadWeeks(journalId, currentWeek()).then(
        (weeks) => {
          if (cancelled) return;
          setLoad({ state: 'ready', weeks });
          setGeneration((n) => n + 1);
        },
        (error: unknown) => notify({ message: errorMessage(error), tone: 'error' }),
      );
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [journalId]);

  const rows = useMemo(() => (load.state === 'ready' ? load.weeks : []), [load]);
  // The week shown: the one a link's anchor names, else the tab's week, else the current week.
  const anchored = anchor ? rows.find((row) => row.id === anchor.blockId) : undefined;
  const shown = anchored ? weekStartOfRow(anchored) : (weekStart ?? currentWeek());
  const shownRow = rows.find((row) => weekStartOfRow(row) === shown) ?? null;
  const span = useMemo(() => weekSpan(rows.map(weekStartOfRow), currentWeek()), [rows]);
  const months = useMemo(() => spanMonths(span), [span]);
  useEditedPages(load.state === 'ready' ? shown : null);

  /** Another week: a step in the tab's history. */
  const goTo = (target: string) => {
    if (target !== shown) nav.openJournal({ weekStart: target }, 'replace');
  };

  const loadRef = useRef(load);
  const shownRef = useRef(shown);
  useEffect(() => {
    loadRef.current = load;
    shownRef.current = shown;
  });
  /**
   * Goes to a week (set up first when it is not stored yet), waits for its editor, and puts the
   * caret at the end of the block `pick` names in it.
   */
  const goToWeek = async (
    target: string,
    pick: (section: HTMLElement) => HTMLElement | null,
  ): Promise<void> => {
    const scroller = scrollRef.current;
    const current = loadRef.current;
    if (!scroller || current.state !== 'ready') return;
    if (!current.weeks.some((w) => weekStartOfRow(w) === target)) {
      try {
        setLoad({ state: 'ready', weeks: await loadWeeks(journalId, target) });
      } catch (error) {
        notify({ message: errorMessage(error), tone: 'error' });
        return;
      }
    }
    if (shownRef.current !== target) nav.openJournal({ weekStart: target }, 'replace');
    // The week is drawn on a later frame.
    let section: HTMLElement | null = null;
    await untilTrue(WEEK_WAIT_MS, () => {
      section = scroller.querySelector<HTMLElement>(
        `[data-testid="journal-week"][data-week-start="${target}"]`,
      );
      return section !== null;
    });
    if (!section) return;
    const found: HTMLElement = section;
    const weekId = found.dataset.weekId!;
    await untilTrue(WEEK_WAIT_MS, () => {
      const block = pick(found);
      const blockId = block?.closest<HTMLElement>('[data-id]')?.dataset.id;
      const editor = editorFor(weekId);
      if (!block || !blockId || !editor) return false;
      editor.caretIn(blockId);
      block.scrollIntoView({ block: 'nearest' });
      return true;
    });
  };
  /** Today: the current week (set up if a new week began), the caret at the end of today. */
  const goToday = () => {
    const today = localDate(new Date());
    return goToWeek(currentWeek(), (section) =>
      section.querySelector<HTMLElement>(`[data-testid="journal-day"][data-date="${today}"]`),
    );
  };
  /** Write in this week: a week skipped so far is set up, the caret in its own first block. */
  const writeIn = (target: string) =>
    goToWeek(target, (section) =>
      section.querySelector<HTMLElement>('.bn-editor .bn-block-outer[data-id]'),
    );
  const goTodayRef = useRef(goToday);
  useEffect(() => {
    goTodayRef.current = goToday;
  });

  // A Today request (Ctrl+J) taken by the view on screen; also one made before the view opened.
  const loaded = load.state === 'ready';
  useEffect(() => {
    if (!loaded) return;
    const take = () => {
      if (scrollRef.current?.isConnected && takeToday()) void goTodayRef.current();
    };
    take();
    // The tab may be coming forward in the same moment: look again for a few frames.
    return subscribeToday(() => {
      let frames = 0;
      const attempt = () => {
        if (scrollRef.current?.isConnected) take();
        else if (++frames < 30) window.requestAnimationFrame(attempt);
      };
      window.requestAnimationFrame(attempt);
    });
  }, [loaded]);

  // The place in the week: how far the view was scrolled, with an anchor on the week (how far its
  // top was from the view's top), put back once the week's editor has drawn. A week reached by ‹ ›
  // or the panel has neither and starts at the top.
  const restore = useRef<{ anchor: ScrollAnchor; top: number | undefined } | undefined>(undefined);
  /** The place last scrolled to, and the timer that reports it once scrolling settles. */
  const place = useRef<{ top: number; anchor?: ScrollAnchor }>({ top: 0 });
  const scrollTimer = useRef<number | null>(null);
  const shownKey = `${shown}:${shownRow?.id ?? ''}`;
  useLayoutEffect(() => {
    restore.current =
      anchor && shownRow && anchor.blockId === shownRow.id ? { anchor, top } : undefined;
    // A report still pending names the week left: it would pin the new step to it.
    if (scrollTimer.current !== null) {
      window.clearTimeout(scrollTimer.current);
      scrollTimer.current = null;
    }
    place.current = { top: 0 };
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    // Only when the week changes: later anchors are this view's own reports.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownKey]);
  const placeWeek = () => {
    const scroller = scrollRef.current;
    const at = restore.current;
    restore.current = undefined;
    if (!scroller || !at) return;
    const section = scroller.querySelector<HTMLElement>(
      `[data-week-id="${CSS.escape(at.anchor.blockId)}"]`,
    );
    if (!section) return;
    // The scroll position is exact: only the bar is above the week. The anchor stands in when the
    // two disagree, as for a tab saved while the view showed every week.
    const byAnchor =
      scroller.scrollTop +
      section.getBoundingClientRect().top -
      scroller.getBoundingClientRect().top -
      at.anchor.offset;
    scroller.scrollTop =
      at.top !== undefined && Math.abs(at.top - byAnchor) < 60 ? at.top : byAnchor;
  };

  // The tab is told which week it shows, and where in it, after scrolling settles and once more
  // when the view goes.
  const report = useRef(onScroll);
  useEffect(() => {
    report.current = onScroll;
  });
  const handleScroll = () => {
    const scroller = scrollRef.current;
    // Read while shown: a kept tab's hidden view has no layout.
    if (!scroller?.isConnected) return;
    const section = scroller.querySelector<HTMLElement>('[data-testid="journal-week"]');
    const top = scroller.scrollTop;
    place.current = section
      ? {
          top,
          anchor: {
            blockId: section.dataset.weekId!,
            offset: section.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
          },
        }
      : { top };
    if (scrollTimer.current !== null) return;
    scrollTimer.current = window.setTimeout(() => {
      scrollTimer.current = null;
      report.current?.(place.current.top, place.current.anchor, shownRef.current);
    }, 200);
  };
  useEffect(
    () => () => {
      if (scrollTimer.current === null) return;
      window.clearTimeout(scrollTimer.current);
      report.current?.(place.current.top, place.current.anchor, shownRef.current);
    },
    [],
  );
  // A week reached by a link is named in the tab (its title says the month).
  useEffect(() => {
    if (loaded && weekStart !== shown) report.current?.(0, anchor, shown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, shown, weekStart]);

  const retitled = (row: BlockRow) =>
    setLoad((current) =>
      current.state === 'ready'
        ? { ...current, weeks: current.weeks.map((w) => (w.id === row.id ? row : w)) }
        : current,
    );

  const previous = stepWeek(span, shown, -1);
  const next = stepWeek(span, shown, 1);
  const stepRef = useStepKeys<HTMLElement>((step) => {
    const target = stepWeek(span, shown, step);
    if (target) goTo(target);
  });
  const { year, month } = weekMonth(shown);
  const panel = useMonthPanel();

  return (
    <div ref={frameRef} className={pageStyles.frame}>
      <div
        ref={scrollRef}
        className={[pageStyles.scroll, styles.scroll].join(' ')}
        data-testid="main-view"
        data-zoom-area
        data-page-id={journalId}
        data-week-start={load.state === 'ready' ? shown : undefined}
        onScroll={handleScroll}
      >
        <div className={[pageStyles.content, styles.content].join(' ')}>
          {load.state === 'loading' && <div className={pageStyles.placeholder}>Loading…</div>}
          {load.state === 'failed' && (
            <div className={pageStyles.notice} role="alert">
              {load.message}
            </div>
          )}
          {load.state === 'ready' && (
            <>
              <nav
                ref={stepRef}
                className={styles.nav}
                data-testid="journal-week-nav"
                aria-label="Choose a week"
              >
                <MonthButton
                  label={monthLabel(year, month)}
                  testId="journal-month-button"
                  titleTestId="journal-month"
                  panel={panel}
                />
                {panel.at && (
                  <WeekChooser
                    at={panel.at}
                    months={months}
                    shown={shown}
                    onClose={panel.close}
                    onPick={(target) => {
                      panel.close();
                      goTo(target);
                    }}
                  />
                )}
                <span className={styles.spacer} />
                <IconButton
                  icon="chev"
                  className={styles.previous}
                  label="Previous week"
                  title="Previous week (Ctrl+Alt+←)"
                  data-testid="journal-previous-week"
                  disabled={!previous}
                  onClick={() => previous && goTo(previous)}
                />
                <IconButton
                  icon="chev"
                  label="Next week"
                  title="Next week (Ctrl+Alt+→)"
                  data-testid="journal-next-week"
                  disabled={!next}
                  onClick={() => next && goTo(next)}
                />
              </nav>
              {shownRow ? (
                <JournalWeek
                  key={`${shownRow.id}:${generation}`}
                  week={shownRow}
                  recovery={recoveries.find((r) => r.pageId === shownRow.id) ?? null}
                  onRecoveryHandled={() => onRecoveryHandled(shownRow.id)}
                  onRetitled={retitled}
                  onReady={placeWeek}
                />
              ) : (
                <SkippedWeek key={shown} weekStart={shown} onWrite={() => void writeIn(shown)} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** A week nobody wrote in (design/journal.html `.week-empty`). */
function SkippedWeek({ weekStart, onWrite }: { weekStart: string; onWrite(): void }) {
  return (
    <div className={styles.skipped} data-testid="journal-skipped" data-week-start={weekStart}>
      <Icon name="cal" size={18} />
      <span>
        <b>Week {isoWeek(weekStart).week}</b> · {weekRange(weekStart)} · nothing written
      </span>
      <Button size="small" data-testid="journal-write-week" onClick={onWrite}>
        Write in this week
      </Button>
    </div>
  );
}

/** Calls `done` once a frame until it returns true or `ms` pass. */
async function untilTrue(ms: number, done: () => boolean): Promise<void> {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (done()) return;
    await nextFrame();
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

type WeekLoad =
  | { state: 'loading' }
  | { state: 'ready'; rows: BlockRow[] }
  | { state: 'failed'; message: string };

function JournalWeek({
  week,
  recovery,
  onRecoveryHandled,
  onRetitled,
  onReady,
}: {
  week: BlockRow;
  recovery: RecoveryEntry | null;
  onRecoveryHandled(): void;
  onRetitled(row: BlockRow): void;
  /** The week's editor has drawn it. */
  onReady(): void;
}) {
  const [load, setLoad] = useState<WeekLoad>({ state: 'loading' });
  const props = week.props as JournalWeekProps;

  useEffect(() => {
    let cancelled = false;
    void call('blocks.loadTree', { rootId: week.id }).then(
      (tree) => !cancelled && setLoad({ state: 'ready', rows: tree.rows }),
      (error: unknown) => !cancelled && setLoad({ state: 'failed', message: errorMessage(error) }),
    );
    return () => {
      cancelled = true;
    };
  }, [week.id]);

  return (
    <section
      className={styles.week}
      data-live={load.state === 'ready' ? 'true' : undefined}
      data-testid="journal-week"
      data-week-start={props.weekStart}
      data-week-id={week.id}
      aria-label={weekLabel(props.weekStart)}
    >
      <header className={styles.weekHead}>
        <h3 className={styles.weekNo}>Week {isoWeek(props.weekStart).week}</h3>
        <span className={styles.weekRange}>{weekRange(props.weekStart)}</span>
        <WeekTitle week={week} onRetitled={onRetitled} />
      </header>
      {load.state === 'loading' && (
        <div className={[pageStyles.placeholder, styles.pending].join(' ')}>Loading…</div>
      )}
      {load.state === 'failed' && (
        <div className={pageStyles.notice} role="alert">
          {load.message}
        </div>
      )}
      {load.state === 'ready' && (
        <EditorBoundary key={week.id}>
          <PageEditor
            pageId={week.id}
            rows={load.rows}
            role="main"
            reveal={null}
            recovery={recovery}
            onRecoveryHandled={onRecoveryHandled}
            onReady={onReady}
            inJournal
          />
        </EditorBoundary>
      )}
    </section>
  );
}

/** The week's own title beside its heading: typed in place, saved on Enter or leaving it. */
function WeekTitle({ week, onRetitled }: { week: BlockRow; onRetitled(row: BlockRow): void }) {
  const stored = (week.props as JournalWeekProps).title ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const reverting = useRef(false);
  const value = draft ?? stored;

  const save = async () => {
    const text = draft;
    setDraft(null);
    if (reverting.current) {
      reverting.current = false;
      return;
    }
    if (text === null || text.replace(/\s+/g, ' ').trim() === stored) return;
    try {
      onRetitled(await call('journal.setWeekTitle', { id: week.id, title: text }));
      bumpRevision();
    } catch (error) {
      notify({ message: errorMessage(error), tone: 'error' });
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      reverting.current = true;
      event.currentTarget.blur();
    }
  };
  return (
    <>
      <span className={styles.titleDot} data-shown={value ? 'true' : undefined} aria-hidden="true">
        ·
      </span>
      <input
        className={styles.weekTitle}
        data-testid="week-title"
        aria-label="Week title"
        placeholder="Add a title"
        maxLength={500}
        value={value}
        size={Math.max(value.length, 11)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => void save()}
        onKeyDown={onKeyDown}
      />
    </>
  );
}
