// Zoom of the page area (PLAN.md P13.3, ARCHITECTURE.md §9.2). Note pages share one level for
// this device, kept by the main process in `ui-state.json` and applied as CSS `zoom` on the page
// column through `--page-zoom`. Web tabs zoom their own page in the main process, per site; this
// module only passes the change on. Every change "flashes": the indicator in the bar opens. A pinch
// on a touchpad (P13.4) is each page's own (`page/use-pinch.ts`); Ctrl+0 resets it here.
import { useSyncExternalStore } from 'react';
import { changeZoom, nearestZoom, type ZoomChange } from '../../shared/zoom';
import { call, request } from './bridge';
import { webTabs } from './web-tabs';

interface State {
  page: number;
  /** Bumped on every change asked for, by what it was about (`page` or a web tab's ID). */
  flashes: ReadonlyMap<string, number>;
}

let state: State = { page: 1, flashes: new Map() };
const listeners = new Set<() => void>();

function update(next: Partial<State>): void {
  state = { ...state, ...next };
  for (const listener of [...listeners]) listener();
}

function apply(zoom: number): void {
  document.documentElement.style.setProperty('--page-zoom', String(zoom));
}

function flash(target: string): void {
  const flashes = new Map(state.flashes);
  flashes.set(target, (flashes.get(target) ?? 0) + 1);
  update({ flashes });
}

/** Reads the saved level; 100 % when the main process cannot answer. */
export async function loadPageZoom(): Promise<void> {
  const result = await request('pageZoom.get', {});
  if (!result.ok) return;
  const zoom = nearestZoom(result.value);
  apply(zoom);
  update({ page: zoom });
}

const pinchResets = new Set<() => void>();

/** A pinched page (PLAN.md P13.4) listens for Ctrl+0, which takes its pinch away too. */
export function onPinchReset(listener: () => void): () => void {
  pinchResets.add(listener);
  return () => pinchResets.delete(listener);
}

/** Changes the zoom of note pages at once, then saves it. */
export function zoomPages(change: ZoomChange): void {
  if (change === 'reset') for (const reset of [...pinchResets]) reset();
  const zoom = changeZoom(state.page, change);
  flash('page');
  if (zoom === state.page) return;
  apply(zoom);
  update({ page: zoom });
  void call('pageZoom.set', { zoom }).catch(() => {
    // Kept for this run; the next start reads the last level saved.
  });
}

/** Changes the zoom of a web tab's page (its site's level, in the main process). */
export function zoomWebTab(tabId: string, change: ZoomChange): void {
  flash(tabId);
  webTabs.command(tabId, change === 'in' ? 'zoomIn' : change === 'out' ? 'zoomOut' : 'zoomReset');
}

/** A web page zoomed itself (keys or Ctrl+scroll in the page). */
export function webTabZoomed(tabId: string): void {
  flash(tabId);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPageZoom(): number {
  return state.page;
}

export function usePageZoom(): number {
  return useSyncExternalStore(subscribe, () => state.page);
}

/** How many times `target` was zoomed by the person: the indicator opens when it changes. */
export function useZoomFlash(target: string): number {
  return useSyncExternalStore(subscribe, () => state.flashes.get(target) ?? 0);
}
