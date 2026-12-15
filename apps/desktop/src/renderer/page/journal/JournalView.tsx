// The Journal view (PLAN.md P14.1 spike, P14.3; ARCHITECTURE.md §14.3): the Journal's weeks,
// newest first, each edited in its own editor rooted at the week. Opening the view sets up the
// current week. A tab names the Journal as it names a page, so history, saved tabs and reading
// positions need nothing of their own. Which weeks stay live editors and which are drawn
// read-only is what the P14.1 spike measures; until then every loaded week is an editor.
import {
  localDate,
  weekLabel,
  weekStartOf,
  type BlockRow,
  type JournalWeekProps,
} from '@mynote/model';
import { useEffect, useRef, useState } from 'react';
import type { RecoveryEntry } from '../../../shared/bridge';
import { PageEditor } from '../../editor/PageEditor';
import { call, errorMessage } from '../../services/bridge';
import { EditorBoundary } from '../EditorBoundary';
import pageStyles from '../PageView.module.css';
import styles from './JournalView.module.css';

export interface JournalViewProps {
  journalId: string;
  recoveries: RecoveryEntry[];
  onRecoveryHandled(pageId: string): void;
}

type Load =
  | { state: 'loading' }
  | { state: 'ready'; weeks: BlockRow[] }
  | { state: 'failed'; message: string };

const weekStartOfRow = (row: BlockRow) => (row.props as JournalWeekProps).weekStart;

export function JournalView({ journalId, recoveries, onRecoveryHandled }: JournalViewProps) {
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        await call('journal.setUpWeek', { weekStart: weekStartOf(localDate(new Date())) });
        // Weeks have their own editors, so the Journal's tree holds them as leaves.
        const tree = await call('blocks.loadTree', { rootId: journalId });
        const weeks = tree.rows
          .filter((row) => row.type === 'journalWeek')
          .sort((a, b) => (weekStartOfRow(a) < weekStartOfRow(b) ? 1 : -1));
        if (!cancelled) setLoad({ state: 'ready', weeks });
      } catch (error) {
        if (!cancelled) setLoad({ state: 'failed', message: errorMessage(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [journalId]);

  return (
    <div className={pageStyles.frame}>
      <div
        className={pageStyles.scroll}
        data-testid="main-view"
        data-zoom-area
        data-page-id={journalId}
      >
        <div className={[pageStyles.content, styles.content].join(' ')}>
          <h1 className={styles.title}>Journal</h1>
          {load.state === 'loading' && <div className={pageStyles.placeholder}>Loading…</div>}
          {load.state === 'failed' && (
            <div className={pageStyles.notice} role="alert">
              {load.message}
            </div>
          )}
          {load.state === 'ready' &&
            load.weeks.map((week) => (
              <JournalWeek
                key={week.id}
                week={week}
                recovery={recoveries.find((r) => r.pageId === week.id) ?? null}
                onRecoveryHandled={() => onRecoveryHandled(week.id)}
              />
            ))}
        </div>
      </div>
    </div>
  );
}

type WeekLoad =
  | { state: 'loading' }
  | { state: 'ready'; rows: BlockRow[]; round: number }
  | { state: 'failed'; message: string; round: number };

function JournalWeek({
  week,
  recovery,
  onRecoveryHandled,
}: {
  week: BlockRow;
  recovery: RecoveryEntry | null;
  onRecoveryHandled(): void;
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
      (tree) => !cancelled && setLoad({ state: 'ready', rows: tree.rows, round }),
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

  return (
    <section
      ref={sectionRef}
      className={styles.week}
      data-live={shown.state === 'ready' ? 'true' : undefined}
      style={shown.state === 'ready' || height === null ? undefined : { minHeight: height }}
      data-testid="journal-week"
      data-week-start={props.weekStart}
      data-week-id={week.id}
      aria-label={weekLabel(props.weekStart)}
    >
      <h2 className={styles.weekHeading}>
        {weekLabel(props.weekStart)}
        {props.title ? <span className={styles.weekTitle}> · {props.title}</span> : null}
      </h2>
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
            inJournal
          />
        </EditorBoundary>
      )}
    </section>
  );
}
