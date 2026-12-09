// The password lock in the main process (ARCHITECTURE.md §4.3): the delay after wrong passwords,
// locking (Lock now, after inactivity, on sleep and when the session locks), and the Settings
// operations that turn the lock on and off. The worker holds the keys and does the encryption;
// this side never sees the data key. Locking saves what is pending, has the worker close the
// workspace and drop its keys, forgets the recovery-file key, empties the web cache and reloads
// the window, so no note text stays in the renderer.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, dialog, powerMonitor, session, type BrowserWindow } from 'electron';
import {
  DEFAULT_LOCK_IDLE_MINUTES,
  LOCK_PROGRESS_CHANNEL,
  type BridgeResult,
  type LockSecret,
  type LockStatus,
} from '../shared/bridge';
import { ARCHIVE_TIMEOUT_MS } from './archive';
import { readSettings, updateSettings } from './paths';
import type { RecoveryStore } from './recovery';
import { unlockDelayMs } from './unlock-delay';
import type { WorkerHost } from './worker-host';
import { workspaceName } from './workspaces';

/** How often inactivity is checked. */
const IDLE_POLL_MS = 15_000;
/** Unlocking runs scrypt: well under a second, but the worker may be busy. */
const UNLOCK_TIMEOUT_MS = 60_000;

export interface LockDeps {
  host(): WorkerHost | null;
  window(): BrowserWindow | null;
  recovery: RecoveryStore;
  /** Saves the window's pending edits. */
  flush(): Promise<void>;
  /** The workspace was unlocked or its lock turned on (the main process learns its ID). */
  onOpened(): void;
  /**
   * Development and test builds: lock after this many milliseconds without input in the window,
   * instead of minutes without input on the computer.
   */
  testIdleMs?: number | undefined;
}

const fail = (code: string, message: string): BridgeResult<never> => ({
  ok: false,
  error: { code, message },
});

export class LockController {
  private failures = 0;
  private waitUntil = 0;
  /** Turning the lock on or off is running: nothing locks meanwhile. */
  private busy = false;
  private locking: Promise<void> | null = null;
  private lastInput = Date.now();

  constructor(private readonly deps: LockDeps) {}

  private worker(): WorkerHost {
    const host = this.deps.host();
    if (!host) throw new Error('No data worker.');
    return host;
  }

  /** Called when another workspace opens: its own wrong tries start from zero. */
  reset(): void {
    this.failures = 0;
    this.waitUntil = 0;
  }

  async status(): Promise<BridgeResult<LockStatus>> {
    const worker = this.worker();
    const state = await worker.requestInternal('lock.status', {});
    if (!state.ok) return state;
    const settings = readSettings();
    return {
      ok: true,
      value: {
        enabled: state.value.encrypted,
        locked: state.value.encrypted && !state.value.unlocked,
        waitMs: Math.max(0, this.waitUntil - Date.now()),
        failedAttempts: this.failures,
        idleMinutes:
          settings.lockIdleMinutes === undefined
            ? DEFAULT_LOCK_IDLE_MINUTES
            : settings.lockIdleMinutes,
        lockOnSleep: settings.lockOnSleep ?? true,
        workspaceName: workspaceName(worker.workspaceDir),
      },
    };
  }

  /** Unlocks with the password or the recovery key; wrong ones make the next try wait longer. */
  async unlock(secret: LockSecret): Promise<BridgeResult<null>> {
    const wait = this.waitUntil - Date.now();
    if (wait > 0) {
      return fail('wait', `Too many wrong tries. Try again in ${Math.ceil(wait / 1000)} s.`);
    }
    const result = await this.worker().requestInternal(
      'lock.unlock',
      { secret },
      UNLOCK_TIMEOUT_MS,
    );
    if (!result.ok) {
      if (result.error.code === 'wrong-password') {
        this.failures++;
        this.waitUntil = Date.now() + unlockDelayMs(this.failures);
      }
      return result;
    }
    this.reset();
    this.lastInput = Date.now();
    this.deps.recovery.setKey(result.value.recoveryFilesKey);
    this.deps.onOpened();
    return { ok: true, value: null };
  }

  /**
   * Locks an unlocked encrypted workspace: saves pending edits, closes the workspace and drops
   * its keys, empties the web cache and reloads the window onto the password screen.
   */
  lockNow(): Promise<void> {
    this.locking ??= this.lockOnce().finally(() => {
      this.locking = null;
    });
    return this.locking;
  }

  private async lockOnce(): Promise<void> {
    const host = this.deps.host();
    if (!host || this.busy) return;
    const state = await host.requestInternal('lock.status', {});
    if (!state.ok || !state.value.encrypted || !state.value.unlocked) return;
    await this.deps.flush();
    const locked = await host.requestInternal('lock.lock', {});
    if (!locked.ok) console.error('[main] locking failed', locked.error);
    this.deps.recovery.setKey(null);
    // Images served from the workspace may sit in the memory and disk caches.
    await session.defaultSession.clearCache();
    const window = this.deps.window();
    if (window && !window.isDestroyed()) window.webContents.reload();
  }

