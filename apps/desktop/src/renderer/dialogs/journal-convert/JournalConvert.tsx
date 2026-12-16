// Convert into Journal (ARCHITECTURE.md §14.3, PLAN.md P14.8): a Notion journal already imported
// (a year page, month toggles, a database of week pages, each a table of days) becomes weeks and
// days of the Journal. The worker plans it first; the user reviews every guess (a label read by
// its row's place, a week without a table, a heading that names a day, a copied week) and may
// change the week or the day where the dialog offers it. Nothing is written before Convert, the
// write is one transaction, and the source page stays as it was.
import {
  addDays,
  localDate,
  weekRange,
  weekdayLabel,
  type ConvertChoices,
  type ConvertNotice,
  type ConvertNoticeKind,
  type IsoDate,
} from '@mynote/model';
import { useState, useSyncExternalStore } from 'react';
import type { JournalConversionPreview, JournalConversionResult } from '../../../shared/bridge';
import { flushEditors } from '../../editor/saving/open-editors';
import { call, errorMessage } from '../../services/bridge';
import { journalWeeksChanged } from '../../services/journal-events';
import { nav } from '../../services/navigation';
import { notify } from '../../services/notices';
import { bumpRevision } from '../../services/workspace';
import { Button } from '../../ui/button/Button';
import { Dialog } from '../../ui/dialog/Dialog';
import dialogStyles from '../../ui/dialog/Dialog.module.css';
import { backUpNow } from '../import-report/archive';
import styles from './JournalConvert.module.css';

type State =
  | { step: 'loading'; rootId: string }
  | {
      step: 'review';
      rootId: string;
      preview: JournalConversionPreview;
      choices: ConvertChoices;
      /** A new preview with changed choices is on its way. */
      updating: boolean;
    }
  | { step: 'running'; preview: JournalConversionPreview }
  | { step: 'done'; title: string; result: JournalConversionResult };

let state: State | null = null;
const listeners = new Set<() => void>();
const set = (next: State | null) => {
  state = next;
  for (const listener of [...listeners]) listener();
};

const today = () => localDate(new Date());
const count = (n: number, word: string, many = `${word}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? word : many}`;
const day = (date: IsoDate) => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
};

/** Page menu → Convert into Journal: plans the conversion of this page and opens the review. */
export async function convertIntoJournal(rootId: string): Promise<void> {
  if (state) return;
  set({ step: 'loading', rootId });
  try {
    await flushEditors();
    const preview = await call('journal.convertPreview', { rootId, today: today() });
    if (preview.weeks.length === 0) {
      set(null);
      notify(
        {
          message:
            'Nothing to convert: this page holds no week pages under month toggles (“Tháng 1”, “Month 1”).',
        },
        12_000,
      );
      return;
    }
    set({ step: 'review', rootId, preview, choices: {}, updating: false });
  } catch (error) {
    set(null);
    notify(
      { message: `The journal could not be read: ${errorMessage(error)}`, tone: 'error' },
      12_000,
    );
  }
}

async function choose(change: (choices: ConvertChoices) => ConvertChoices): Promise<void> {
  if (state?.step !== 'review') return;
  const choices = change(state.choices);
  const { rootId } = state;
  set({ ...state, choices, updating: true });
  try {
    const preview = await call('journal.convertPreview', { rootId, today: today(), choices });
    if (state?.step === 'review') set({ ...state, preview, choices, updating: false });
  } catch (error) {
    if (state?.step === 'review') set({ ...state, updating: false });
    notify({ message: errorMessage(error), tone: 'error' }, 12_000);
  }
}

