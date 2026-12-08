// Backup and restore in the main process (ARCHITECTURE.md §11.4): the folder dialogs. The worker
// copies and checks the files; the renderer sees folder names only, and names the restored
// workspace by a token.
import { basename } from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import type { ArchiveOpened, BackupResult, BridgeResult } from '../shared/bridge';
import { ARCHIVE_TIMEOUT_MS, chooseNewWorkspaceFolder, newWorkspaceAnswer } from './archive';
import type { WorkerHost } from './worker-host';
import { knownWorkspaceIds } from './workspaces';

function chooseFolder(
  window: BrowserWindow | null,
  options: Electron.OpenDialogOptions,
): Promise<string | null> {
  const shown = window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options);
  return shown.then((picked) => (picked.canceled ? null : (picked.filePaths[0] ?? null)));
}

/** Back up now: asks where, saves pending edits, and has the worker write the backup folder. */
export async function createBackup(
  worker: WorkerHost,
  window: BrowserWindow | null,
  flush: () => Promise<void>,
): Promise<BridgeResult<BackupResult>> {
  const parent = await chooseFolder(window, {
    title: 'Choose where to put the backup',
    buttonLabel: 'Back up here',
    defaultPath: app.getPath('documents'),
    properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
  });
  if (!parent) return { ok: true, value: { saved: false } };
  // Everything typed so far goes into the backup.
  await flush();
  const written = await worker.requestInternal(
    'backup.write',
    { parent, app: `MyNote ${app.getVersion()}` },
    ARCHIVE_TIMEOUT_MS,
  );
  if (!written.ok) return written;
  const { dir, ...summary } = written.value;
  return { ok: true, value: { saved: true, name: basename(dir), ...summary } };
}

/** Restore a backup: asks for the backup folder, then for an empty folder, and restores into it. */
export async function restoreBackup(
  worker: WorkerHost,
  window: BrowserWindow | null,
): Promise<BridgeResult<ArchiveOpened | null>> {
  const source = await chooseFolder(window, {
    title: 'Choose a MyNote backup folder',
    buttonLabel: 'Restore this backup',
    defaultPath: app.getPath('documents'),
    properties: ['openDirectory'],
  });
  if (!source) return { ok: true, value: null };
  const dir = await chooseNewWorkspaceFolder(window);
  if (!dir) return { ok: true, value: null };
  const restored = await worker.requestInternal(
    'backup.restoreFolder',
    { source, dir, knownWorkspaceIds: knownWorkspaceIds() },
    ARCHIVE_TIMEOUT_MS,
  );
  if (!restored.ok) return restored;
  return { ok: true, value: newWorkspaceAnswer(dir, restored.value) };
}
