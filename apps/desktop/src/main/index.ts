import { join } from 'node:path';
import { app, clipboard, dialog, Menu, session, type BrowserWindow } from 'electron';
import {
  DEEP_LINK_CHANNEL,
  TEXT_MENU_CHANNEL,
  WEB_TAB_CHANNEL,
  type BridgeResult,
  type PingResult,
} from '../shared/bridge';
import { DeepLinkRouter } from './deep-links';
import { requestFlush } from './flush';
import { ClipboardSampleStore } from './clipboard-samples';
import { LockController } from './lock';
import { BrowserProfiles, readRegistryAppPath, type OpenedInBrowser } from './browser-profiles';
import { installAssetProtocol, openedLinks, openedPlayers, registerAssetScheme } from './media';
import { isPublicAddress } from './previews';
import { registerBridge } from './ipc';
import {
  applyUserDataOverride,
  migrationsFolder,
  readSettings,
  updateSettings,
  workspaceDir,
} from './paths';
import { RecoveryStore } from './recovery';
import { blockedRequests, installSecurity } from './security';
import { Shortcuts } from './shortcuts';
import { Spellcheck, textMenuEvent } from './spellcheck';
import { applyTheme } from './theme';
import { googleWebProvider, Translator } from './translate';
import { WebTranslationCard } from './translation-card';
import { translationLanguageName } from '../shared/translation';
import { UiStateStore } from './ui-state';
import { createUrlPolicy } from './url-policy';
import { WebTabs, type WebTabRecords } from './web-tabs';
import { NativeMenus, type NativeMenuRecords } from './native-menu';
import { createMainWindow, hiddenWindowsRequested } from './window';
import { WorkerHost } from './worker-host';
import { defaultWorkspaceDir, rememberWorkspace } from './workspaces';

applyUserDataOverride();
registerAssetScheme();

const here = import.meta.dirname;
const rendererDir = join(here, '../renderer');
const devServerUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const policy = createUrlPolicy({ rendererDir, devServerUrl, packaged: app.isPackaged });

// Exposed for end-to-end tests, which read it through Playwright's main-process evaluate.
/** Links test builds were asked to open in a browser profile, instead of opening them. */
const openedInBrowsers: OpenedInBrowser[] = [];
/** What web tabs refused (permissions, downloads, addresses), for tests. */
const webTabRecords: WebTabRecords = {
  refusedPermissions: [],
  cancelledDownloads: [],
  refusedNavigations: [],
};
/** Native menus test builds were asked to show, and the answers they give in turn. */
const nativeMenuRecords: NativeMenuRecords = { shown: [], answers: [] };
(globalThis as { __mynote?: unknown }).__mynote = {
  blockedRequests,
  openedPlayers,
  openedLinks,
  openedInBrowsers,
  webTabs: webTabRecords,
  nativeMenus: nativeMenuRecords,
};

/**
 * Browser profiles for Open link as (PLAN.md P12.1). Test builds (hidden windows) never read the
 * computer's own browsers: they read `MYNOTE_E2E_BROWSERS` (a stand-in for `%LOCALAPPDATA%`), or
 * nothing, and record what would open.
 */
function browserProfiles(): BrowserProfiles {
  if (hiddenWindowsRequested()) {
    return new BrowserProfiles({
      env: { localAppData: process.env.MYNOTE_E2E_BROWSERS || undefined, programFiles: [] },
      record: openedInBrowsers,
    });
  }
  return new BrowserProfiles({
    env: {
      localAppData: process.env.LOCALAPPDATA,
      programFiles: [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(
        (dir): dir is string => Boolean(dir),
      ),
    },
    ...(process.platform === 'win32' ? { registryPath: readRegistryAppPath } : {}),
  });
}

/**
 * Development and test builds only: link previews go to this local stand-in for the web (an
 * `http://127.0.0.1:<port>` origin), which receives the original URL in its path.
 */
const fakeWeb = app.isPackaged ? undefined : process.env.MYNOTE_E2E_FAKE_WEB;

let mainWindow: BrowserWindow | null = null;
let host: WorkerHost | null = null;
let shutdownDone = false;
/** The window's pending edits were saved (or written to a recovery file); it may close. */
let windowFlushed = false;
let flushing: Promise<void> | null = null;
let workspaceId: Promise<string | null> | null = null;
let lock: LockController | null = null;

/**
 * Web tabs (PLAN.md P12.2). Test builds (hidden windows) never reach the web: their requests go to
 * the local stand-in (`MYNOTE_E2E_FAKE_WEB`), or nowhere.
 */
/** Native menus, drawn above web tabs; test builds record them instead. */
const nativeMenus = new NativeMenus({
  window: () => mainWindow,
  test: hiddenWindowsRequested() ? nativeMenuRecords : null,
});

/** Keyboard shortcuts changed on this device (§9.5), read from `settings.json` when first needed. */
const shortcuts = new Shortcuts({
  stored: () => readSettings().shortcuts,
  save: (value) => updateSettings({ shortcuts: value }),
});

const webTabs = new WebTabs({
  window: () => mainWindow,
  shortcuts: () => shortcuts.bindings(),
  send: (event) => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send(WEB_TAB_CHANNEL, event);
  },
  onInput: () => lock?.noteInput(),
  ...(hiddenWindowsRequested()
    ? { testWeb: { origin: fakeWeb ?? null }, windowFullScreen: false }
    : {}),
  records: webTabRecords,
  menus: nativeMenus,
});
(globalThis as { __mynoteWebTabs?: WebTabs }).__mynoteWebTabs = webTabs;

