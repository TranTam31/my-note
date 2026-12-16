// The month button of the Journal's weeks and month views (§14.3; design/journal.html, "Choose a
// week"): the month's name with a chevron, opening a panel. In the weeks view the panel lists the
// months on the left and the chosen month's weeks on the right; in the month view, the months.
import { isoWeek, localDate, monthLabel, weekRange } from '@mynote/model';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Icon } from '../../ui/icon/Icon';
import { anchorBelow, Popover, type Anchor } from '../../ui/popover/Popover';
import { useRead } from './read/use-read';
import { monthOfWeek, weekGist, type SpanMonth } from './week-nav';
import styles from './WeekChooser.module.css';

/** The month button's panel: where it opens (null while closed), and how to open and close it. */
export interface MonthPanel {
  at: Anchor | null;
  toggle(button: HTMLElement): void;
  close(): void;
}

export function useMonthPanel(): MonthPanel {
  const [at, setAt] = useState<Anchor | null>(null);
  /** The button that opened the panel: the focus goes back to it. */
  const buttonRef = useRef<HTMLElement | null>(null);
  const close = useCallback(() => {
    setAt(null);
    buttonRef.current?.focus();
  }, []);
  const toggle = useCallback(
    (button: HTMLElement) => {
      buttonRef.current = button;
      if (at) close();
      else setAt(anchorBelow(button));
    },
    [at, close],
  );
  return { at, toggle, close };
}

/** The month's name as a button that opens the panel under it. */
export function MonthButton({
  label,
  testId,
  titleTestId,
  panel,
}: {
  label: string;
  testId: string;
  /** The test ID of the name itself (the month view's title). */
  titleTestId?: string;
  panel: MonthPanel;
}) {
  return (
    <button
      type="button"
      className={styles.monthButton}
      data-testid={testId}
      aria-haspopup="dialog"
      aria-expanded={panel.at !== null}
      // Part of the panel for its outside-press rule: a press here closes it with the click.
      data-popover=""
      onClick={(event) => panel.toggle(event.currentTarget)}
    >
      <span data-testid={titleTestId}>{label}</span>
      <Icon name="chev-down" size={16} />
    </button>
  );
}

function MonthList({
  months,
  selected,
  onChoose,
}: {
  months: readonly SpanMonth[];
  selected: string;
  onChoose(key: string): void;
}) {
  const current = monthOfWeek(localDate(new Date()));
  const listRef = useRef<HTMLDivElement>(null);
  // The chosen month in view: the list scrolls itself, a frame later, once the panel that has just
  // opened is placed and focused, and again when the list grows (the Journal's weeks still loading).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const list = listRef.current;
      const item = list?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!list || !item) return;
      const top = item.offsetTop;
      if (top < list.scrollTop || top + item.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top - (list.clientHeight - item.offsetHeight) / 2;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selected, months.length]);
  return (
    <div ref={listRef} className={styles.months} role="listbox" aria-label="Months">
      {months.map((m, index) => (
        <div key={m.key} role="presentation">
          {(index === 0 || months[index - 1]!.year !== m.year) && (
            <div className={styles.year}>{m.year}</div>
          )}
          <button
            type="button"
            role="option"
            className={styles.month}
            data-testid="chooser-month"
            data-month={m.key}
            data-current={m.key === current ? 'true' : undefined}
            aria-selected={m.key === selected}
            onClick={() => onChoose(m.key)}
          >
            {monthLabel(m.year, m.month).split(' ')[0]}
            <span className={styles.count}>
              {m.weeks.length === 1 ? '1 week' : `${m.weeks.length} weeks`}
            </span>
          </button>
        </div>
      ))}
    </div>
  );
}

