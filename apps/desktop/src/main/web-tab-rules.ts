// Rules for web tabs (PLAN.md P12.2) that need no Electron, so they are unit-tested.

/** The parts of Electron's `Input` the shortcut rule reads. */
export interface KeyInput {
  key: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
}

/** Chrome's user agent: the app's and Electron's own tokens removed, so sites see plain Chrome. */
export function chromeUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s(?!Chrome\/|Safari\/|AppleWebKit\/|Mozilla\/)[^\s()]+\/[^\s()]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** A request a web tab's page may make: the web, and in-memory data. */
export function isWebTabRequest(raw: string): boolean {
  let protocol: string;
  try {
    protocol = new URL(raw).protocol;
  } catch {
    return false;
  }
  return ['http:', 'https:', 'ws:', 'wss:', 'data:', 'blob:'].includes(protocol);
}

export const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * A key a web page must pass to MyNote (tabs, search, sidebar, settings, the address bar, find).
 */
export function isAppShortcut(input: KeyInput): boolean {
  const ctrl = input.control || input.meta;
  // F3 steps through the find bar's matches (PLAN.md P13.5).
  if (input.key === 'F3' && !ctrl && !input.alt) return true;
  if (!ctrl || input.alt) return false;
  return input.key === 'Tab' || /^[twlkpfg,\\1-9]$/i.test(input.key);
}
