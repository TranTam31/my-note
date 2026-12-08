// The theme setting (ARCHITECTURE.md §9.3). The main process stores it and applies it with
// nativeTheme, which drives `prefers-color-scheme`; this store only tracks the choice for the
// switch in the sidebar.
import { useSyncExternalStore } from 'react';
import type { ThemeChoice } from '../../shared/bridge';
import { call, request } from './bridge';

let current: ThemeChoice = 'system';
const listeners = new Set<() => void>();

function set(theme: ThemeChoice): void {
  if (theme === current) return;
  current = theme;
  for (const listener of [...listeners]) listener();
}

/** Reads the saved choice; keeps `system` when the main process cannot answer. */
export async function loadTheme(): Promise<void> {
  const result = await request('theme.get', {});
  if (result.ok) set(result.value);
}

/** Switches at once, then saves; a failed save puts the previous choice back. */
export async function setTheme(theme: ThemeChoice): Promise<void> {
  const previous = current;
  set(theme);
  try {
    await call('theme.set', { theme });
  } catch {
    set(previous);
  }
}

export function useTheme(): ThemeChoice {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
