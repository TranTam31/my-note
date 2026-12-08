// Labels and states of pages and blocks shown by reference: page blocks, mentions, tabs and
// breadcrumbs (§6.9). Fetched in batches and refreshed when the store changes.
import { useSyncExternalStore } from 'react';
import type { ResolvedTarget } from '../../shared/bridge';
import { request } from './bridge';
import { subscribeRevision } from './workspace';

const cache = new Map<string, ResolvedTarget>();
const listeners = new Map<string, Set<() => void>>();
const wanted = new Set<string>();
/** Cached targets nobody showed when the store last changed: refetched when shown again. */
const stale = new Set<string>();
let timer: number | null = null;

function schedule(delay: number): void {
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    timer = null;
    void fetchWanted();
  }, delay);
}

async function fetchWanted(): Promise<void> {
  const ids = [...wanted];
  wanted.clear();
  if (ids.length === 0) return;
  const result = await request('blocks.resolve', { ids });
  if (!result.ok) return;
  for (const target of result.value) {
    const previous = cache.get(target.id);
    stale.delete(target.id);
    if (previous && JSON.stringify(previous) === JSON.stringify(target)) continue;
    cache.set(target.id, target);
    for (const listener of listeners.get(target.id) ?? []) listener();
  }
}

subscribeRevision(() => {
  for (const id of cache.keys()) if (!listeners.has(id)) stale.add(id);
  for (const id of listeners.keys()) wanted.add(id);
  schedule(100);
});

function subscribe(id: string, listener: () => void): () => void {
  let set = listeners.get(id);
  if (!set) {
    set = new Set();
    listeners.set(id, set);
  }
  set.add(listener);
  if (!cache.has(id) || stale.has(id)) {
    wanted.add(id);
    schedule(0);
  }
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(id);
  };
}

/** The current label and state of a page or block; undefined until loaded. */
export function useTarget(id: string): ResolvedTarget | undefined {
  return useSyncExternalStore(
    (listener) => subscribe(id, listener),
    () => cache.get(id),
  );
}

/** Loads a target directly, bypassing the cache. */
export async function resolveTarget(id: string): Promise<ResolvedTarget | null> {
  const result = await request('blocks.resolve', { ids: [id] });
  return result.ok ? (result.value[0] ?? null) : null;
}

export function displayTitle(target: ResolvedTarget | undefined): string {
  if (!target) return '';
  if (target.state === 'missing') return 'Deleted page';
  return target.title?.trim() ? target.title : 'Untitled';
}
