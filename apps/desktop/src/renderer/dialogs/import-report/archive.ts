// The native archive and backups (ARCHITECTURE.md §11.3, §11.4): export everything, back up now,
// and open an archive or restore a backup as a new workspace, then offer to switch to it. The
// main process shows the dialogs; this side only says what is happening and what came of it.
import { useSyncExternalStore } from 'react';
import type { ArchiveOpened, BackupNeedsPassword } from '../../../shared/bridge';
import { BridgeFailure, call, errorMessage } from '../../services/bridge';
import { dismiss, notify } from '../../services/notices';

let busy = false;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

async function withProgress<T>(message: string, run: () => Promise<T>): Promise<T | null> {
  if (busy) return null;
  busy = true;
  let progress: number | null = null;
  try {
    const pending = run();
    progress = notify({ message }, 30 * 60 * 1000);
    return await pending;
  } finally {
    if (progress !== null) dismiss(progress);
    busy = false;
  }
}

/** Export everything as a MyNote archive. */
export async function exportArchive(): Promise<void> {
  try {
    const result = await withProgress('Exporting the workspace…', () => call('archive.export', {}));
    if (!result?.saved) return;
    notify(
      {
        message: `Exported ${plural(result.pages, 'page')} and ${plural(result.assets, 'file')} to ${result.name}.`,
      },
      10_000,
    );
  } catch (error) {
    notify({ message: `Export failed: ${errorMessage(error)}`, tone: 'error' }, 12_000);
  }
}

/** Switches to the workspace a token names; the window reloads when it works. */
export function switchWorkspace(token: string): void {
  call('workspace.switch', { token }).catch((error: unknown) =>
    notify({ message: `Could not switch: ${errorMessage(error)}`, tone: 'error' }, 12_000),
  );
}

/** Says where the new workspace is and offers to switch to it. */
function offerSwitch(what: string, opened: ArchiveOpened): void {
  const separate = opened.newWorkspaceId
    ? ' It is kept apart from the copy already on this computer.'
    : '';
  notify(
    {
      message: `The ${what} is now a new workspace in “${opened.folder}”, with ${plural(opened.pages, 'page')}.${separate}`,
      action: { label: 'Switch to it', run: () => switchWorkspace(opened.token) },
    },
    60_000,
  );
}

/** Open a MyNote archive as a new workspace, then offer to switch to it. */
export async function openArchive(): Promise<void> {
  try {
    const opened = await withProgress('Checking and opening the archive…', () =>
      call('archive.open', {}),
    );
    if (opened) offerSwitch('archive', opened);
  } catch (error) {
    notify(
      { message: `The archive could not be opened: ${errorMessage(error)}`, tone: 'error' },
      15_000,
    );
  }
}

/** Back up now: a backup folder of the whole workspace. */
export async function backUpNow(): Promise<void> {
  try {
    const result = await withProgress('Backing up the workspace…', () => call('backup.create', {}));
    if (!result?.saved) return;
    const missing =
      result.missingAssets > 0
        ? ` ${plural(result.missingAssets, 'stored file')} could not be found or were damaged, so ${result.missingAssets === 1 ? 'it is' : 'they are'} not in it.`
        : '';
    notify(
      {
        message: `Backed up ${plural(result.pages, 'page')} and ${plural(result.assets - result.missingAssets, 'file')} to “${result.name}”.${missing}`,
        ...(missing ? { tone: 'error' as const } : {}),
      },
      missing ? 20_000 : 10_000,
    );
  } catch (error) {
    notify({ message: `Backup failed: ${errorMessage(error)}`, tone: 'error' }, 12_000);
  }
}

/** Restore a backup into a new folder as a new workspace, then offer to switch to it. */
export async function restoreBackup(): Promise<void> {
  try {
    const opened = await withProgress('Checking and restoring the backup…', () =>
      call('backup.restore', {}),
    );
    if (!opened) return;
    if ('needsPassword' in opened) {
      askPassword(opened);
      return;
    }
    offerSwitch('backup', opened);
  } catch (error) {
    notify(
      { message: `The backup could not be restored: ${errorMessage(error)}`, tone: 'error' },
      15_000,
    );
  }
}

// An encrypted backup waiting for its password (the dialog in BackupPassword.tsx).
let waiting: BackupNeedsPassword | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

function askPassword(backup: BackupNeedsPassword): void {
  waiting = backup;
  emit();
}

export function cancelBackupPassword(): void {
  waiting = null;
  emit();
}

export function useBackupWaiting(): BackupNeedsPassword | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => waiting,
  );
}

/**
 * Restores the waiting encrypted backup with a password. Answers the message to show when the
 * password is wrong; otherwise the dialog closes and the result is announced.
 */
export async function restoreWithPassword(password: string): Promise<string | null> {
  const backup = waiting;
  if (!backup) return null;
  try {
    const opened = await call('backup.restoreEncrypted', { token: backup.token, password });
    waiting = null;
    emit();
    if (opened) offerSwitch('backup', opened);
    return null;
  } catch (error) {
    const message = errorMessage(error);
    if (error instanceof BridgeFailure && error.error.code === 'wrong-password') return message;
    waiting = null;
    emit();
    notify({ message: `The backup could not be restored: ${message}`, tone: 'error' }, 15_000);
    return null;
  }
}
