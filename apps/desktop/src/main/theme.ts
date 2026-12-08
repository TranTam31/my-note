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

/** Keeps a window's native background in step when the theme or the Windows setting changes. */
export function followThemeBackground(window: BrowserWindow): void {
  const update = () => {
    if (!window.isDestroyed()) window.setBackgroundColor(windowBackground());
  };
  nativeTheme.on('updated', update);
  window.once('closed', () => nativeTheme.off('updated', update));
}
