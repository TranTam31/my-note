import { app, session, type WebContents } from 'electron';
import type { UrlPolicy } from './url-policy';

/** Requests refused since start. Read by end-to-end tests to prove nothing reached the network. */
export const blockedRequests: string[] = [];

/**
 * Network, navigation and permission rules (ARCHITECTURE.md §4.1): the renderer may load only the
 * app's own files (and, in unpackaged runs, the development server). Everything else is refused.
 */
export function installSecurity(policy: UrlPolicy): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const allowed = policy.isAllowedRequest(details.url);
    if (!allowed) {
      blockedRequests.push(details.url);
      console.warn('[security] blocked request', details.url);
    }
    callback({ cancel: !allowed });
  });

  app.on('web-contents-created', (_event, contents: WebContents) => {
    // Player windows run in their own in-memory session with their own rules (media.ts).
    if (contents.session !== ses) return;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => {
      if (!policy.isAppUrl(url)) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!policy.isAppUrl(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
  });
}
