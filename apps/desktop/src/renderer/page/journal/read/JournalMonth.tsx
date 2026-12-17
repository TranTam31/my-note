// The Journal's month view (PLAN.md P14.7, ARCHITECTURE.md §14.3; design/journal.html `v-month`):
// read only. The month's weeks, newest first (a week belongs to the month of its Thursday), each
// with its own blocks drawn without an editor and a line per day that holds writing or edited
// pages. Open week (or a day) goes to the weeks view at that week. The month's name is a button
// that lists the Journal's months; ‹ › stay at the right (Ctrl+Alt+← →).
import {
  isoWeek,
  monthLabel,
  parseMonthKey,
  shortDayLabel,
  weekRange,
  type BlockRow,
} from '@mynote/model';
import { useMemo, useRef, type MouseEvent, type ReactNode } from 'react';
import type { MonthView, ReadWeek } from '../../../../shared/bridge';
import { howFromEvent, nav } from '../../../services/navigation';
import { Button } from '../../../ui/button/Button';
import { IconButton } from '../../../ui/button/IconButton';
import pageStyles from '../../PageView.module.css';
import { usePinch } from '../../use-pinch';
import { currentWeek } from '../today';
import { useJournalWeekStarts } from '../use-journal-weeks';
import { useStepKeys } from '../use-step-keys';
import { spanMonths, stepMonth, weekSpan } from '../week-nav';
import { MonthButton, MonthChooser, useMonthPanel } from '../WeekChooser';
import { dayMeta } from './read-rules';
import { isBlank, StaticBlocks } from './StaticBlocks';
import styles from './Read.module.css';
import { useRead } from './use-read';

export function JournalMonth({ month }: { month: string }) {
  const read = useRead('journal.month', { month });
  const { year, month: m } = parseMonthKey(month);
  const stored = useJournalWeekStarts();
  // The months from the Journal's oldest week to the current one (or a later stored week), and
  // the month shown even when it lies outside them (an old link).
  const months = useMemo(() => {
    const list = spanMonths(weekSpan(stored ?? [], currentWeek()));
    if (list.some((x) => x.key === month)) return list;
    return [...list, { key: month, year, month: m, weeks: [] }].sort((a, b) =>
      a.key < b.key ? 1 : -1,
    );
  }, [stored, month, year, m]);
  const keys = months.map((x) => x.key);
  const go = (key: string | null) =>
    key && nav.openJournal({ mode: { kind: 'month', month: key }, replace: true }, 'replace');
  const previous = stepMonth(keys, month, -1);
  const next = stepMonth(keys, month, 1);
  const stepRef = useStepKeys((step) => go(stepMonth(keys, month, step)));
  const panel = useMonthPanel();
  return (
    <ReadFrame testId="journal-month-view">
      <div ref={stepRef} className={styles.head}>
        <h1 className={styles.title}>
          <MonthButton
            label={monthLabel(year, m)}
            testId="journal-month-button"
            titleTestId="read-title"
            panel={panel}
          />
        </h1>
        {panel.at && (
          <MonthChooser
            at={panel.at}
            months={months}
            shown={month}
            onClose={panel.close}
            onPick={(key) => {
              panel.close();
              go(key);
            }}
          />
        )}
        <span className={styles.spacer} />
        <IconButton
          icon="chev"
          className={styles.back}
          label="Previous month"
          title="Previous month (Ctrl+Alt+←)"
          data-testid="read-previous"
          disabled={!previous}
          onClick={() => go(previous)}
        />
        <IconButton
          icon="chev"
          label="Next month"
          title="Next month (Ctrl+Alt+→)"
          data-testid="read-next"
          disabled={!next}
          onClick={() => go(next)}
        />
      </div>
      <p className={styles.hint}>Read only. A week belongs to the month that holds its Thursday.</p>
      {read.state === 'loading' && <div className={pageStyles.placeholder}>Loading…</div>}
      {read.state === 'failed' && (
        <div className={pageStyles.notice} role="alert">
          {read.message}
        </div>
      )}
      {read.state === 'ready' && <MonthWeeks view={read.value} />}
    </ReadFrame>
  );
}

function MonthWeeks({ view }: { view: MonthView }) {
  if (view.weeks.length === 0) {
    return (
      <p className={styles.empty} data-testid="read-empty">
        Nothing written this month.
      </p>
    );
  }
  return (
    <>
      {view.weeks.map((week) => (
        <MonthWeek key={week.id} week={week} />
      ))}
    </>
  );
}

function MonthWeek({ week }: { week: ReadWeek }) {
  const roots = ownBlocks(week.id, week.items);
  const days = week.days.filter((d) => d.blocks > 0 || d.pages > 0 || d.summary.length > 0);
  const open = (event: MouseEvent) => nav.openJournal({ weekId: week.id }, howFromEvent(event));
  return (
    <section
      className={styles.card}
      data-testid="month-week"
      data-week-start={week.weekStart}
      aria-label={`Week ${isoWeek(week.weekStart).week}`}
    >
      <header className={styles.weekHead}>
        <span className={styles.weekNo}>Week {isoWeek(week.weekStart).week}</span>
        <span className={styles.weekRange}>{weekRange(week.weekStart)}</span>
        {week.title && <span className={styles.weekTitle}>{week.title}</span>}
        <Button
          size="small"
          className={styles.open}
          data-testid="open-week"
          onClick={open}
          onAuxClick={(event) => event.button === 1 && open(event)}
        >
          Open week
        </Button>
      </header>
      {roots.length > 0 && (
        <div className={styles.items} data-testid="month-week-items">
          <StaticBlocks rows={week.items} roots={roots} />
        </div>
      )}
      {days.map((day) => (
        <button
          key={day.id}
          type="button"
          className={styles.dayRow}
          data-testid="month-day"
          data-date={day.date}
          onClick={open}
          onAuxClick={(event) => event.button === 1 && open(event)}
        >
          <span className={styles.dayLabel}>{shortDayLabel(day.date)}</span>
          <span
            className={styles.summary}
            data-empty={day.summary.length === 0 ? 'true' : undefined}
          >
            {day.summary.length > 0 ? day.summary.join(' · ') : 'Nothing written'}
          </span>
          <span className={styles.meta}>{dayMeta(day.blocks, day.pages)}</span>
        </button>
      ))}
      {roots.length === 0 && days.length === 0 && (
        <p className={styles.nothing}>Nothing written this week.</p>
      )}
    </section>
  );
}

/** The week's own blocks in order, blank lines left out. */
function ownBlocks(weekId: string, rows: readonly BlockRow[]): string[] {
  return rows
    .filter((row) => row.parentId === weekId && !isBlank(row, rows))
    .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))
    .map((row) => row.id);
}

/** The scroll area and column every read-only Journal view sits in. */
export function ReadFrame({ testId, children }: { testId: string; children: ReactNode }) {
  // A touchpad pinch magnifies the view without changing its layout, as on a page (use-pinch.ts).
  const frameRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  usePinch(frameRef, scrollRef);
  return (
    <div ref={frameRef} className={pageStyles.frame}>
      <div
        ref={scrollRef}
        className={pageStyles.scroll}
        data-testid="main-view"
        data-zoom-area
        data-read-view={testId}
      >
        <div className={styles.reader} data-testid={testId}>
          {children}
        </div>
      </div>
    </div>
  );
}
