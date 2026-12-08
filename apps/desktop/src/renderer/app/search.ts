// Whether the search dialog is open, and how a chosen result opens (ARCHITECTURE.md §6.9, §9.2).
// Ctrl+P / Ctrl+K and the sidebar open it in the current view; Ctrl+T opens the result in a new tab.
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
  serial += 1;
  current = { newTab: options.newTab === true, serial };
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
