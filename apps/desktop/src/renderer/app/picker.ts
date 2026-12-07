// A page picker as a promise: Move to…, Link to page and New tab ask for a page this way.
import { useSyncExternalStore } from 'react';
import type { PageListEntry } from '../../shared/bridge';

export type PickChoice = PageListEntry | 'top' | null;

export interface PickRequest {
  title: string;
  /** Pages that cannot be chosen (a page itself when moving it). */
  exclude?: ReadonlySet<string>;
  /** Offer the top level of the workspace (Move to…). */
  allowTopLevel?: boolean;
  resolve(choice: PickChoice): void;
}

let current: PickRequest | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export function pickPage(options: Omit<PickRequest, 'resolve'>): Promise<PickChoice> {
  current?.resolve(null);
  return new Promise((resolve) => {
    current = {
      ...options,
      resolve: (choice) => {
        current = null;
        emit();
        resolve(choice);
      },
    };
    emit();
  });
}

export function usePickRequest(): PickRequest | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}
