// Opening and copying web links (PLAN.md P11.11, P12.1): the default browser, a browser profile
// named by a token from the main process, and the clipboard.
import type { BrowserChoice } from '../../shared/bridge';
import { request } from './bridge';
import { notify } from './notices';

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
