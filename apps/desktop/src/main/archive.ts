// The native archive in the main process (ARCHITECTURE.md §11.3): the file dialogs, and switching
// to the workspace an archive was opened into. The worker writes and reads the archive; the
// renderer sees file and folder names only, and names a new workspace by a token.
import { basename, join } from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import type { ArchiveExportResult, ArchiveOpened, BridgeResult } from '../shared/bridge';
import type { WorkerHost } from './worker-host';
import { knownWorkspaceIds, offerWorkspace } from './workspaces';

/** A whole workspace takes a while to read, write and check. */
export const ARCHIVE_TIMEOUT_MS = 30 * 60 * 1000;

const today = () => new Date().toISOString().slice(0, 10);

/** Export everything: saves pending edits, asks where, and has the worker write the archive. */
export async function exportArchive(
  worker: WorkerHost,
  window: BrowserWindow | null,
  flush: () => Promise<void>,
): Promise<BridgeResult<ArchiveExportResult>> {
  // An archive is for reading the notes elsewhere, so it is not encrypted (§11.3): say so first.
  const state = await worker.requestInternal('lock.status', {});
  if (state.ok && state.value.encrypted) {
    const message: Electron.MessageBoxOptions = {
      type: 'warning',
      title: 'Export everything',
      message: 'The archive will not be encrypted.',
      detail:
        'Anyone who gets the file can read these notes without the password. To keep a copy that stays encrypted, use Back up now instead.',
      buttons: ['Export anyway', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    };
    const answer = window
      ? await dialog.showMessageBox(window, message)
      : await dialog.showMessageBox(message);
    if (answer.response !== 0) return { ok: true, value: { saved: false } };
  }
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

/** Asks for the folder a new workspace goes into (empty, or made in the dialog). */
export async function chooseNewWorkspaceFolder(
  window: BrowserWindow | null,
): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title: 'Choose an empty folder for the new workspace',
    buttonLabel: 'Use this folder',
    properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
  };
  const folder = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  return folder.canceled ? null : (folder.filePaths[0] ?? null);
}

/** What the renderer is told about a new workspace, with the token that switches to it. */
export function newWorkspaceAnswer(
  dir: string,
  made: { pages: number; blocks: number; assets: number; newWorkspaceId: boolean },
): ArchiveOpened {
  const { pages, blocks, assets, newWorkspaceId } = made;
  return {
    token: offerWorkspace(dir),
    folder: basename(dir),
    pages,
    blocks,
    assets,
    newWorkspaceId,
  };
}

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
  const dir = await chooseNewWorkspaceFolder(window);
  if (!dir) return { ok: true, value: null };
  const restored = await worker.requestInternal(
    'archive.restore',
    { path, dir, knownWorkspaceIds: knownWorkspaceIds() },
    ARCHIVE_TIMEOUT_MS,
  );
  if (!restored.ok) return restored;
  return { ok: true, value: newWorkspaceAnswer(dir, restored.value) };
}
