// Imports in the main process (ARCHITECTURE.md §11.2): the file dialog. The worker reads the
// chosen file and writes the import; the renderer only ever sees the result, and names a chosen
// CSV by a token, never by its path.
import { randomUUID } from 'node:crypto';
import { basename, extname } from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import type {
  BridgeResult,
  CsvChoices,
  CsvChosen,
  ImportResult,
  NotionRepairResult,
} from '../shared/bridge';
import type { WorkerHost } from './worker-host';

async function showOpen(
  window: BrowserWindow | null,
  options: Electron.OpenDialogOptions,
): Promise<string[]> {
  const picked = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  return picked.canceled ? [] : picked.filePaths;
}

/** A large export takes a while to read and write; the worker answers when it is done. */
const IMPORT_TIMEOUT_MS = 30 * 60 * 1000;

/** Import → Notion export: a ZIP chosen in the system dialog; null when cancelled. */
export async function chooseNotionExport(
  worker: WorkerHost,
  window: BrowserWindow | null,
): Promise<BridgeResult<ImportResult | null>> {
  const options: Electron.OpenDialogOptions = {
    title: 'Import a Notion export',
    properties: ['openFile'],
    filters: [
      { name: 'Notion export (ZIP)', extensions: ['zip'] },
      { name: 'All files', extensions: ['*'] },
    ],
  };
  const [path] = await showOpen(window, options);
  if (!path) return { ok: true, value: null };
  return worker.requestInternal(
    'import.notionExport',
    { path, name: basename(path) },
    IMPORT_TIMEOUT_MS,
  );
}

/**
 * Import → Repair from a Notion export: the same ZIP an earlier import read, chosen in the system
 * dialog; null when cancelled (PLAN.md P11.10).
 */
export async function chooseNotionRepair(
  worker: WorkerHost,
  window: BrowserWindow | null,
): Promise<BridgeResult<NotionRepairResult | null>> {
  const [path] = await showOpen(window, {
    title: 'Repair from a Notion export',
    properties: ['openFile'],
    filters: [
      { name: 'Notion export (ZIP)', extensions: ['zip'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (!path) return { ok: true, value: null };
  return worker.requestInternal('import.notionRepairExport', { path }, IMPORT_TIMEOUT_MS);
}

/** Import → Markdown: `.md` files or one ZIP of them, or a folder; null when cancelled. */
export async function chooseMarkdown(
  worker: WorkerHost,
  window: BrowserWindow | null,
  from: 'files' | 'folder',
): Promise<BridgeResult<ImportResult | null>> {
  const paths =
    from === 'folder'
      ? await showOpen(window, {
          title: 'Import a folder of Markdown files',
          properties: ['openDirectory'],
        })
      : await showOpen(window, {
          title: 'Import Markdown files',
          properties: ['openFile', 'multiSelections'],
          filters: [
            { name: 'Markdown files or a ZIP of them', extensions: ['md', 'markdown', 'zip'] },
            { name: 'All files', extensions: ['*'] },
          ],
        });
  if (paths.length === 0) return { ok: true, value: null };
  const zips = paths.filter((p) => extname(p).toLowerCase() === '.zip');
  if (zips.length > 0 && paths.length > 1) {
    return {
      ok: false,
      error: { code: 'invalid-file', message: 'Choose Markdown files, or one ZIP of them.' },
    };
  }
  const kind = from === 'folder' ? 'folder' : zips.length === 1 ? 'zip' : 'files';
  const first = paths[0]!;
  const name = kind === 'files' && paths.length > 1 ? 'Markdown import' : basename(first);
  return worker.requestInternal('import.markdownFiles', { paths, kind, name }, IMPORT_TIMEOUT_MS);
}

/** The CSV waiting for its column choices. One at a time: choosing another replaces it. */
let pendingCsv: { token: string; path: string } | null = null;

/** Import → CSV, step 1: the system dialog, then the file's columns and first rows. */
export async function chooseCsv(
  worker: WorkerHost,
  window: BrowserWindow | null,
): Promise<BridgeResult<CsvChosen | null>> {
  const [path] = await showOpen(window, {
    title: 'Import a CSV file as a database',
    properties: ['openFile'],
    filters: [
      { name: 'CSV files', extensions: ['csv', 'tsv', 'txt'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (!path) return { ok: true, value: null };
  const preview = await worker.requestInternal('import.csvPreview', { path });
  if (!preview.ok) return preview;
  pendingCsv = { token: randomUUID(), path };
  return { ok: true, value: { ...preview.value, token: pendingCsv.token, name: basename(path) } };
}

/** Import → CSV, step 2: the chosen file, imported with the person's choices. */
export async function importCsv(
  worker: WorkerHost,
  input: CsvChoices & { token: string },
): Promise<BridgeResult<ImportResult>> {
  if (!pendingCsv || pendingCsv.token !== input.token) {
    return {
      ok: false,
      error: { code: 'invalid-request', message: 'Choose the CSV file again.' },
    };
  }
  const { path } = pendingCsv;
  pendingCsv = null;
  const { titleColumn, types, dateOrder, decimal } = input;
  return worker.requestInternal(
    'import.csvFile',
    { path, name: basename(path), choices: { titleColumn, types, dateOrder, decimal } },
    IMPORT_TIMEOUT_MS,
  );
}
