// Whether the search dialog is open, and how a chosen result opens (ARCHITECTURE.md §6.9, §9.2).
// Ctrl+P / Ctrl+K and the sidebar open it in the current view; Ctrl+T opens the result in a new tab,
// and lists the web start page first (PLAN.md P12.2).
import { useSyncExternalStore } from 'react';

export interface SearchRequest {
  /** Results open in a new tab in front (Ctrl+T) instead of the current view. */
  newTab: boolean;
  /** Changes on every open, so a second Ctrl+P starts a fresh dialog. */
  serial: number;
}

let current: SearchRequest | null = null;
let serial = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export function openSearch(options: { newTab?: boolean } = {}): void {
  const newTab = options.newTab === true;
  // Ctrl+T while the new-tab dialog is open keeps it as it is.
  if (newTab && current?.newTab) return;
  serial += 1;
  current = { newTab, serial };
  emit();
}

export function closeSearch(): void {
  if (!current) return;
  current = null;
  emit();
}

export function useSearchRequest(): SearchRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
