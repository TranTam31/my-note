import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';
import { followThemeBackground, windowBackground } from './theme';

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
}

export function createMainWindow(options: CreateWindowOptions): BrowserWindow {
  const hidden = hiddenWindowsRequested();
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 640,
    minHeight: 480,
    show: false,
    title: 'MyNote',
    backgroundColor: hidden ? '#00000000' : windowBackground(),
    ...(hidden ? { x: -32000, y: -32000, transparent: true, frame: false, skipTaskbar: true } : {}),
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false,
      backgroundThrottling: !hidden,
    },
  });

  if (!hidden) followThemeBackground(window);

  window.once('ready-to-show', () => {
    if (hidden) window.showInactive();
    else window.show();
  });

  if (options.devServerUrl && !app.isPackaged) {
    void window.loadURL(options.devServerUrl);
  } else {
    void window.loadFile(join(options.rendererDir, 'index.html'));
  }
  return window;
}