async function run(): Promise<void> {
  if (state?.step !== 'review') return;
  const { rootId, preview, choices } = state;
  set({ step: 'running', preview });
  try {
    await flushEditors();
    const result = await call('journal.convert', {
      rootId,
      today: today(),
      choices,
      sourceHash: preview.sourceHash,
    });
    // Only Journal weeks were written: open Journal views read them again (a patch would not
    // bring a new toggle's children into an open week).
    bumpRevision();
    journalWeeksChanged();
    set({ step: 'done', title: preview.title, result });
  } catch (error) {
    notify({ message: `Nothing was converted: ${errorMessage(error)}`, tone: 'error' }, 15_000);
    set(null);
  }
}

function close() {
  if (state?.step === 'running') return;
  set(null);
}

/** Notices the user should look at, and those that say what was done for them. */
const CHECK: readonly ConvertNoticeKind[] = [
  'future',
  'no-table',
  'only-in-copy',
  'label',
  'no-label',
  'date-heading',
  'year',
];
const DONE: readonly ConvertNoticeKind[] = ['merged', 'copy', 'same', 'two-places'];

function WeekChoice({ notice, choices }: { notice: ConvertNotice; choices: ConvertChoices }) {
  const current = choices.weekStarts?.[notice.sourceId] ?? notice.weekStart!;
  const options = Array.from({ length: 13 }, (_, i) => addDays(current, 7 * (i - 6)));
  return (
    <label className={styles.choice}>
      Week of
      <select
        value={current}
        data-testid="journal-convert-week"
        onChange={(event) =>
          void choose((c) => ({
            ...c,
            weekStarts: { ...c.weekStarts, [notice.sourceId]: event.target.value },
          }))
        }
      >
        {options.map((week) => (
          <option key={week} value={week}>
            {weekRange(week)} {week.slice(0, 4)}
          </option>
        ))}
      </select>
    </label>
  );
}

function DayChoice({ notice, choices }: { notice: ConvertNotice; choices: ConvertChoices }) {
  const blockId = notice.blockId!;
  const date = notice.date!;
  const moved = choices.intoDay?.[blockId] !== undefined;
  return (
    <label className={styles.choice}>
      <input
        type="checkbox"
        checked={moved}
        data-testid="journal-convert-into-day"
        onChange={(event) => {
          const into = event.target.checked;
          void choose((c) => {
            const intoDay = { ...c.intoDay };
            if (into) intoDay[blockId] = date;
            else delete intoDay[blockId];
            return { ...c, intoDay };
          });
        }}
      />
      Move into {weekdayLabel(date)} {day(date)}
    </label>
  );
}

function NoticeList({
  notices,
  choices,
  testId,
}: {
  notices: readonly ConvertNotice[];
  choices: ConvertChoices;
  testId: string;
}) {
  return (
    <ul className={styles.notices} data-testid={testId}>
      {notices.map((notice) => (
        <li key={notice.key} className={styles.notice} data-kind={notice.kind}>
          <span className={styles.where}>{notice.path}</span>
          <span className={styles.message}>{notice.message}</span>
          {notice.choice === 'weekStart' && notice.weekStart && (
            <WeekChoice notice={notice} choices={choices} />
          )}
          {notice.choice === 'intoDay' && notice.blockId && notice.date && (
            <DayChoice notice={notice} choices={choices} />
          )}
        </li>
      ))}
    </ul>
  );
}

