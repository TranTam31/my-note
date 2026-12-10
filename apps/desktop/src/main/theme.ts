// The theme setting (ARCHITECTURE.md §9.3). `nativeTheme.themeSource` decides what
// `prefers-color-scheme` answers in every window, so the renderer's CSS, BlockNote and Mantine
// follow it without a second mechanism, and native window backgrounds follow too.
import { nativeTheme, type BrowserWindow } from 'electron';
import type { ThemeChoice } from '../shared/bridge';

/** The page background of each theme (`--bg` in styles/tokens.css), shown before the page paints. */
const BACKGROUND = { light: '#ffffff', dark: '#191919' } as const;

export function applyTheme(theme: ThemeChoice): void {
  nativeTheme.themeSource = theme;
}

export function windowBackground(): string {
  return nativeTheme.shouldUseDarkColors ? BACKGROUND.dark : BACKGROUND.light;
}

/** Height of the top row (the sidebar's head and the tab strip), which is the title bar. */
export const TITLE_BAR_HEIGHT = 40;

/** The chrome colour (`--bg-sidebar`) and its text (`--text-2`), behind Windows' window buttons. */
const TITLE_BAR = {
  light: { color: '#f7f7f5', symbolColor: '#6b6a66' },
  dark: { color: '#202020', symbolColor: '#a3a29e' },
} as const;

/** Windows' minimize, maximize and close buttons drawn over the top row (PLAN.md P13.1). */
export function titleBarOverlay(): { color: string; symbolColor: string; height: number } {
  const colors = nativeTheme.shouldUseDarkColors ? TITLE_BAR.dark : TITLE_BAR.light;
  return { ...colors, height: TITLE_BAR_HEIGHT };
}

/**
 * Keeps a window's native background, and its window buttons when it has them, in step when the
 * theme or the Windows setting changes.
 */
export function followThemeBackground(window: BrowserWindow, options: { overlay: boolean }): void {
  const update = () => {
    if (window.isDestroyed()) return;
    window.setBackgroundColor(windowBackground());
    if (options.overlay) window.setTitleBarOverlay(titleBarOverlay());
  };
  nativeTheme.on('updated', update);
  window.once('closed', () => nativeTheme.off('updated', update));
}