  newRecoveryKey(): Promise<BridgeResult<{ recoveryKey: string }>> {
    return this.worker()
      .requestInternal('lock.newRecoveryKey', {})
      .then((r) => (r.ok ? { ok: true, value: { recoveryKey: r.value } } : r));
  }

  /** Turns the lock on: what is pending is saved first; progress goes to the window. */
  async enable(input: {
    password: string;
    recoveryKey: string;
  }): Promise<BridgeResult<{ skippedFiles: number }>> {
    return this.whileBusy(async () => {
      await this.deps.flush();
      const result = await this.worker().requestInternal('lock.enable', input, ARCHIVE_TIMEOUT_MS);
      if (!result.ok) return result;
      // Recovery files written before stay readable only if they are sealed now.
      this.deps.recovery.setKey(result.value.recoveryFilesKey, { rewrite: true });
      this.deps.onOpened();
      return { ok: true, value: { skippedFiles: result.value.skippedFiles } };
    });
  }

  async disable(input: { password: string }): Promise<BridgeResult<{ skippedFiles: number }>> {
    return this.whileBusy(async () => {
      await this.deps.flush();
      const result = await this.worker().requestInternal('lock.disable', input, ARCHIVE_TIMEOUT_MS);
      if (!result.ok) return result;
      this.deps.recovery.setKey(null, { rewrite: true });
      return result;
    });
  }

  async changePassword(input: { current: LockSecret; next: string }): Promise<BridgeResult<null>> {
    return this.worker().requestInternal('lock.change', input, UNLOCK_TIMEOUT_MS);
  }

  async checkPassword(password: string): Promise<BridgeResult<{ ok: boolean }>> {
    const result = await this.worker().requestInternal(
      'lock.check',
      { password },
      UNLOCK_TIMEOUT_MS,
    );
    return result.ok ? { ok: true, value: { ok: result.value } } : result;
  }

  async setRecoveryKey(input: {
    password: string;
    recoveryKey: string;
  }): Promise<BridgeResult<null>> {
    return this.worker().requestInternal('lock.setRecoveryKey', input, UNLOCK_TIMEOUT_MS);
  }

  /** Writes the recovery key to a text file where the person chooses. */
  async saveRecoveryKey(recoveryKey: string): Promise<BridgeResult<{ saved: boolean }>> {
    const window = this.deps.window();
    const options: Electron.SaveDialogOptions = {
      title: 'Save the recovery key',
      defaultPath: join(app.getPath('documents'), 'MyNote recovery key.txt'),
      filters: [{ name: 'Text', extensions: ['txt'] }],
    };
    const chosen = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options);
    if (chosen.canceled || !chosen.filePath) return { ok: true, value: { saved: false } };
    const name = workspaceName(this.worker().workspaceDir);
    const text = [
      'MyNote recovery key',
      '',
      `Workspace: ${name}`,
      `Key: ${recoveryKey}`,
      '',
      'This key opens the workspace if the password is forgotten.',
      'Keep it somewhere safe, away from this computer.',
      '',
    ].join('\r\n');
    try {
      await writeFile(chosen.filePath, text, 'utf8');
    } catch {
      return fail('internal', 'The key could not be saved there.');
    }
    return { ok: true, value: { saved: true } };
  }

  updateSettings(change: { idleMinutes?: number | null; lockOnSleep?: boolean }): void {
    updateSettings({
      ...(change.idleMinutes !== undefined ? { lockIdleMinutes: change.idleMinutes } : {}),
      ...(change.lockOnSleep !== undefined ? { lockOnSleep: change.lockOnSleep } : {}),
    });
  }

  /** Locks after inactivity, when the computer sleeps and when the Windows session locks. */
  watch(): void {
    const onSleep = () => {
      if (readSettings().lockOnSleep ?? true) void this.lockNow();
    };
    powerMonitor.on('suspend', onSleep);
    powerMonitor.on('lock-screen', onSleep);
    const testIdle = this.deps.testIdleMs;
    const timer = setInterval(
      () => {
        const idleMs =
          testIdle !== undefined
            ? Date.now() - this.lastInput
            : powerMonitor.getSystemIdleTime() * 1000;
        const limit =
          testIdle ??
          (() => {
            const minutes = readSettings().lockIdleMinutes;
            const chosen = minutes === undefined ? DEFAULT_LOCK_IDLE_MINUTES : minutes;
            return chosen === null ? null : chosen * 60_000;
          })();
        if (limit !== null && idleMs >= limit) void this.lockNow();
      },
      testIdle !== undefined ? Math.max(100, testIdle / 4) : IDLE_POLL_MS,
    );
    timer.unref();
  }

  /** Input in the window (tests measure inactivity from it). */
  noteInput(): void {
    this.lastInput = Date.now();
  }

  private async whileBusy<T>(run: () => Promise<BridgeResult<T>>): Promise<BridgeResult<T>> {
    if (this.busy) return fail('busy', 'The password lock is already being changed.');
    this.busy = true;
    const host = this.worker();
    host.onProgress = (progress) => {
      const window = this.deps.window();
      if (window && !window.isDestroyed()) {
        window.webContents.send(LOCK_PROGRESS_CHANNEL, progress);
      }
    };
    try {
      return await run();
    } finally {
      host.onProgress = null;
      this.busy = false;
      this.lastInput = Date.now();
    }
  }
}
