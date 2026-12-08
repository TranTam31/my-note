// Import → CSV (ARCHITECTURE.md §11.2): the file is chosen in the system dialog, then this dialog
// asks which column holds the titles and what type each column is. Nothing is guessed: every
// column starts as Text and the first one as the title.
import { useState, useSyncExternalStore } from 'react';
import type { CsvChosen, CsvColumnType } from '../../../shared/bridge';
import { call, errorMessage } from '../../services/bridge';
import { notify } from '../../services/notices';
import { Button } from '../../ui/button/Button';
import { Dialog } from '../../ui/dialog/Dialog';
import dialogStyles from '../../ui/dialog/Dialog.module.css';
import { runImport } from './ImportReport';
import styles from './CsvImport.module.css';

type Choice = CsvColumnType | 'title';

const CHOICES: { value: Choice; label: string }[] = [
  { value: 'title', label: 'Title' },
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'select', label: 'Select' },
  { value: 'multiSelect', label: 'Multi-select' },
  { value: 'date', label: 'Date' },
  { value: 'checkbox', label: 'Checkbox' },
  { value: 'url', label: 'URL' },
  { value: 'skip', label: 'Leave out' },
];

let current: CsvChosen | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

function close(): void {
  current = null;
  emit();
}

/** Import → CSV: asks for the file, then for its column choices. */
export async function importCsv(): Promise<void> {
  try {
    const chosen = await call('import.csvChoose', {});
    if (!chosen) return;
    current = chosen;
    emit();
  } catch (error) {
    notify({ message: `Import failed: ${errorMessage(error)}`, tone: 'error' }, 12_000);
  }
}

/** A few values of a column, to recognise it by. */
function sampleOf(chosen: CsvChosen, column: number): string {
  const values = chosen.sample
    .map((row) => row[column]?.trim() ?? '')
    .filter((v) => v !== '')
    .slice(0, 3)
    .map((v) => (v.length > 40 ? `${v.slice(0, 40)}…` : v));
  return values.join(', ');
}

function CsvForm({ chosen }: { chosen: CsvChosen }) {
  const [choices, setChoices] = useState<Choice[]>(() =>
    chosen.columns.map((_, i) => (i === 0 ? 'title' : 'text')),
  );
  const [dateOrder, setDateOrder] = useState<'dmy' | 'mdy'>('dmy');
  const [decimal, setDecimal] = useState<'.' | ','>(chosen.decimal);
  const titleColumn = choices.indexOf('title');

  const choose = (column: number, value: Choice) => {
    setChoices((previous) =>
      previous.map((choice, i) => {
        if (i === column) return value;
        // One title column: the old one becomes Text.
        if (value === 'title' && choice === 'title') return 'text';
        return choice;
      }),
    );
  };

  const submit = () => {
    if (titleColumn < 0) return;
    const types = choices.map((c) => (c === 'title' ? 'text' : c));
    const token = chosen.token;
    close();
    void runImport('Importing the CSV…', () =>
      call('import.csv', { token, titleColumn, types, dateOrder, decimal }),
    );
  };

  const rows = chosen.rowCount;
  return (
    <>
      <p className={dialogStyles.note}>
        {chosen.name}: {rows.toLocaleString('en')} {rows === 1 ? 'row' : 'rows'}. Choose the column
        that names each record and a type for every other column. Values that do not fit their type
        are left empty and listed in the report.
      </p>
      <ul className={`${dialogStyles.list} ${styles.columns}`} data-testid="csv-columns">
        {chosen.columns.map((name, index) => (
          <li key={index} className={styles.column} data-testid="csv-column" data-column={index}>
            <span className={styles.name}>
              <span className={styles.title}>{name}</span>
              <span className={dialogStyles.path}>{sampleOf(chosen, index) || 'Empty'}</span>
            </span>
            <select
              className={styles.select}
              aria-label={`Type of ${name}`}
              data-testid="csv-type"
              value={choices[index]}
              onChange={(event) => choose(index, event.target.value as Choice)}
            >
              {CHOICES.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      {choices.includes('date') && (
        <label className={styles.dateOrder}>
          <span>Dates such as 03/04/2026 are</span>
          <select
            className={styles.select}
            data-testid="csv-date-order"
            value={dateOrder}
            onChange={(event) => setDateOrder(event.target.value as 'dmy' | 'mdy')}
          >
            <option value="dmy">day first (3 April)</option>
            <option value="mdy">month first (March 4)</option>
          </select>
        </label>
      )}
      {choices.includes('number') && (
        <label className={styles.dateOrder}>
          <span>Numbers are written</span>
          <select
            className={styles.select}
            data-testid="csv-decimal"
            value={decimal}
            onChange={(event) => setDecimal(event.target.value as '.' | ',')}
          >
            <option value=".">1,234.5</option>
            <option value=",">1.234,5</option>
          </select>
        </label>
      )}
      <div className={dialogStyles.footer}>
        {titleColumn < 0 && <span className={styles.warning}>Choose a title column.</span>}
        <Button variant="text" onClick={close}>
          Cancel
        </Button>
        <Button
          variant="primary"
          data-testid="csv-import-confirm"
          disabled={titleColumn < 0}
          onClick={submit}
        >
          Import
        </Button>
      </div>
    </>
  );
}

export function CsvImport() {
  const chosen = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  if (!chosen) return null;
  return (
    <Dialog label="Import CSV as a database" heading onClose={close} testId="csv-import">
      <CsvForm key={chosen.token} chosen={chosen} />
    </Dialog>
  );
}
