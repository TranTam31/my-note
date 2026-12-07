import { join } from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import { requestFlush } from './flush';
import { registerBridge } from './ipc';
import { applyUserDataOverride, migrationsFolder, readSettings, workspaceDir } from './paths';
import { RecoveryStore } from './recovery';
import { blockedRequests, installSecurity } from './security';
import { createUrlPolicy } from './url-policy';
import { createMainWindow } from './window';
import { WorkerHost } from './worker-host';

applyUserDataOverride();

const here = import.meta.dirname;
const rendererDir = join(here, '../renderer');
const devServerUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const policy = createUrlPolicy({ rendererDir, devServerUrl, packaged: app.isPackaged });

// Exposed for end-to-end tests, which read it through Playwright's main-process evaluate.
(globalThis as { __mynote?: unknown }).__mynote = { blockedRequests };

let mainWindow: BrowserWindow | null = null;
let host: WorkerHost | null = null;
let shutdownDone = false;
/** The window's pending edits were saved (or written to a recovery file); it may close. */
let windowFlushed = false;
let flushing: Promise<void> | null = null;

/** Flushes the main window once, however many close and quit events ask for it. */
function flushWindow(): Promise<void> {
  if (windowFlushed || !mainWindow) return Promise.resolve();
  flushing ??= requestFlush(mainWindow).finally(() => {
    windowFlushed = true;
  });
  return flushing;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('window-all-closed', () => app.quit());

  // Save pending edits, then close the workspace (flushing SQLite and releasing the lock), before
  // the process ends. Playwright's close and the last window closing both come through here.
  let quitting = false;
  app.on('before-quit', (event) => {
    if (shutdownDone) return;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    void flushWindow()
      .then(() => host?.shutdown())
      .finally(() => {
        host = null;
        shutdownDone = true;
        app.quit();
      });
  });

  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      console.error('[main] failed to start', error);
      dialog.showErrorBox('MyNote could not start', String(error));
      app.exit(1);
    });
}

function start(): void {
  installSecurity(policy);
  const settings = readSettings();
  host = new WorkerHost(join(here, 'worker.js'), {
    workspaceDir: workspaceDir(settings),
    migrationsFolder: migrationsFolder(),
  });
  registerBridge({
    host,
    policy,
    recovery: new RecoveryStore(join(app.getPath('userData'), 'recovery')),
    failSaves: !app.isPackaged && process.env.MYNOTE_E2E_FAIL_SAVES === '1',
  });
  const window = createMainWindow({
    preload: join(here, '../preload/index.cjs'),
    rendererDir,
    devServerUrl,
  });
  mainWindow = window;
  // The close waits until the renderer has saved what is pending (§8.3).
  window.on('close', (event) => {
    if (windowFlushed) return;
    event.preventDefault();
    void flushWindow().then(() => {
      if (!window.isDestroyed()) window.close();
    });
  });
  window.on('closed', () => {
    mainWindow = null;
  });
}
