// The Journal's Edited pages (ARCHITECTURE.md §14.3, PLAN.md P14.5): the switch, one setting for
// this device kept by the main process; the pages edited on each day, loaded by the Journal view
// and drawn by each day's frame; and the day whose changes a page opened from a row tints.
import { useEffect, useSyncExternalStore } from 'react';
import type { EditedDay, EditedPageRow } from '../../shared/bridge';
import { call, request } from './bridge';

let on = false;
let days = new Map<string, EditedDay>();
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reads the saved switch; off when the main process cannot answer. */
export async function loadEditedPagesSwitch(): Promise<void> {
  const result = await request('editedPages.get', {});
  if (result.ok && result.value !== on) {
    on = result.value;
    changed();
  }
}

/** Turns Edited pages on or off at once, then saves it. */
export function setEditedPagesOn(next: boolean): void {
  if (next === on) return;
  on = next;
  changed();
  void call('editedPages.set', { on: next }).catch(() => {
    // Kept for this run; the next start reads the last setting saved.
  });
}

export function useEditedPagesOn(): boolean {
  return useSyncExternalStore(subscribe, () => on);
}

/** Replaces the loaded days (the Journal view loads the range it shows). */
export function setEditedDays(next: readonly EditedDay[]): void {
  days = new Map(next.map((day) => [day.day, day]));
  changed();
}

/** One day's edited pages, when the switch is on and the day has any. */
export function useEditedDay(date: string): EditedDay | undefined {
  return useSyncExternalStore(subscribe, () => (on ? days.get(date) : undefined));
}

export type { EditedDay, EditedPageRow };

// ---------------------------------------------------------------------------------------------
// The day whose changes a page shows tinted, set by a click on its row (§14.3). A view already
// showing the page picks it up at once; the view clears it when it hides the tints or closes.

const tinted = new Map<string, string>();

export function showDayChanges(pageId: string, day: string): void {
  tinted.set(pageId, day);
  changed();
}

export function hideDayChanges(pageId: string): void {
  if (tinted.delete(pageId)) changed();
}

const viewers = new Map<string, number>();

/**
 * The day whose changes this page's view tints, while it shows them. A view that closes forgets
 * them, after a moment, so the page opened again later is plain (a remount keeps them).
 */
export function useDayChanges(pageId: string): string | null {
  useEffect(() => {
    viewers.set(pageId, (viewers.get(pageId) ?? 0) + 1);
    return () => {
      viewers.set(pageId, (viewers.get(pageId) ?? 1) - 1);
      window.setTimeout(() => {
        if ((viewers.get(pageId) ?? 0) === 0) hideDayChanges(pageId);
      }, 0);
    };
  }, [pageId]);
  return useSyncExternalStore(subscribe, () => tinted.get(pageId) ?? null);
}