/**
 * The open workspace's ID, asked of the worker once (deep links name a workspace, §9.1). The
 * workspace is remembered for the workspace menu once it answers.
 */
function openWorkspaceId(): Promise<string | null> {
  if (!host) return Promise.resolve(null);
  const dir = host.workspaceDir;
  workspaceId ??= host.request('ping', {}).then((result) => {
    if (!result.ok) {
      // Locked, or failed to open: asked again later (after unlocking).
      workspaceId = null;
      return null;
    }
    const id = (result.value as PingResult).workspaceId;
    try {
      rememberWorkspace(dir, id);
    } catch (error) {
      console.error('[main] could not record the workspace in settings.json', error);
    }
    return id;
  });
  return workspaceId;
}

const deepLinks = new DeepLinkRouter({
  workspaceId: openWorkspaceId,
  deliver: (event) => {
    if (mainWindow && !mainWindow.isDestroyed())
      mainWindow.webContents.send(DEEP_LINK_CHANNEL, event);
  },
});

/**
 * Switches to the workspace in `dir` (ARCHITECTURE.md §11.3): saves the window's edits, closes
 * the open workspace, opens the new one and remembers it in settings.json, then reloads the
 * window. If the new workspace does not open, the previous one is opened again.
 */
async function switchWorkspace(dir: string): Promise<BridgeResult<null>> {
  if (!host) return { ok: false, error: { code: 'internal', message: 'No workspace is open.' } };
  if (mainWindow) await requestFlush(mainWindow);
  const previous = host.workspaceDir;
  await host.restart({ workspaceDir: dir, migrationsFolder: migrationsFolder() });
  workspaceId = null;
  lock?.reset();
  // A locked workspace answers that it is locked: it opens on the password screen.
  const status = await host.requestInternal('lock.status', {});
  const ping =
    status.ok && status.value.encrypted
      ? ({ ok: true, value: null } as const)
      : await host.request('ping', {});
  if (!ping.ok) {
    await host.restart({ workspaceDir: previous, migrationsFolder: migrationsFolder() });
    workspaceId = null;
    return {
      ok: false,
      error: {
        code: ping.error.code,
        message: `The new workspace could not be opened: ${ping.error.message}`,
      },
    };
  }
  // Remembered for the workspace menu, with its ID.
  void openWorkspaceId();
  // The default workspace is the absence of a setting, so it follows the profile folder.
  updateSettings({ workspaceDir: dir === defaultWorkspaceDir() ? undefined : dir });
  // After this answer reaches the renderer: the reload starts it fresh on the new workspace.
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
  }, 0);
  return { ok: true, value: null };
}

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
  // A second launch (for example a mynote:// link opened from another app) hands over its
  // arguments and quits; this instance opens the link.
  app.on('second-instance', (_event, argv) => {
    deepLinks.handleArgv(argv);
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
  installAssetProtocol(() => host);
  // No application menu: its accelerators (Ctrl+W closes the window, Ctrl+R reloads) would take
  // the keys the tab strip uses (§9.2).
  Menu.setApplicationMenu(null);
  deepLinks.handleArgv(process.argv);
  const settings = readSettings();
  host = new WorkerHost(join(here, 'worker.js'), {
    workspaceDir: workspaceDir(settings),
    migrationsFolder: migrationsFolder(),
  });
  void openWorkspaceId();
  const uiState = new UiStateStore(join(app.getPath('userData'), 'ui-state.json'));
  // Before the window exists, so it opens in the right colours.
  applyTheme(uiState.loadTheme());
  const recovery = new RecoveryStore(join(app.getPath('userData'), 'recovery'));
  const testIdle = app.isPackaged ? undefined : Number(process.env.MYNOTE_E2E_IDLE_LOCK_MS);
  lock = new LockController({
    host: () => host,
    window: () => mainWindow,
    recovery,
    flush: () => (mainWindow ? requestFlush(mainWindow) : Promise.resolve()),
    onOpened: () => {
      workspaceId = null;
      void openWorkspaceId();
    },
    testIdleMs: testIdle && testIdle > 0 ? testIdle : undefined,
  });
  lock.watch();
  // Before the window: its first page must not start a dictionary download (PLAN.md P13.6).
  const spellcheck = new Spellcheck({
    session: session.defaultSession,
    userData: app.getPath('userData'),
    stored: () => readSettings().spellcheck,
    save: (value) => updateSettings({ spellcheck: value }),
    preferred: app.getPreferredSystemLanguages(),
  });
  spellcheck.start();
  // Translation (§14.6): test builds send it to the local stand-in for the web, and hidden test
  // windows without one never reach the web.
  const translator = new Translator({
    provider: googleWebProvider(
      fakeWeb
        ? { rewrite: (url) => new URL(`/${encodeURIComponent(url.href)}`, fakeWeb) }
        : hiddenWindowsRequested()
          ? { rewrite: () => null }
          : {},
    ),
    stored: () => readSettings().translation,
    save: (value) => updateSettings({ translation: value }),
  });
  // The card over web pages (§14.6, P15.3).
  webTabs.setTranslation(
    new WebTranslationCard({
      window: () => mainWindow,
      translator,
      preload: join(here, '../preload/card.cjs'),
      writeClipboard: (text) => clipboard.writeText(text),
      translationOff: () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        mainWindow.webContents.focus();
        mainWindow.webContents.send(WEB_TAB_CHANNEL, { kind: 'translationOff' });
      },
      languageName: translationLanguageName,
    }),
  );
  registerBridge({
    host,
    policy,
    recovery,
    lock,
    uiState,
    deepLinks,
    workspaceId: openWorkspaceId,
    clipboardSamples: app.isPackaged
      ? null
      : new ClipboardSampleStore(join(app.getPath('userData'), 'clipboard-samples')),
    failSaves: !app.isPackaged && process.env.MYNOTE_E2E_FAIL_SAVES === '1',
    window: () => mainWindow,
    flush: () => (mainWindow ? requestFlush(mainWindow) : Promise.resolve()),
    switchWorkspace,
    previews: fakeWeb
      ? {
          rewrite: (url) => new URL(`/${encodeURIComponent(url.href)}`, fakeWeb),
          resolve: () => Promise.resolve([{ address: '127.0.0.1', family: 4 }]),
          allowAddress: (address) => isPublicAddress(address) || address === '127.0.0.1',
        }
      : {},
    offlinePlayer: hiddenWindowsRequested(),
    browsers: browserProfiles(),
    webTabs,
    menus: nativeMenus,
    spellcheck,
    translator,
    shortcuts,
  });
  const window = createMainWindow({
    preload: join(here, '../preload/index.cjs'),
    rendererDir,
    devServerUrl,
    state: settings.window,
    saveState: (state) => updateSettings({ window: state }),
  });
  mainWindow = window;
  window.webContents.on('before-input-event', () => lock?.noteInput());
  // A right-click the page left alone opens MyNote's own text menu, with Chromium's spelling
  // suggestions (PLAN.md P13.6). Menus the page draws itself cancel the event, so none arrives.
  window.webContents.on('context-menu', (_event, params) => {
    const menu = textMenuEvent(params);
    if (menu && !window.isDestroyed()) window.webContents.send(TEXT_MENU_CHANNEL, menu);
  });
  if (!app.isPackaged) {
    // Developer tools stay reachable in development without the default menu.
    window.webContents.on('before-input-event', (_event, input) => {
      if (
        input.type === 'keyDown' &&
        (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))
      ) {
        window.webContents.toggleDevTools();
      }
    });
  }
  // A reload drops the renderer's handler: queue links until it registers again.
  window.webContents.on('did-start-loading', () => deepLinks.markNotReady());
  // A reload (locking, switching workspaces) starts the renderer without tabs: web tabs close.
  window.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) webTabs.closeAll();
  });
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
