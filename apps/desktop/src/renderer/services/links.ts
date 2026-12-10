// Opening and copying web links (PLAN.md P11.11, P12.1, P12.2): a web tab, the default browser, a
// browser profile named by a token from the main process, and the clipboard.
import type { BrowserChoice } from '../../shared/bridge';
import { request } from './bridge';
import { nav } from './navigation';
import { notify } from './notices';

/**
 * A click on a web link (PLAN.md P12.2): a web tab in front; Ctrl+click opens the computer's
 * browser; the middle button opens a web tab behind.
 */
export function openLinkByClick(
  url: string,
  event: { ctrlKey: boolean; metaKey: boolean; button: number },
): void {
  if (event.ctrlKey || event.metaKey) openLink(url);
  else nav.openWeb(url, event.button !== 1);
}

interface ClickLike {
  ctrlKey: boolean;
  metaKey: boolean;
  button: number;
  preventDefault(): void;
  stopPropagation(): void;
}

/** `onClick` and `onAuxClick` (middle button) for an element that opens a web link. */
export function linkClickHandlers(url: string) {
  return {
    onClick: (event: ClickLike) => {
      event.stopPropagation();
      openLinkByClick(url, event);
    },
    onAuxClick: (event: ClickLike) => {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();
      openLinkByClick(url, event);
    },
  };
}

/** Opens a web link in the computer's default browser. */
export function openLink(url: string): void {
  void request('links.open', { url }).then((result) => {
    if (!result.ok) notify({ message: result.error.message, tone: 'error' });
  });
}

/** Opens a web link in a browser profile listed by `loadBrowsers`. */
export function openLinkIn(token: string, url: string): void {
  void request('links.openIn', { token, url }).then((result) => {
    if (!result.ok) notify({ message: result.error.message, tone: 'error' });
  });
}

/** Copies a link's address; true when it is on the clipboard. */
export async function copyLink(url: string): Promise<boolean> {
  const result = await request('clipboard.writeText', { text: url });
  if (!result.ok) notify({ message: 'The link could not be copied.', tone: 'error' });
  return result.ok;
}

/** The computer's browsers with profiles, read afresh (each listing voids the last tokens). */
export async function loadBrowsers(): Promise<BrowserChoice[]> {
  const result = await request('links.browsers', {});
  return result.ok ? result.value : [];
}
