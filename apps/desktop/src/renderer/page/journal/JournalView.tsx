// The Journal view (PLAN.md P14.1, P14.3; ARCHITECTURE.md §14.3): the Journal's weeks, newest
// first under month and year headings, each edited in its own editor rooted at the week. Opening
// the view sets up the current week. A tab names the Journal as it names a page, so history and
// saved tabs need nothing of their own; the reading position is kept as the week at the top and
// its offset. Weeks become editors near the screen and are let go far from it (P14.1).
import {
  addDays,
  dayLabel,
  daysBetween,
  isoWeek,
  localDate,
  monthLabel,
  weekLabel,
  weekMonth,
  weekRange,
  type BlockRow,
  type JournalWeekProps,
} from '@mynote/model';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { RecoveryEntry, ScrollAnchor } from '../../../shared/bridge';
import { PageEditor } from '../../editor/PageEditor';
import { editorFor } from '../../editor/saving/open-editors';
import { call, errorMessage } from '../../services/bridge';
import { subscribeJournalWeeks } from '../../services/journal-events';
import { notify } from '../../services/notices';
import { bumpRevision } from '../../services/workspace';
import { Button } from '../../ui/button/Button';
import { Icon } from '../../ui/icon/Icon';
import { EditorBoundary } from '../EditorBoundary';
import pageStyles from '../PageView.module.css';
import styles from './JournalView.module.css';
import { currentWeek, subscribeToday, takeToday } from './today';
import { useEditedPages } from './use-edited-pages';

