// Web tabs in the renderer (PLAN.md P12.2): what each tab's page shows, as the main process
// reports it, and the calls that drive the pages. The pages themselves live in the main process.
import { useSyncExternalStore } from 'react';
import type { WebTabBounds, WebTabCommand, WebTabEvent, WebTabStatus } from '../../shared/bridge';
import { bridge, request } from './bridge';
import { notify } from './notices';

const statuses = new Map<string, WebTabStatus>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

export interface WebTabHandlers {
  /** A page asked for a new window: open it as a web tab. */
  open(url: string, front: boolean): void;
  /** A page zoomed itself (keys or Ctrl+scroll in it): show the indicator. */
  zoomed(tabId: string): void;
  /** Translate was asked in a page while translation is off: show its setting. */
  translationOff(): void;
}

let handlers: WebTabHandlers | null = null;

/** Where a find in a web page stands (PLAN.md P13.5), for the find bar of that tab. */
export type WebFound = { tabId: string; current: number; total: number };
const finders = new Set<(found: WebFound) => void>();

export function onWebFound(listener: (found: WebFound) => void): () => void {
  finders.add(listener);
  return () => finders.delete(listener);
}
let listening = false;

/** Takes the main process's web tab events (once) and passes requests to `next`. */
export function listenToWebTabs(next: WebTabHandlers | null): void {
  handlers = next;
  if (listening || !bridge) return;
  listening = true;
  bridge.onWebTab((event: WebTabEvent) => {
    switch (event.kind) {
      case 'status':
        statuses.set(event.status.tabId, event.status);
        emit();
        return;
      case 'open':
        handlers?.open(event.url, event.front);
        return;
      case 'found':
        for (const finder of [...finders]) finder(event);
        return;
      case 'zoomed':
        handlers?.zoomed(event.tabId);
        return;
      case 'translationOff':
        handlers?.translationOff();
        return;
      case 'key':
        // A shortcut pressed in a web page: replayed where the app's own key handlers listen.
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: event.key,
            code: event.code,
            ctrlKey: event.ctrl,
            shiftKey: event.shift,
            altKey: event.alt,
            metaKey: event.meta,
            bubbles: true,
            cancelable: true,
          }),
        );
        return;
    }
  });
}

export function useWebTabStatus(tabId: string): WebTabStatus | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => statuses.get(tabId),
  );
}

const failed = (result: { ok: boolean; error?: { message: string } }) => {
  if (!result.ok && result.error) notify({ message: result.error.message, tone: 'error' });
};

export const webTabs = {
  show(
    tabId: string | null,
    options: { url?: string; bounds?: WebTabBounds; focus?: boolean } = {},
  ): void {
    void request('web.show', { tabId, ...options }).then(failed);
  },
  navigate(tabId: string, url: string): void {
    void request('web.navigate', { tabId, url }).then(failed);
  },
  command(tabId: string, command: WebTabCommand): void {
    void request('web.command', { tabId, command }).then(failed);
  },
  find(tabId: string, text: string, forward: boolean, next: boolean, matchCase: boolean): void {
    void request('web.find', { tabId, text, forward, next, matchCase }).then(failed);
  },
  stopFind(tabId: string, keep: boolean): void {
    void request('web.stopFind', { tabId, keep }).then(failed);
  },
  close(tabId: string): void {
    statuses.delete(tabId);
    void request('web.close', { tabId });
    emit();
  },
  async snapshot(tabId: string): Promise<string | null> {
    const result = await request('web.snapshot', { tabId });
    return result.ok ? result.value : null;
  },
  async clearData(): Promise<void> {
    const result = await request('web.clearData', {});
    failed(result);
    if (result.ok) notify({ message: 'Private data of web tabs cleared.' });
  },
};
