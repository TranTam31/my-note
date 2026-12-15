// The open workspace and a revision counter that moves whenever the store changes, so the
// sidebar, labels and backlinks refresh (ARCHITECTURE.md §8.5).
import { useSyncExternalStore } from 'react';

export interface WorkspaceContext {
  workspaceId: string;
  rootId: string;
  /** The Journal: a view naming it shows the Journal view instead of a page (§14.3). */
  journalId: string;
}

let current: WorkspaceContext | null = null;

export function setWorkspace(context: WorkspaceContext): void {
  current = context;
}

export function getWorkspace(): WorkspaceContext | null {
  return current;
}

/** Whether a view's ID names the Journal rather than a page. */
export function isJournal(id: string): boolean {
  return current !== null && current.journalId === id;
}

let revision = 0;
let scheduled = false;
const listeners = new Set<() => void>();

/** Something in the store changed: everything that shows store data reloads (batched). */
export function bumpRevision(): void {
  revision += 1;
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    for (const listener of [...listeners]) listener();
  });
}

export function subscribeRevision(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useRevision(): number {
  return useSyncExternalStore(subscribeRevision, () => revision);
}
