// The Journal's year view (PLAN.md P14.7, ARCHITECTURE.md §14.3; design/journal.html `v-year`):
// read only. Four counts, a square per day (writing or pages edited) for the weeks whose Thursday
// is in the year, and a row per month. A day of a stored week opens that week; a month opens the
// month view.
import {
  addDays,
  dayLabel,
  isoWeek,
  localDate,
  monthKey,
  monthLabel,
  parseMonthKey,
  shortMonthName,
  weekMonth,
  yearWeekStarts,
} from '@mynote/model';
import { useState, type MouseEvent } from 'react';
import type { YearView } from '../../../../shared/bridge';
import { howFromEvent, nav } from '../../../services/navigation';
import { IconButton } from '../../../ui/button/IconButton';
import pageStyles from '../../PageView.module.css';
import { ReadFrame } from './JournalMonth';
import { heatLevel } from './read-rules';
import styles from './Read.module.css';
import { useRead } from './use-read';

type Measure = 'writing' | 'pages';

export function JournalYear({ year }: { year: number }) {
  const read = useRead('journal.year', { year });
  const [measure, setMeasure] = useState<Measure>('writing');
  const thisYear = isoWeek(localDate(new Date())).year;
  const go = (step: number) =>
    nav.openJournal({ mode: { kind: 'year', year: year + step }, replace: true }, 'replace');
  return (
    <ReadFrame testId="journal-year-view">
      <div className={styles.head}>
        <h1 className={styles.title} data-testid="read-title">
          {year}
        </h1>
        <IconButton
          icon="chev"
          className={styles.back}
          label="Previous year"
          data-testid="read-previous"
          disabled={year <= 1000}
          onClick={() => go(-1)}
        />
        <IconButton
          icon="chev"
          label="Next year"
          data-testid="read-next"
          disabled={year >= thisYear}
          onClick={() => go(1)}
        />
        <span className={styles.spacer} />
        <div className={styles.seg} role="group" aria-label="Count">
          <button
            type="button"
            aria-pressed={measure === 'writing'}
            data-testid="year-writing"
            onClick={() => setMeasure('writing')}
          >
            Writing
          </button>
          <button
            type="button"
            aria-pressed={measure === 'pages'}
            data-testid="year-pages"
            onClick={() => setMeasure('pages')}
          >
            Edited pages
          </button>
        </div>
      </div>
      <p className={styles.hint}>
        Read only. Each square is a day; a click opens its week. Weeks belong to the year that holds
        their Thursday.
      </p>
      {read.state === 'loading' && <div className={pageStyles.placeholder}>Loading…</div>}
      {read.state === 'failed' && (
        <div className={pageStyles.notice} role="alert">
          {read.message}
        </div>
      )}
      {read.state === 'ready' && <Year view={read.value} measure={measure} />}
    </ReadFrame>
  );
}

const WEEKDAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', ''];

