import { join } from 'node:path';
import { app, BrowserWindow, screen } from 'electron';
import { followThemeBackground, titleBarOverlay, windowBackground } from './theme';
import { placeWindow, trackWindowState, type WindowState } from './window-state';

/**
 * Test-friendly windows (PLAN.md P1.3): with MYNOTE_HIDDEN_WINDOW=1 in an unpackaged run, windows
 * open off-screen, transparent, outside the taskbar and without taking focus, and keep rendering.
 */
export function hiddenWindowsRequested(): boolean {
  return !app.isPackaged && process.env.MYNOTE_HIDDEN_WINDOW === '1';
}

export interface CreateWindowOptions {
  preload: string;
  rendererDir: string;
  devServerUrl?: string | undefined;
  /** Where the window was last time on this device (PLAN.md P13.1). */
  state?: WindowState | undefined;
  /** Keeps the state for next time. */
  saveState(state: WindowState): void;
}

const DEFAULT_SIZE = { width: 1280, height: 820 };
const MINIMUM_SIZE = { width: 640, height: 480 };

export function createMainWindow(options: CreateWindowOptions): BrowserWindow {
  const hidden = hiddenWindowsRequested();
  const bounds = placeWindow(
    options.state,
    {
      primary: screen.getPrimaryDisplay().workArea,
      all: screen.getAllDisplays().map((display) => display.workArea),
    },
    DEFAULT_SIZE,
    MINIMUM_SIZE,
  );
  const window = new BrowserWindow({
    ...(hidden ? { width: bounds.width, height: bounds.height } : bounds),
    minWidth: MINIMUM_SIZE.width,
    minHeight: MINIMUM_SIZE.height,
    show: false,
    title: 'MyNote',
    backgroundColor: hidden ? '#00000000' : windowBackground(),
    // The top row (sidebar head and tab strip) is the title bar; Windows draws its window buttons
    // over the row's right end (PLAN.md P13.1).
    ...(hidden
      ? // Never full screen: Electron would put the window on the screen when a web page asks.
        {
          x: -32000,
          y: -32000,
          transparent: true,
          frame: false,
          skipTaskbar: true,
          fullscreenable: false,
        }
      : { titleBarStyle: 'hidden', titleBarOverlay: titleBarOverlay() }),
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      // Spellcheck follows the setting through the session (PLAN.md P13.6, main/spellcheck.ts).
      spellcheck: true,
      backgroundThrottling: !hidden,
    },
  });

  if (!hidden) followThemeBackground(window, { overlay: true });
  // Hidden test windows sit off-screen: their size is kept, never their position or maximizing.
  trackWindowState(window, options.saveState, { withPosition: !hidden, asked: bounds });

  window.once('ready-to-show', () => {
    if (hidden) {
      window.showInactive();
      return;
    }
    if (options.state?.maximized) window.maximize();
    window.show();
  });

  if (options.devServerUrl && !app.isPackaged) {
    void window.loadURL(options.devServerUrl);
  } else {
    void window.loadFile(join(options.rendererDir, 'index.html'));
  }
  return window;
}
