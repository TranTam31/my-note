// A page's layout while the Page layout panel changes it (PLAN.md P13.8). Dragging the width
// redraws every view of the page at once; the store gets the value after a short pause, and the
// preview goes when the store's value has caught up with it.
import { useSyncExternalStore } from 'react';
import type { PageLayout } from '@mynote/model';
import { updatePage } from './page-actions';

/** How long the width rests before it is saved. */
export const SAVE_PAUSE_MS = 250;

const previews = new Map<string, PageLayout>();
const listeners = new Set<() => void>();
const timers = new Map<string, number>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

/** Centred is the default: a layout without width or alignment is the default. */
export function normalLayout(layout: {
  width?: number | undefined;
  align?: 'left' | 'center' | 'right' | undefined;
}): PageLayout {
  return {
    ...(layout.width !== undefined ? { width: layout.width } : {}),
    ...(layout.align === 'left' || layout.align === 'right' ? { align: layout.align } : {}),
  };
}

export function sameLayout(a: PageLayout, b: PageLayout): boolean {
  return a.width === b.width && a.align === b.align;
}

function save(pageId: string): void {
  const timer = timers.get(pageId);
  if (timer !== undefined) window.clearTimeout(timer);
  timers.delete(pageId);
  const layout = previews.get(pageId);
  if (!layout) return;
  const empty = layout.width === undefined && layout.align === undefined;
  void updatePage(pageId, { layout: empty ? null : layout }).then((ok) => {
    // A refused change shows the stored layout again.
    if (!ok && previews.get(pageId) === layout) clearLayoutPreview(pageId);
  });
}

/** Shows a layout at once and saves it, after `SAVE_PAUSE_MS` unless `now`. */
export function changeLayout(pageId: string, layout: PageLayout, now = false): void {
  previews.set(pageId, normalLayout(layout));
  emit();
  const timer = timers.get(pageId);
  if (timer !== undefined) window.clearTimeout(timer);
  if (now) save(pageId);
  else
    timers.set(
      pageId,
      window.setTimeout(() => save(pageId), SAVE_PAUSE_MS),
    );
}

/** Saves a change still waiting for its pause (the panel closed). */
export function flushLayout(pageId: string): void {
  if (timers.has(pageId)) save(pageId);
}

export function clearLayoutPreview(pageId: string): void {
  if (previews.delete(pageId)) emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The layout being changed in the panel, if any. */
export function useLayoutPreview(pageId: string): PageLayout | undefined {
  return useSyncExternalStore(subscribe, () => previews.get(pageId));
}
