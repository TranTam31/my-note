// The native archive in the main process (ARCHITECTURE.md §11.3): the file dialogs, and switching
// to the workspace an archive was opened into. The worker writes and reads the archive; the
// renderer sees file and folder names only, and names a new workspace by a token.
import { randomUUID } from 'node:crypto';
import { basename, join } from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import type { ArchiveExportResult, ArchiveOpened, BridgeResult } from '../shared/bridge';
import type { WorkerHost } from './worker-host';

/** A whole workspace takes a while to read, write and check. */
const ARCHIVE_TIMEOUT_MS = 30 * 60 * 1000;

const today = () => new Date().toISOString().slice(0, 10);

/** Export everything: saves pending edits, asks where, and has the worker write the archive. */
export async function exportArchive(
  worker: WorkerHost,
  window: BrowserWindow | null,
  flush: () => Promise<void>,
): Promise<BridgeResult<ArchiveExportResult>> {
  const options: Electron.SaveDialogOptions = {
    title: 'Export the workspace as a MyNote archive',
    defaultPath: join(app.getPath('documents'), `MyNote ${today()}.zip`),
    filters: [{ name: 'MyNote archive (ZIP)', extensions: ['zip'] }],
  };
  const picked = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  if (picked.canceled || !picked.filePath) return { ok: true, value: { saved: false } };
  // Everything typed so far goes into the archive.
  await flush();
  const written = await worker.requestInternal(
    'archive.write',
    { path: picked.filePath, app: `MyNote ${app.getVersion()}` },
    ARCHIVE_TIMEOUT_MS,
  );
  if (!written.ok) return written;
  return { ok: true, value: { saved: true, name: basename(picked.filePath), ...written.value } };
}

/** Workspaces made from archives, waiting for the person to switch to them. */
const opened = new Map<string, string>();

/** Open an archive: asks for the file, then for an empty folder, and builds the workspace there. */
export async function openArchive(
  worker: WorkerHost,
  window: BrowserWindow | null,
): Promise<BridgeResult<ArchiveOpened | null>> {
  const show = (options: Electron.OpenDialogOptions) =>
    window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options);
  const file = await show({
    title: 'Open a MyNote archive',
    properties: ['openFile'],
    filters: [
      { name: 'MyNote archive (ZIP)', extensions: ['zip'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  const path = file.filePaths[0];
  if (file.canceled || !path) return { ok: true, value: null };
  const folder = await show({
    title: 'Choose an empty folder for the new workspace',
    buttonLabel: 'Use this folder',
    properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
  });
  const dir = folder.filePaths[0];
  if (folder.canceled || !dir) return { ok: true, value: null };
  const restored = await worker.requestInternal(
    'archive.restore',
    { path, dir },
    ARCHIVE_TIMEOUT_MS,
  );
  if (!restored.ok) return restored;
  const token = randomUUID();
  opened.set(token, dir);
  const { pages, blocks, assets } = restored.value;
  return { ok: true, value: { token, folder: basename(dir), pages, blocks, assets } };
}

/** The folder an opened archive's token names, once. */
export function takeOpenedWorkspace(token: string): string | null {
  const dir = opened.get(token) ?? null;
  opened.delete(token);
  return dir;
}
