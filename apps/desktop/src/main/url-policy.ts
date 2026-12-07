import { pathToFileURL } from 'node:url';

/**
 * Which URLs the app may load or receive messages from (ARCHITECTURE.md §4.1). Pure, so the rules
 * are unit-tested without Electron.
 */
export interface UrlPolicyOptions {
  /** Folder holding the built renderer (`out/renderer`). */
  rendererDir: string;
  /** Development server URL; honored only when `packaged` is false. */
  devServerUrl?: string | undefined;
  packaged: boolean;
}

export interface UrlPolicy {
  /** A page of the app itself: the built renderer, or the dev server in unpackaged runs. */
  isAppUrl(url: string): boolean;
  /**
   * A request the renderer may make: app URLs, stored assets (`mynote-asset://asset/…`, looked up
   * by ID), in-memory `data:`/`blob:` and devtools.
   */
  isAllowedRequest(url: string): boolean;
}

export function createUrlPolicy(options: UrlPolicyOptions): UrlPolicy {
  const rendererPrefix = normalizeFileUrl(pathToFileURL(options.rendererDir).href) + '/';
  const devOrigin =
    !options.packaged && options.devServerUrl ? new URL(options.devServerUrl).origin : null;

  const isAppUrl = (raw: string): boolean => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return false;
    }
    if (url.protocol === 'file:') {
      // Compare the parsed, normalized form so `..` segments cannot escape the renderer folder.
      return normalizeFileUrl(url.href).startsWith(rendererPrefix);
    }
    if (!devOrigin) return false;
    if (url.protocol === 'ws:' || url.protocol === 'wss:') {
      return `${url.protocol === 'ws:' ? 'http' : 'https'}://${url.host}` === devOrigin;
    }
    return url.origin === devOrigin;
  };

  return {
    isAppUrl,
    isAllowedRequest: (raw) =>
      raw.startsWith('devtools://') ||
      raw.startsWith('data:') ||
      raw.startsWith('blob:') ||
      raw.startsWith('mynote-asset://asset/') ||
      isAppUrl(raw),
  };
}

function normalizeFileUrl(href: string): string {
  // Windows paths are case-insensitive; strip query and fragment.
  const url = new URL(href);
  return `file://${url.pathname}`.toLowerCase();
}
