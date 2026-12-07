import { join } from 'node:path';
import { app, dialog, type BrowserWindow } from 'electron';
import { registerBridge } from './ipc';
import { applyUserDataOverride, migrationsFolder, readSettings, workspaceDir } from './paths';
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

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('window-all-closed', () => app.quit());

  // Close the workspace (flushing SQLite and releasing the lock) before the process ends.
  app.on('before-quit', (event) => {
    if (shutdownDone || !host) return;
    event.preventDefault();
    const closing = host;
    host = null;
    void closing.shutdown().finally(() => {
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
  registerBridge(host, policy);
  mainWindow = createMainWindow({
    preload: join(here, '../preload/index.cjs'),
    rendererDir,
    devServerUrl,
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}
