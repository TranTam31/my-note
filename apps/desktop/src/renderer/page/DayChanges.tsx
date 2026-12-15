// A day's changes in a page opened from the Journal's Edited pages (ARCHITECTURE.md §14.3,
// design/journal.html `.changes-bar`): a bar with the day, how many blocks were added, changed and
// removed, ↑ ↓ to step through them and × to hide the tints. Added blocks are tinted green and
// changed ones amber, drawn as the reveal highlight is (a style rule keyed by `data-id`, never on
// BlockNote's DOM); hovering a changed block shows its text before that day. Removed blocks are
// no longer in the page: the bar lists their text.
import { dayLabel, weekdayLabel } from '@mynote/model';
import { useEffect, useState, type RefObject } from 'react';
import type { DayChanges as Changes } from '../../shared/bridge';
import { request } from '../services/bridge';
import { hideDayChanges } from '../services/edited-pages';
import { useRevision } from '../services/workspace';
import { IconButton } from '../ui/button/IconButton';
import styles from './DayChanges.module.css';

const BLOCK = '.bn-block-outer[data-id]';

export function DayChanges({
  pageId,
  day,
  scrollRef,
}: {
  pageId: string;
  day: string;
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const [changes, setChanges] = useState<Changes | null>(null);
  /** The change stepped to, and its place among them when it was stepped to. */
  const [current, setCurrent] = useState<{ id: string; position: number } | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [tip, setTip] = useState<{ text: string; top: number; left: number } | null>(null);
  const revision = useRevision();

  useEffect(() => {
    let cancelled = false;
    void request('history.dayChanges', { pageId, day }).then((result) => {
      if (!cancelled && result.ok) setChanges(result.value);
    });
    return () => {
      cancelled = true;
    };
  }, [pageId, day, revision]);

  // Hovering a changed block shows its text before that day.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || !changes) return;
    const before = new Map(changes.changed.map((c) => [c.id, c.before]));
    const over = (event: MouseEvent) => {
      const block = (event.target as Element | null)?.closest<HTMLElement>(BLOCK);
      const text = block ? before.get(block.dataset.id!) : undefined;
      if (!block || text === undefined) {
        setTip(null);
        return;
      }
      const box = block.getBoundingClientRect();
      setTip({ text: text || 'Empty', top: box.bottom + 4, left: box.left });
    };
    const leave = () => setTip(null);
    scroller.addEventListener('mouseover', over);
    scroller.addEventListener('mouseleave', leave);
    scroller.addEventListener('scroll', leave);
    return () => {
      scroller.removeEventListener('mouseover', over);
      scroller.removeEventListener('mouseleave', leave);
      scroller.removeEventListener('scroll', leave);
    };
  }, [scrollRef, changes]);

  if (!changes) return null;
  const added = new Set(changes.added);
  const changed = new Set(changes.changed.map((c) => c.id));
  /** The tinted blocks in the page's order, read when stepping (blocks move as it is edited). */
  const inOrder = () =>
    [...(scrollRef.current?.querySelectorAll<HTMLElement>(BLOCK) ?? [])]
      .map((el) => el.dataset.id!)
      .filter((id) => added.has(id) || changed.has(id));
  const step = (direction: 1 | -1) => {
    const ids = inOrder();
    if (ids.length === 0) return;
    const at = current === null ? -1 : ids.indexOf(current.id);
    const next =
      at < 0 ? (direction === 1 ? 0 : ids.length - 1) : (at + direction + ids.length) % ids.length;
    const id = ids[next]!;
    setCurrent({ id, position: next + 1 });
    scrollRef.current
      ?.querySelector(`.bn-block-outer[data-id="${CSS.escape(id)}"]`)
      ?.scrollIntoView({ block: 'center' });
  };
  const total = added.size + changed.size;
  const position = current?.position ?? 0;
  const scope = `[data-page-id="${CSS.escape(pageId)}"][data-day-changes]`;
  const rule = (ids: Iterable<string>, body: string) =>
    [...ids]
      .map((id) => `${scope} .bn-block-outer[data-id="${CSS.escape(id)}"] > .bn-block`)
      .join(',\n') + ` { ${body} }`;

  return (
    <div
      className={styles.bar}
      data-testid="day-changes"
      data-day={day}
      data-added={changes.added.length}
      data-changed={changes.changed.length}
      data-removed={changes.removed.length}
    >
      <style>
        {[
          added.size > 0 &&
            rule(
              added,
              'background: var(--edit-added); box-shadow: inset 2px 0 0 var(--edit-added-bar); border-radius: 4px;',
            ),
          changed.size > 0 &&
            rule(
              changed,
              'background: var(--edit-changed); box-shadow: inset 2px 0 0 var(--edit-changed-bar); border-radius: 4px;',
            ),
          current !== null &&
            rule([current.id], 'outline: 2px solid var(--accent); outline-offset: 1px;'),
        ]
          .filter(Boolean)
          .join('\n')}
      </style>
      <span>
        Changes on{' '}
        <b>
          {weekdayLabel(day)} {dayLabel(day).replace(/ \d{4}$/, '')}
        </b>
      </span>
      <span className={styles.legend}>
        <i className={styles.addedSwatch} />
        {changes.added.length} added
      </span>
      <span className={styles.legend}>
        <i className={styles.changedSwatch} />
        {changes.changed.length} changed
      </span>
      {changes.removed.length > 0 ? (
        <button
          type="button"
          className={[styles.legend, styles.legendButton].join(' ')}
          aria-expanded={showRemoved}
          data-testid="day-changes-removed"
          onClick={() => setShowRemoved(!showRemoved)}
        >
          <i className={styles.removedSwatch} />
          {changes.removed.length} removed
        </button>
      ) : (
        <span className={styles.legend}>
          <i className={styles.removedSwatch} />0 removed
        </span>
      )}
      <span className={styles.stepper}>
        <IconButton
          icon="chev-up"
          label="Previous change"
          size="small"
          disabled={total === 0}
          onClick={() => step(-1)}
        />
        <span data-testid="day-changes-position">
          {position} of {total}
        </span>
        <IconButton
          icon="chev-down"
          label="Next change"
          size="small"
          disabled={total === 0}
          onClick={() => step(1)}
        />
        <IconButton
          icon="x"
          label="Hide changes"
          size="small"
          onClick={() => hideDayChanges(pageId)}
        />
      </span>
      {showRemoved && (
        <ul className={styles.removedList} data-testid="day-changes-removed-list">
          {changes.removed.map((block) => (
            <li key={block.id}>
              <s>{block.before || 'Empty block'}</s>
            </li>
          ))}
        </ul>
      )}
      {tip && (
        <div
          className={styles.tip}
          role="tooltip"
          data-testid="day-changes-before"
          style={{ top: tip.top, left: tip.left }}
        >
          <div className={styles.tipHeading}>Before this day</div>
          {tip.text}
        </div>
      )}
    </div>
  );
}