/** The weeks view's panel: months, and the weeks of the month chosen among them. */
export function WeekChooser({
  at,
  months,
  shown,
  onPick,
  onClose,
}: {
  at: Anchor;
  months: readonly SpanMonth[];
  /** The week the view shows. */
  shown: string;
  onPick(weekStart: string): void;
  onClose(): void;
}) {
  const [selected, setSelected] = useState(() => monthOfWeek(shown));
  /** Which side the arrow keys move in: the months, or the weeks (with the one marked). */
  const [side, setSide] = useState<{ in: 'months' } | { in: 'weeks'; index: number }>({
    in: 'months',
  });
  const month = months.find((m) => m.key === selected) ?? months[0];
  const read = useRead('journal.month', { month: month?.key ?? selected });
  const gists = useMemo(() => {
    const out = new Map<string, { title?: string; first: string; blocks: number }>();
    if (read.state !== 'ready') return out;
    for (const week of read.value.weeks) {
      out.set(week.weekStart, { ...weekGist(week), ...(week.title ? { title: week.title } : {}) });
    }
    return out;
  }, [read]);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => boxRef.current?.focus(), []);
  if (!month) return null;
  const weeks = month.weeks;

  const choose = (key: string) => {
    setSelected(key);
    setSide({ in: 'months' });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const at = months.findIndex((m) => m.key === month.key);
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (side.in === 'months') {
        const next = months[at + step];
        if (next) setSelected(next.key);
      } else {
        setSide({ in: 'weeks', index: Math.max(0, Math.min(weeks.length - 1, side.index + step)) });
      }
    } else if (event.key === 'ArrowRight' && side.in === 'months' && weeks.length > 0) {
      event.preventDefault();
      setSide({ in: 'weeks', index: 0 });
    } else if (event.key === 'ArrowLeft' && side.in === 'weeks') {
      event.preventDefault();
      setSide({ in: 'months' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const week = side.in === 'weeks' ? weeks[side.index] : weeks[0];
      if (week) onPick(week);
    }
  };

  return (
    <Popover at={at} onClose={onClose} testId="week-chooser" width={600}>
      <div
        ref={boxRef}
        className={styles.chooser}
        tabIndex={-1}
        role="dialog"
        aria-label="Go to a week"
        onKeyDown={onKeyDown}
      >
        <MonthList months={months} selected={month.key} onChoose={choose} />
        <div className={styles.weeks}>
          <div className={styles.head}>
            {monthLabel(month.year, month.month)}
            <span>{weeks.length === 1 ? '1 week' : `${weeks.length} weeks`}</span>
          </div>
          {weeks.map((weekStart, index) => {
            const gist = gists.get(weekStart);
            // Read but not stored: nobody wrote in that week.
            const blank = read.state === 'ready' && (!gist || gist.blocks === 0);
            return (
              <button
                key={weekStart}
                type="button"
                className={styles.week}
                data-testid="chooser-week"
                data-week-start={weekStart}
                data-blank={blank ? 'true' : undefined}
                data-marked={side.in === 'weeks' && side.index === index ? 'true' : undefined}
                aria-current={weekStart === shown ? 'true' : undefined}
                onClick={() => onPick(weekStart)}
              >
                <span className={styles.weekLine}>
                  Week {isoWeek(weekStart).week}
                  <i>{weekRange(weekStart)}</i>
                  {gist?.title && <em>{gist.title}</em>}
                </span>
                <span className={styles.blocks}>
                  {gist && gist.blocks > 0
                    ? gist.blocks === 1
                      ? '1 block'
                      : `${gist.blocks} blocks`
                    : ''}
                </span>
                <span className={styles.first}>
                  {read.state !== 'ready' ? ' ' : blank ? 'Nothing written' : gist?.first || ' '}
                </span>
              </button>
            );
          })}
        </div>
        <div className={styles.foot}>
          <span>↑↓ month</span>
          <span>→ its weeks</span>
          <span>Enter opens</span>
          <span>Esc closes</span>
        </div>
      </div>
    </Popover>
  );
}

/** The month view's panel: the months, one click opens one. */
export function MonthChooser({
  at,
  months,
  shown,
  onPick,
  onClose,
}: {
  at: Anchor;
  months: readonly SpanMonth[];
  shown: string;
  onPick(key: string): void;
  onClose(): void;
}) {
  const [selected, setSelected] = useState(shown);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => boxRef.current?.focus(), []);
  const onKeyDown = (event: KeyboardEvent) => {
    const at = months.findIndex((m) => m.key === selected);
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const next = months[(at < 0 ? 0 : at) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) setSelected(next.key);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      onPick(selected);
    }
  };
  return (
    <Popover at={at} onClose={onClose} testId="month-chooser" width={240}>
      <div
        ref={boxRef}
        className={styles.single}
        tabIndex={-1}
        role="dialog"
        aria-label="Go to a month"
        onKeyDown={onKeyDown}
      >
        <MonthList months={months} selected={selected} onChoose={onPick} />
      </div>
    </Popover>
  );
}
