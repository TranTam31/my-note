// Find in page (PLAN.md P13.5, ARCHITECTURE.md §9.2): whether the find bar is open, for which
// tab, and its query. One bar at a time, for the active tab; switching tabs closes it. The bar
// itself does the finding: `page/PageFind.tsx` in a note page, `shell/web/WebFind.tsx` in a web
// tab (Chromium's own find). The toggles (Match case, whole word, accents; PLAN.md P13.5b) are
// one setting for this device, shared with the search dialog (Ctrl+K) and kept by the main process.
import { useSyncExternalStore } from 'react';
import { NO_FIND_OPTIONS, type FindOptions } from '../../shared/bridge';
import type { FindOption } from '../ui/find/find-options';
import { call, request } from './bridge';

export { findOptionKey, type FindOption } from '../ui/find/find-options';

export interface FindState {
  /** The tab the bar is open in, or null when it is closed. */
  tabId: string | null;
  query: string;
  /** Bumped when the box should take the focus and select its text (Ctrl+F again). */
  focus: number;
  options: FindOptions;
}

let state: FindState = { tabId: null, query: '', focus: 0, options: NO_FIND_OPTIONS };
const listeners = new Set<() => void>();
const steppers = new Set<(direction: 1 | -1) => void>();

function update(next: Partial<FindState>): void {
  state = { ...state, ...next };
  for (const listener of [...listeners]) listener();
}

/** Opens the bar in a tab (or focuses it), with `seed` as the query when given. */
export function openFind(tabId: string, seed?: string): void {
  update({ tabId, query: seed ?? state.query, focus: state.focus + 1 });
}

/** Closes the bar; the last query is kept for the next time, as in Chrome. */
export function closeFind(): void {
  if (state.tabId !== null) update({ tabId: null });
}

export function setFindQuery(query: string): void {
  update({ query });
}

/** Reads the saved toggles; all off when the main process cannot answer. */
export async function loadFindOptions(): Promise<void> {
  const result = await request('findOptions.get', {});
  if (result.ok) update({ options: result.value });
}

/** Turns one toggle on or off, at once, then saves it. */
export function toggleFindOption(option: FindOption): void {
  const options = { ...state.options, [option]: !state.options[option] };
  update({ options });
  void call('findOptions.set', { options }).catch(() => {
    // Kept for this run; the next start reads the last setting saved.
  });
}

/** The next (1) or previous (-1) match, in the open bar. */
export function stepFind(direction: 1 | -1): void {
  for (const step of [...steppers]) step(direction);
}

/** The open bar listens for steps asked for by keys outside it (F3, Ctrl+G). */
export function onFindStep(listener: (direction: 1 | -1) => void): () => void {
  steppers.add(listener);
  return () => steppers.delete(listener);
}

export function getFind(): FindState {
  return state;
}

export function useFind(): FindState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

/** What is selected in MyNote's page, when it is a short piece of one line: the bar's seed. */
export function selectedText(): string | undefined {
  const text = window.getSelection()?.toString() ?? '';
  if (text.trim() === '' || text.length > 200 || /[\r\n]/.test(text)) return undefined;
  return text;
}