export interface JournalViewProps {
  journalId: string;
  recoveries: RecoveryEntry[];
  onRecoveryHandled(pageId: string): void;
  /** Where this tab's Journal was: a week and how far its top was from the view's top. */
  initialAnchor?: ScrollAnchor | undefined;
  /** The reading position changed: the week at the top (anchor and Monday). */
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
/** Up to this many skipped weeks in a row get a row each; a longer run gets one row. */
const SKIPPED_ROWS = 8;

export function JournalView({
  journalId,
  recoveries,
  onRecoveryHandled,
  initialAnchor,
  onScroll,
}: JournalViewProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  /** Raised when weeks were written elsewhere: every week is read again from the store. */
  const [generation, setGeneration] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [initial] = useState(initialAnchor);

  useEffect(() => {
    let cancelled = false;
    loadWeeks(journalId, currentWeek()).then(
      (weeks) => !cancelled && setLoad({ state: 'ready', weeks }),
      (error: unknown) => !cancelled && setLoad({ state: 'failed', message: errorMessage(error) }),
    );
    // Weeks written elsewhere (a conversion): the list is read again, and each week with it (its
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

  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEditedPages(
    load.state === 'ready' && load.weeks.length > 0 ? weekStartOfRow(load.weeks.at(-1)!) : null,
  );
  /**
   * Goes to a week (set up first when it is not stored yet), waits for its editor, and puts the
   * caret at the end of the block `pick` names in it.
   */
  const goToWeek = async (
    weekStart: string,
    pick: (section: HTMLElement) => HTMLElement | null,
  ): Promise<void> => {
    const scroller = scrollRef.current;
    const current = loadRef.current;
    if (!scroller || current.state !== 'ready') return;
    if (!current.weeks.some((w) => weekStartOfRow(w) === weekStart)) {
      try {
        setLoad({ state: 'ready', weeks: await loadWeeks(journalId, weekStart) });
      } catch (error) {
        notify({ message: errorMessage(error), tone: 'error' });
        return;
      }
    }
    // A week just set up is drawn on a later frame.
    let section: HTMLElement | null = null;
    await untilTrue(WEEK_WAIT_MS, () => {
      section = scroller.querySelector<HTMLElement>(
        `[data-testid="journal-week"][data-week-start="${weekStart}"]`,
      );
      return section !== null;
    });
    if (!section) return;
    const shown: HTMLElement = section;
    shown.scrollIntoView({ block: 'start' });
    const weekId = shown.dataset.weekId!;
    await untilTrue(WEEK_WAIT_MS, () => {
      const target = pick(shown);
      const blockId = target?.closest<HTMLElement>('[data-id]')?.dataset.id;
      const editor = editorFor(weekId);
      if (!target || !blockId || !editor) return false;
      editor.caretIn(blockId);
      target.scrollIntoView({ block: 'nearest' });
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
  const writeIn = (weekStart: string) =>
    goToWeek(weekStart, (section) =>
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

  const weeks = load.state === 'ready' ? load.weeks : null;
  // The reading position is the week at the top and its offset. Weeks above it change height as
  // they turn into editors and back, so whenever the content resizes the view is put back at that
  // week (the browser's own scroll anchoring does not hold here). Taken on every scroll, put back
  // before the first paint of a restored tab.
  const anchor = useRef<{ anchor?: ScrollAnchor; weekStart?: string }>(
    initial ? { anchor: initial } : {},
  );
  /** Where the last correction left the view: its scroll event arrives later and is not a move. */
  const corrected = useRef<number | null>(null);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = scroller?.firstElementChild;
    if (!weeks || !scroller || !content) return;
    const place = () => {
      const at = anchor.current.anchor;
      if (!at || !scroller.isConnected) return;
      const section = scroller.querySelector<HTMLElement>(
        `[data-week-id="${CSS.escape(at.blockId)}"]`,
      );
      if (!section) return;
      const delta =
        section.getBoundingClientRect().top - scroller.getBoundingClientRect().top - at.offset;
      if (Math.abs(delta) < 1) return;
      scroller.scrollTop += delta;
      corrected.current = scroller.scrollTop;
    };
    place();
    // Each week, not the whole column: one week growing as another shrinks moves the place too.
    const observer = new ResizeObserver(place);
    observer.observe(content);
    for (const section of content.querySelectorAll('[data-testid="journal-week"]')) {
      observer.observe(section);
    }
    return () => observer.disconnect();
  }, [weeks]);

  // The week at the top, reported after scrolling settles and once more when the view goes.
  const scrollTimer = useRef<number | null>(null);
  const top = useRef(0);
  const report = useRef(onScroll);
  useEffect(() => {
    report.current = onScroll;
  });
  const handleScroll = () => {
    const scroller = scrollRef.current;
    // Read while shown: a kept tab's hidden view has no layout.
    if (!scroller?.isConnected) return;
    top.current = scroller.scrollTop;
    const ours = corrected.current !== null && Math.abs(scroller.scrollTop - corrected.current) < 1;
    corrected.current = null;
    // By the time a correction's scroll event comes, weeks above may have grown again.
    if (!ours) anchor.current = topWeek(scroller);
    if (scrollTimer.current !== null) return;
    scrollTimer.current = window.setTimeout(() => {
      scrollTimer.current = null;
      report.current?.(top.current, anchor.current.anchor, anchor.current.weekStart);
    }, 200);
  };
  useEffect(
    () => () => {
      if (scrollTimer.current === null) return;
      window.clearTimeout(scrollTimer.current);
      report.current?.(top.current, anchor.current.anchor, anchor.current.weekStart);
    },
    [],
  );

  const retitled = (row: BlockRow) =>
    setLoad((current) =>
      current.state === 'ready'
        ? { ...current, weeks: current.weeks.map((w) => (w.id === row.id ? row : w)) }
        : current,
    );

  return (
    <div className={pageStyles.frame}>
      <div
        ref={scrollRef}
        className={[pageStyles.scroll, styles.scroll].join(' ')}
        data-testid="main-view"
        data-zoom-area
        data-page-id={journalId}
        onScroll={handleScroll}
      >
        <div className={[pageStyles.content, styles.content].join(' ')}>
          {load.state === 'loading' && <div className={pageStyles.placeholder}>Loading…</div>}
          {load.state === 'failed' && (
            <div className={pageStyles.notice} role="alert">
              {load.message}
            </div>
          )}
          {load.state === 'ready' &&
            withSkipped(load.weeks).map((entry, index, entries) => {
              const { year, month } = weekMonth(entry.weekStart);
              const before = entries[index - 1];
              const previous = before ? weekMonth(before.weekStart) : null;
              const heading =
                previous?.year !== year || previous.month !== month ? (
                  <h2 className={styles.month} data-testid="journal-month">
                    {monthLabel(year, month)}
                  </h2>
                ) : null;
              if (entry.kind === 'week') {
                return (
                  <div key={`${entry.week.id}:${generation}`}>
                    {heading}
                    <JournalWeek
                      week={entry.week}
                      recovery={recoveries.find((r) => r.pageId === entry.week.id) ?? null}
                      onRecoveryHandled={() => onRecoveryHandled(entry.week.id)}
                      onRetitled={retitled}
                    />
                  </div>
                );
              }
              return (
                <div key={`skipped:${entry.weekStart}`}>
                  {heading}
                  <SkippedWeeks
                    weekStart={entry.weekStart}
                    count={entry.count}
                    onWrite={() => void writeIn(entry.weekStart)}
                  />
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}

type Entry =
  | { kind: 'week'; weekStart: string; week: BlockRow }
  /** `count` weeks nobody wrote in, ending with the week of `weekStart` (the newest). */
  | { kind: 'skipped'; weekStart: string; count: number };

/**
 * The stored weeks, newest first, with the weeks skipped between them (§14.3): never created,
 * shown as a line each, or one line for a long run of them.
 */
export function withSkipped(weeks: readonly BlockRow[]): Entry[] {
  const out: Entry[] = [];
  weeks.forEach((week, index) => {
    const weekStart = weekStartOfRow(week);
    out.push({ kind: 'week', weekStart, week });
    const older = weeks[index + 1];
    if (!older) return;
    const gap = daysBetween(weekStartOfRow(older), weekStart) / 7 - 1;
    if (gap <= 0) return;
    if (gap > SKIPPED_ROWS) {
      out.push({ kind: 'skipped', weekStart: addDays(weekStart, -7), count: gap });
      return;
    }
    for (let n = 1; n <= gap; n += 1) {
      out.push({ kind: 'skipped', weekStart: addDays(weekStart, -7 * n), count: 1 });
    }
  });
  return out;
}

/** A week nobody wrote in (design/journal.html `.week-empty`), or a long run of them. */
function SkippedWeeks({
  weekStart,
  count,
  onWrite,
}: {
  weekStart: string;
  count: number;
  onWrite(): void;
}) {
  const oldest = addDays(weekStart, -7 * (count - 1));
  return (
    <div
      className={styles.skipped}
      data-testid="journal-skipped"
      data-week-start={weekStart}
      data-weeks={count}
    >
      <Icon name="cal" size={18} />
      {count === 1 ? (
        <>
          <span>
            <b>Week {isoWeek(weekStart).week}</b> · {weekRange(weekStart)} · nothing written
          </span>
          <Button size="small" data-testid="journal-write-week" onClick={onWrite}>
            Write in this week
          </Button>
        </>
      ) : (
        <span>
          <b>{count} weeks</b> · {dayLabel(oldest)} – {dayLabel(addDays(weekStart, 6))} · nothing
          written
        </span>
      )}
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

/** The week at the top of the view, as an anchor, and its Monday. */
function topWeek(scroller: HTMLElement): { anchor?: ScrollAnchor; weekStart?: string } {
  const top = scroller.getBoundingClientRect().top;
  for (const section of scroller.querySelectorAll<HTMLElement>('[data-testid="journal-week"]')) {
    const box = section.getBoundingClientRect();
    if (box.bottom <= top + 4) continue;
    return {
      anchor: { blockId: section.dataset.weekId!, offset: box.top - top },
      weekStart: section.dataset.weekStart!,
    };
  }
  return {};
}

type WeekLoad =
  | { state: 'loading' }
  /** `hold`: the placeholder's height, kept until the editor has drawn the week. */
  | { state: 'ready'; rows: BlockRow[]; round: number; hold: number }
  | { state: 'failed'; message: string; round: number };

function JournalWeek({
  week,
  recovery,
  onRecoveryHandled,
  onRetitled,
}: {
  week: BlockRow;
  recovery: RecoveryEntry | null;
  onRecoveryHandled(): void;
  onRetitled(row: BlockRow): void;
}) {
  const [load, setLoad] = useState<WeekLoad>({ state: 'loading' });
  const props = week.props as JournalWeekProps;
  const sectionRef = useRef<HTMLElement>(null);
  // A week's editor is built when the week comes within a screen of the view, and let go when it
  // is more than three screens away (unmounting saves what is pending). A week without an editor
  // keeps the height it last had, so the reading position never jumps.
  const [near, setNear] = useState(false);
  /** Counts the times the week came near: a load answers for one of them only. */
  const [round, setRound] = useState(0);
  const nearRef = useRef(false);
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const root = section.closest<HTMLElement>('[data-testid="main-view"]');
    const close = new IntersectionObserver(
      (entries) => {
        if (nearRef.current || !entries.some((entry) => entry.isIntersecting)) return;
        nearRef.current = true;
        setNear(true);
        setRound((n) => n + 1);
      },
      { root, rootMargin: '100% 0px' },
    );
    const far = new IntersectionObserver(
      (entries) => {
        if (!nearRef.current || entries.some((entry) => entry.isIntersecting)) return;
        nearRef.current = false;
        setHeight(section.getBoundingClientRect().height);
        setNear(false);
      },
      { root, rootMargin: '300% 0px' },
    );
    close.observe(section);
    far.observe(section);
    return () => {
      close.disconnect();
      far.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    void call('blocks.loadTree', { rootId: week.id }).then(
      (tree) =>
        !cancelled &&
        setLoad({
          state: 'ready',
          rows: tree.rows,
          round,
          hold: sectionRef.current?.getBoundingClientRect().height ?? 0,
        }),
      (error: unknown) =>
        !cancelled && setLoad({ state: 'failed', message: errorMessage(error), round }),
    );
    return () => {
      cancelled = true;
    };
  }, [week.id, near, round]);
  // What is shown: the load for this time the week came near, else a placeholder.
  const shown: WeekLoad =
    near && 'round' in load && load.round === round ? load : { state: 'loading' };
  // Until its editor has drawn, a week keeps the placeholder's height: weeks that turned into
  // editors together would otherwise shrink at once, and the view would lose its place.
  const [drawn, setDrawn] = useState(0);
  const minHeight =
    shown.state === 'ready'
      ? drawn === shown.round
        ? undefined
        : shown.hold
      : (height ?? undefined);

  return (
    <section
      ref={sectionRef}
      className={styles.week}
      data-live={shown.state === 'ready' ? 'true' : undefined}
      style={minHeight === undefined ? undefined : { minHeight }}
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
      {shown.state === 'loading' && (
        <div className={[pageStyles.placeholder, styles.pending].join(' ')}>Loading…</div>
      )}
      {shown.state === 'failed' && (
        <div className={pageStyles.notice} role="alert">
          {shown.message}
        </div>
      )}
      {shown.state === 'ready' && (
        <EditorBoundary key={`${week.id}:${shown.round}`}>
          <PageEditor
            pageId={week.id}
            rows={shown.rows}
            role="main"
            reveal={null}
            recovery={recovery}
            onRecoveryHandled={onRecoveryHandled}
            onReady={() => setDrawn(shown.round)}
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