function Year({ view, measure }: { view: YearView; measure: Measure }) {
  const range = yearWeekStarts(view.year);
  const columns: string[] = [];
  for (let w = range.first; w <= range.last; w = addDays(w, 7)) columns.push(w);
  const stored = new Map(view.weeks.map((w) => [w.weekStart, w]));
  const byDay = new Map(view.days.map((d) => [d.date, d]));
  const value = (date: string) => {
    const day = byDay.get(date);
    return day ? (measure === 'writing' ? day.blocks : day.pages) : 0;
  };
  const max = Math.max(0, ...view.days.map((d) => (measure === 'writing' ? d.blocks : d.pages)));
  const today = localDate(new Date());
  const unit = measure === 'writing' ? 'block' : 'page';
  const maxMonth = Math.max(
    1,
    ...view.months.map((m) => (measure === 'writing' ? m.blocks : m.pages)),
  );
  const openWeek = (weekId: string, event: MouseEvent) =>
    nav.openJournal({ weekId }, howFromEvent(event));
  const openMonth = (month: string, event: MouseEvent) =>
    nav.openJournal({ mode: { kind: 'month', month } }, howFromEvent(event));

  return (
    <>
      <div className={styles.stats} data-testid="year-stats">
        <Stat value={view.stats.weeksWritten} label="weeks written" />
        <Stat value={view.stats.blocks} label="Journal blocks" />
        <Stat value={view.stats.pagesEdited} label="pages edited" />
        <Stat value={view.stats.topicsUsed} label="topics used" />
      </div>
      <div className={styles.heatWrap}>
        <div
          className={styles.heatMonths}
          style={{ gridTemplateColumns: `28px repeat(${columns.length}, 11px)` }}
          aria-hidden="true"
        >
          <span />
          {columns.map((w, i) => {
            const { month } = weekMonth(w);
            const previous = i > 0 ? weekMonth(columns[i - 1]!).month : 0;
            return <span key={w}>{month !== previous ? shortMonthName(month) : ''}</span>;
          })}
        </div>
        <div
          className={styles.heat}
          style={{ gridTemplateColumns: `28px repeat(${columns.length}, 11px)` }}
          data-testid="year-heat"
        >
          {WEEKDAY_LABELS.map((label, i) => (
            <span
              key={`d${i}`}
              className={styles.weekday}
              style={{ gridColumn: 1, gridRow: i + 1 }}
            >
              {label}
            </span>
          ))}
          {columns.flatMap((w, c) =>
            Array.from({ length: 7 }, (_, d) => {
              const date = addDays(w, d);
              const week = stored.get(w);
              const n = value(date);
              const level = heatLevel(n, max);
              const label = `${dayLabel(date)}: ${n} ${unit}${n === 1 ? '' : 's'}`;
              const common = {
                className: styles.cell,
                style: { gridColumn: c + 2, gridRow: d + 1 },
                'data-level': level,
                'data-date': date,
                'data-today': date === today ? 'true' : undefined,
                title: label,
              };
              return week ? (
                <button
                  key={date}
                  type="button"
                  {...common}
                  aria-label={label}
                  data-testid="year-day"
                  onClick={(event) => openWeek(week.id, event)}
                  onAuxClick={(event) => event.button === 1 && openWeek(week.id, event)}
                />
              ) : (
                <span key={date} {...common} data-level={date > today ? 'none' : level} />
              );
            }),
          )}
        </div>
        <div className={styles.legend} aria-hidden="true">
          Less
          {[0, 1, 2, 3, 4].map((level) => (
            <span key={level} className={styles.cell} data-level={level} />
          ))}
          More
        </div>
      </div>
      <div data-testid="year-months">
        {view.months.map((m) => {
          const { year, month } = parseMonthKey(m.month);
          const amount = measure === 'writing' ? m.blocks : m.pages;
          return (
            <button
              key={m.month}
              type="button"
              className={styles.monthRow}
              data-testid="year-month"
              data-month={m.month}
              data-empty={m.weeks === 0 && m.pages === 0 ? 'true' : undefined}
              onClick={(event) => openMonth(monthKey(year, month), event)}
              onAuxClick={(event) => event.button === 1 && openMonth(m.month, event)}
            >
              <span className={styles.monthName}>{monthLabel(year, month).split(' ')[0]}</span>
              <span className={styles.barTrack}>
                <span className={styles.bar} style={{ width: `${(amount / maxMonth) * 100}%` }} />
              </span>
              <span className={styles.meta}>
                {m.weeks === 1 ? '1 week' : `${m.weeks} weeks`} · {m.blocks}{' '}
                {m.blocks === 1 ? 'block' : 'blocks'} · {m.pages} {m.pages === 1 ? 'page' : 'pages'}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className={styles.stat}>
      <b>{value.toLocaleString('en')}</b>
      <span>{label}</span>
    </div>
  );
}
