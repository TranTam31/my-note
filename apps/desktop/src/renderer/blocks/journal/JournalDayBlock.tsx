// Editor half of a Journal day (PLAN.md P14.1–P14.2, ARCHITECTURE.md §14.3): a BlockNote layout
// block whose frame draws the date in a label column and the day's blocks in the slot beside it.
// Days are placed by the week's set-up, never from a menu; they sit at the top level of a week's
// editor (the week is the editor's root, so no layout block can name them in `children.allow`,
// and they stay `placeable: 'anywhere'`). A day holds any block except another day.
import { createReactBlockSpec, type ReactCustomBlockFrameProps } from '@blocknote/react';
import { dayLabel, isIsoDate, localDate, weekdayLabel } from '@mynote/model';
import { EditedPages } from './EditedPages';
import styles from './journal.module.css';

const journalDayConfig = {
  type: 'journalDay',
  // Fixed when the week is set up; an empty default never reaches the store (the codec writes
  // what the editor holds, and the store refuses an invalid date).
  propSchema: { date: { default: '' as string } },
  content: 'none',
  layoutOnly: true,
  children: { exclude: ['journalDay'] },
} as const;

function JournalDayFrame({ block, slotRef }: ReactCustomBlockFrameProps<typeof journalDayConfig>) {
  const date = block.props.date;
  const valid = isIsoDate(date);
  const today = valid && date === localDate(new Date());
  return (
    <div
      className={styles.day}
      data-testid="journal-day"
      data-date={date}
      data-today={today ? 'true' : undefined}
    >
      <div className={styles.label} contentEditable={false} data-no-box-select>
        {valid ? (
          <time dateTime={date} title={dayLabel(date)}>
            <span>{weekdayLabel(date)}</span>
            <span className={styles.dayNumber}>{Number(date.slice(8))}</span>
            {today && <i className={styles.todayTag}>Today</i>}
          </time>
        ) : null}
      </div>
      <div className={styles.body}>
        <div ref={slotRef} className={styles.slot} />
        {valid && <EditedPages date={date} />}
      </div>
    </div>
  );
}

export const journalDayBlockSpec = createReactBlockSpec(journalDayConfig, {
  renderFrame: JournalDayFrame,
});