export function JournalConvertDialog() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
  const [backingUp, setBackingUp] = useState(false);
  if (!current) return null;
  return (
    <Dialog
      label="Convert into Journal"
      heading
      onClose={close}
      testId="journal-convert"
      width={720}
    >
      {current.step === 'loading' && (
        <p className={dialogStyles.note} data-testid="journal-convert-loading">
          Reading the journal…
        </p>
      )}
      {current.step === 'review' && (
        <Review
          preview={current.preview}
          choices={current.choices}
          updating={current.updating}
          backingUp={backingUp}
          onBackUp={() => {
            setBackingUp(true);
            void backUpNow().finally(() => setBackingUp(false));
          }}
        />
      )}
      {current.step === 'running' && (
        <p className={dialogStyles.note} data-testid="journal-convert-running">
          Converting {count(current.preview.weeks.length, 'week')}… The text is checked against the
          source before anything is kept.
        </p>
      )}
      {current.step === 'done' && (
        <>
          <p className={dialogStyles.note} data-testid="journal-convert-done">
            Converted “{current.title}”: {count(current.result.weeks, 'week')} (
            {count(current.result.createdWeeks, 'new week')}), {count(current.result.days, 'day')}{' '}
            and {count(current.result.blocks, 'block')} written. Every line was checked against the
            source, which stays as it was.
          </p>
          <div className={dialogStyles.footer}>
            <Button variant="text" data-testid="journal-convert-close" onClick={close}>
              Close
            </Button>
            <Button
              variant="primary"
              data-testid="journal-convert-open"
              onClick={() => {
                close();
                nav.openJournal({}, 'newTabFront');
              }}
            >
              Open the Journal
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}

function Review({
  preview,
  choices,
  updating,
  backingUp,
  onBackUp,
}: {
  preview: JournalConversionPreview;
  choices: ConvertChoices;
  updating: boolean;
  backingUp: boolean;
  onBackUp(): void;
}) {
  const { stats, weeks } = preview;
  const first = weeks[0]!.weekStart;
  const last = weeks.at(-1)!.weekStart;
  const existing = weeks.filter((w) => w.existing);
  const check = preview.notices.filter((n) => CHECK.includes(n.kind));
  const done = preview.notices.filter((n) => DONE.includes(n.kind));
  const left = preview.notices.filter((n) => n.kind === 'left');
  return (
    <>
      <div className={styles.body}>
        <p className={styles.summary} data-testid="journal-convert-summary">
          “{preview.title}” becomes {count(weeks.length, 'week')} and {count(stats.days, 'day')} of
          the Journal, from the week of {day(first)} to the week of {day(last)}:{' '}
          {count(stats.paragraphs, 'paragraph')} from the day tables and{' '}
          {count(stats.copiedBlocks, 'block')} copied beside them. The page and everything in it
          stay as they are.
        </p>
        {existing.length > 0 && (
          <p className={styles.summary} data-testid="journal-convert-existing">
            Already in the Journal: the week of{' '}
            {existing.map((w) => day(w.weekStart)).join(', the week of ')}. What is written there
            stays; the converted lines go first in each day.
          </p>
        )}
        {preview.convertedAt !== undefined && (
          <p className={styles.warning} data-testid="journal-convert-again">
            This page was converted on {new Date(preview.convertedAt).toLocaleString('en-GB')}.
            Converting it again is refused, so nothing is copied twice.
          </p>
        )}
        {check.length > 0 && (
          <>
            <h3 className={styles.heading}>Check these ({check.length})</h3>
            <NoticeList notices={check} choices={choices} testId="journal-convert-check" />
          </>
        )}
        {done.length > 0 && (
          <>
            <h3 className={styles.heading}>Done for you ({done.length})</h3>
            <NoticeList notices={done} choices={choices} testId="journal-convert-merged" />
          </>
        )}
        {left.length > 0 && (
          <>
            <h3 className={styles.heading}>Left where they are ({left.length})</h3>
            <NoticeList notices={left} choices={choices} testId="journal-convert-left" />
          </>
        )}
      </div>
      <div className={dialogStyles.footer}>
        <Button
          variant="text"
          disabled={backingUp}
          data-testid="journal-convert-backup"
          onClick={onBackUp}
        >
          {backingUp ? 'Backing up…' : 'Back up first…'}
        </Button>
        <Button variant="text" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="primary"
          data-testid="journal-convert-confirm"
          disabled={backingUp || updating || preview.convertedAt !== undefined}
          onClick={() => void run()}
        >
          {updating ? 'Updating…' : `Convert ${count(weeks.length, 'week')}`}
        </Button>
      </div>
    </>
  );
}
