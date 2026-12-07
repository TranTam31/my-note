// Short notices at the bottom of the window, with an optional action (Undo, Restore).
import { useSyncExternalStore } from 'react';

export interface Notice {
  id: number;
  message: string;
  action?: { label: string; run(): void };
  tone?: 'info' | 'error';
}

let notices: Notice[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export function notify(notice: Omit<Notice, 'id'>, timeoutMs = 6000): number {
  const id = nextId++;
  notices = [...notices.slice(-3), { ...notice, id }];
  emit();
  window.setTimeout(() => dismiss(id), timeoutMs);
  return id;
}

export function dismiss(id: number): void {
  if (!notices.some((n) => n.id === id)) return;
  notices = notices.filter((n) => n.id !== id);
  emit();
}

export function useNotices(): Notice[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => notices,
  );
}
