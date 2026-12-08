// Imports in the main process (ARCHITECTURE.md §11.2): the file dialog. The worker reads the
// chosen file and writes the import; the renderer only ever sees the result.
import { basename } from 'node:path';
import { dialog, type BrowserWindow } from 'electron';
import type { BridgeResult, ImportResult } from '../shared/bridge';
import type { WorkerHost } from './worker-host';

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
  const picked = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  const path = picked.filePaths[0];
  if (picked.canceled || !path) return { ok: true, value: null };
  return worker.requestInternal(
    'import.notionExport',
    { path, name: basename(path) },
    IMPORT_TIMEOUT_MS,
  );
}
