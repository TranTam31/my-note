// Which Settings section is open, if any (design/ui-prototype.html). One dialog holds every
// setting; the sidebar, the workspace menu and Ctrl+, open it.
import { useSyncExternalStore } from 'react';

export type SettingsSection = 'appearance' | 'shortcuts' | 'spellcheck' | 'translation' | 'lock';

let open: SettingsSection | null = null;
let last: SettingsSection = 'appearance';
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export function openSettings(section: SettingsSection = last): void {
  open = section;
  last = section;
  emit();
}

export function closeSettings(): void {
  open = null;
  emit();
}

export function showSection(section: SettingsSection): void {
  if (open === null) return;
  open = section;
  last = section;
  emit();
}

export function useSettings(): SettingsSection | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
  );
}
