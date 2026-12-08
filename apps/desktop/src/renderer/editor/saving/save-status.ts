// One save status for the status bar, combined from every live editor's save queue.
import { useSyncExternalStore } from 'react';
import type { SaveStatus } from './save-queue';

interface Entry {
  status: SaveStatus;
  retry: (() => void) | null;
  /** When this editor last finished saving (ms since the epoch). */
  savedAt?: number;
}

interface Snapshot {
  status: SaveStatus;
  retry: (() => void) | null;
}

const entries = new Map<string, Entry>();
let snapshot: Snapshot = { status: { state: 'idle' }, retry: null };
const listeners = new Set<() => void>();

function combine(list: Entry[]): SaveStatus {
  const error = list.find((e) => e.status.state === 'error');
  if (error) return error.status;
  if (list.some((e) => e.status.state === 'saving')) return { state: 'saving' };
  if (list.some((e) => e.status.state === 'saved')) return { state: 'saved' };
  // An editor that closed after saving leaves "Saved" showing.
  return snapshot.status.state === 'saved' ? snapshot.status : { state: 'idle' };
}

function recompute(): void {
  const list = [...entries.values()];
  const retries = list.map((e) => e.retry).filter((r): r is () => void => r !== null);
  snapshot = {
    status: combine(list),
    retry: retries.length > 0 ? () => retries.forEach((r) => r()) : null,
  };
  for (const listener of [...listeners]) listener();
}

export function reportStatus(key: string, status: SaveStatus): void {
  const previous = entries.get(key);
  const savedAt =
    status.state === 'saved' && previous?.status.state !== 'saved' ? Date.now() : previous?.savedAt;
  entries.set(key, {
    retry: previous?.retry ?? null,
    status,
    ...(savedAt === undefined ? {} : { savedAt }),
  });
  recompute();
}

export function reportRetry(key: string, retry: (() => void) | null): void {
  const previous = entries.get(key);
  entries.set(key, { ...previous, status: previous?.status ?? { state: 'idle' }, retry });
  recompute();
}

export function removeStatus(key: string): void {
  if (entries.delete(key)) recompute();
}

export function useSaveStatus(): Snapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

/** When one editor (key `<role>:<pageId>`) last finished saving, for "Edited just now". */
export function useSavedAt(key: string): number | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => entries.get(key)?.savedAt ?? null,
  );
}

const IDLE: Snapshot = { status: { state: 'idle' }, retry: null };

/** One editor's own status and retry (key `<role>:<pageId>`), for the side peek's bar. */
export function useEditorStatus(key: string): Snapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => entries.get(key) ?? IDLE,
  );
}
