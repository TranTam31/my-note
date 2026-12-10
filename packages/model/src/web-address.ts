// What a web tab does with typed text (PLAN.md P12.2): an address opens, words search the web, and
// anything that is not http(s) is refused. Pure, so the rules are unit-tested.
import { parseWebUrl } from './media';

/** The search a web tab runs for typed words. */
export const WEB_SEARCH_URL = 'https://www.google.com/search?q=';

export type TypedAddress =
  | { kind: 'url'; url: string }
  | { kind: 'search'; url: string; query: string }
  /** A scheme other than http(s): `file:`, `javascript:`, `mynote-asset:`, app links… */
  | { kind: 'refused'; scheme: string };

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
/** `localhost:3000`, `example.com:8080/x`: a host and a port, not a scheme. */
const HOST_AND_PORT = /^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+):\d{1,5}([/?#]|$)/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** A host with a dot and a final label of letters (`news.example`, `vi.wikipedia.org`). */
const DOMAIN = /^([a-z0-9-]+\.)+[a-z][a-z0-9-]*$/i;

function hostOf(text: string): string {
  const end = text.search(/[/?#]/);
  const hostPort = end < 0 ? text : text.slice(0, end);
  return hostPort.replace(/:\d{1,5}$/, '');
}

/** Typed text in the address bar or the new-tab dialog: an address, words to search, or refused. */
export function readTypedAddress(raw: string): TypedAddress | null {
  const text = raw.trim();
  if (text === '') return null;
  const search = (): TypedAddress => ({
    kind: 'search',
    url: WEB_SEARCH_URL + encodeURIComponent(text),
    query: text,
  });
  if (/\s/.test(text)) return search();
  const scheme = SCHEME.exec(text)?.[1]?.toLowerCase();
  if (scheme && !HOST_AND_PORT.test(text)) {
    if (scheme !== 'http' && scheme !== 'https') return { kind: 'refused', scheme };
    const url = parseWebUrl(text);
    return url ? { kind: 'url', url: url.href } : search();
  }
  const host = hostOf(text).toLowerCase();
  const local = host === 'localhost' || IPV4.test(host);
  if (!local && !DOMAIN.test(host)) return search();
  const url = parseWebUrl(`${local ? 'http' : 'https'}://${text}`);
  return url ? { kind: 'url', url: url.href } : search();
}

/** True when a web tab may load this address (http and https only). */
export function isWebTabUrl(raw: string): boolean {
  return parseWebUrl(raw) !== null;
}

/** The address as the web bar shows it: the host in full, then the rest (faded). */
export function displayAddress(raw: string): { host: string; rest: string } {
  const url = parseWebUrl(raw);
  if (!url) return { host: raw, rest: '' };
  const parsed = new (globalThis as unknown as { URL: new (input: string) => URLParts }).URL(
    url.href,
  );
  const rest = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`;
  return { host: parsed.host, rest };
}

interface URLParts {
  host: string;
  pathname: string;
  search: string;
  hash: string;
}
