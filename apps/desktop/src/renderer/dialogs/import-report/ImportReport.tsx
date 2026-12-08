// Import report (ARCHITECTURE.md §11.2): what an import brought in and everything it changed or
// left out. An import ends with a notice; its Details button opens this dialog.
import { useSyncExternalStore } from 'react';
import type { ImportReport as Report, ImportResult } from '../../../shared/bridge';
import { call, errorMessage } from '../../services/bridge';
import { nav } from '../../services/navigation';
import { dismiss, notify } from '../../services/notices';
import { bumpRevision } from '../../services/workspace';
import { Dialog } from '../../ui/dialog/Dialog';
import styles from '../../ui/dialog/Dialog.module.css';

let current: Report | null = null;
let busy = false;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

function open(report: Report): void {
  current = report;
  emit();
}

function close(): void {
  current = null;
  emit();
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "3 pages, 2 databases with 5 records, 2 files". */
export function importSummary(report: Report): string {
  const parts = [plural(report.pages, 'page')];
  if (report.databases > 0) {
    parts.push(`${plural(report.databases, 'database')} with ${plural(report.records, 'record')}`);
  }
  if (report.files > 0) parts.push(plural(report.files, 'file'));
  return parts.join(', ');
}

/**
 * Runs an import while a notice says so, then opens its first page and sums it up; Details opens
 * the report. `start` returns null when the person cancelled the file dialog.
 */
export async function runImport(
  progressMessage: string,
  start: () => Promise<ImportResult | null>,
): Promise<ImportResult | null> {
  if (busy) return null;
  busy = true;
  let progress: number | null = null;
  try {
    // The notice stays until the call returns: right away when the dialog is cancelled.
    const pending = start();
    progress = notify({ message: progressMessage }, 30 * 60 * 1000);
    const result = await pending;
    if (!result) return null;
    bumpRevision();
    const first = result.rootIds[0];
    if (first) nav.openPage(first, 'replace');
    const issues = result.report.issues.reduce((sum, issue) => sum + issue.count, 0);
    notify(
      {
        message: `Imported ${importSummary(result.report)}${issues > 0 ? `, with ${plural(issues, 'note')}` : ''}.`,
        action: { label: 'Details', run: () => open(result.report) },
      },
      15_000,
    );
    return result;
  } catch (error) {
    notify({ message: `Import failed: ${errorMessage(error)}`, tone: 'error' }, 12_000);
    return null;
  } finally {
    if (progress !== null) dismiss(progress);
    busy = false;
  }
}

/** Import → Notion export: asks for the ZIP, imports it, opens its first page and reports. */
export function importNotionExport(): Promise<ImportResult | null> {
  return runImport('Importing the Notion export…', () => call('import.notion', {}));
}

/** Import → Markdown files or folder. */
export function importMarkdown(from: 'files' | 'folder'): Promise<ImportResult | null> {
  return runImport('Importing Markdown…', () => call('import.markdown', { from }));
}

export function ImportReport() {
  const report = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
  if (!report) return null;
  return (
    <Dialog label="Import report" heading onClose={close} testId="import-report">
      <p className={styles.note} data-testid="import-summary">
        Imported {importSummary(report)}.
      </p>
      {report.issues.length === 0 ? (
        <p className={styles.note}>Everything was imported as it was.</p>
      ) : (
        <ul className={styles.list}>
          {report.issues.map((issue, index) => (
            <li
              key={index}
              className={styles.note}
              data-testid="import-issue"
              data-code={issue.code}
            >
              {issue.message}
              {issue.count > 1 ? ` (${issue.count})` : ''}
              {issue.examples.length > 0 && (
                <span className={styles.path}> {issue.examples.join(', ')}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
