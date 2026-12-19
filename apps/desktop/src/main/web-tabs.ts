// Web tabs (PLAN.md P12.2, ARCHITECTURE.md §10): one sandboxed WebContentsView per tab, in one
// in-memory session shared by every web tab and by nothing else. Nothing about browsing is written
// to disk, and every view closes with the window. The renderer draws the tab strip, the bar, the
// start page and the error page; this module only holds the pages and reports what they show.
import { isWebTabUrl } from '@mynote/model';
import {
  app,
  session,
  WebContentsView,
  type BrowserWindow,
  type Input,
  type Session,
  type WebContents,
} from 'electron';
import type {
  NativeMenuItem,
  WebTabBounds,
  WebTabCommand,
  WebTabEvent,
  WebTabStatus,
} from '../shared/bridge';
import { resolveBindings, type ShortcutBindings, type ShortcutCommand } from '../shared/shortcuts';
import { changeZoom, nearestZoom, PINCH_MAX, type ZoomChange } from '../shared/zoom';
import { chromeUserAgent, isWebTabRequest, LOOPBACK, webPageKey } from './web-tab-rules';

/** At most this many web tabs keep a live page; older hidden ones are unloaded. */
export const MAX_LOADED = 4;
/** No `persist:` prefix: the session lives in memory and is gone when MyNote quits. */
export const WEB_PARTITION = 'mynote-web';
/** Site icons larger than this are not shown. */
const MAX_ICON_BYTES = 256 * 1024;

/** What test builds read back (`__mynote.webTabs`). */
export interface WebTabRecords {
  refusedPermissions: string[];
  cancelledDownloads: string[];
  refusedNavigations: string[];
}

const DEFAULT_BINDINGS = resolveBindings();

/** The zoom shortcuts, carried out on the page that had the key. */
const PAGE_ZOOM: Partial<Record<ShortcutCommand, ZoomChange>> = {
  zoomIn: 'in',
  zoomOut: 'out',
  zoomReset: 'reset',
};

export interface WebTabsOptions {
  window(): BrowserWindow | null;
  send(event: WebTabEvent): void;
  /** Keyboard input in a web page (the idle lock counts it like input in the window). */
  onInput?(): void;
  /** The keyboard shortcuts in effect (§9.5); the defaults when left out. */
  shortcuts?(): ShortcutBindings;
  /**
   * Test builds: every http(s) request of web tabs goes to this local stand-in for the web (the
   * original URL arrives URL-encoded in the path), and nothing else is reached. `null` in a test
   * build refuses every request.
   */
  testWeb?: { origin: string | null };
  records?: WebTabRecords;
  /**
   * Whether a page's full screen also makes the window full screen. Off for hidden test windows,
   * which must never appear on screen: the page still covers the whole window.
   */
  windowFullScreen?: boolean;
  /** Native menus (a page's right-click menu). */
  menus?: { popup(x: number, y: number, items: NativeMenuItem[]): Promise<string | null> };
}

/** Translation in web pages (§14.6): the card above the page. */
export interface WebTabTranslation {
  fromKey(view: WebContentsView): Promise<void>;
  fromMenu(
    view: WebContentsView,
    text: string,
    rect: { x: number; y: number; width: number; height: number },
  ): Promise<void>;
  hide(): void;
}

interface TabRecord {
  view: WebContentsView | null;
  url: string;
  title: string;
  favicon?: string | undefined;
  /** Icons already fetched for pages of this tab, by page address (back and forward). */
  icons: Map<string, string>;
  error?: WebTabStatus['error'];
  lastShown: number;
}

export class WebTabs {
  private ses: Session | null = null;
  private readonly tabs = new Map<string, TabRecord>();
  private shown: string | null = null;
  private bounds: WebTabBounds = { x: 0, y: 0, width: 0, height: 0 };
  private clock = 0;
  /** The tab whose page is in full screen (a video's button, `requestFullscreen`), if any. */
  private fullScreen: string | null = null;
  private translation: WebTabTranslation | null = null;

  constructor(private readonly options: WebTabsOptions) {}

  /** Translation is set up once the app is ready (it needs the translator). */
  setTranslation(translation: WebTabTranslation): void {
    this.translation = translation;
  }

  /** The shared private session, set up on first use. */
  private session(): Session {
    if (this.ses) return this.ses;
    const ses = session.fromPartition(WEB_PARTITION);
    const records = this.options.records;
    ses.setUserAgent(chromeUserAgent(app.userAgentFallback));
    // Every permission is refused except full screen, which a video player needs; the page goes
    // back with Escape or its own button.
    ses.setPermissionRequestHandler((_contents, permission, callback) => {
      if (permission === 'fullscreen') {
        callback(true);
        return;
      }
      records?.refusedPermissions.push(permission);
      callback(false);
    });
    ses.setPermissionCheckHandler((_contents, permission) => permission === 'fullscreen');
    ses.setDevicePermissionHandler(() => false);
    ses.on('will-download', (event, item) => {
      records?.cancelledDownloads.push(item.getURL());
      event.preventDefault();
    });
    const test = this.options.testWeb;
    ses.webRequest.onBeforeRequest((details, callback) => {
      let allowed = isWebTabRequest(details.url);
      // Test builds never reach the web: sockets only to this computer.
      if (allowed && test && /^wss?:/.test(details.url)) {
        allowed = LOOPBACK.has(new URL(details.url).hostname);
      }
      callback({ cancel: !allowed });
    });
    if (test) {
      for (const scheme of ['http', 'https']) {
        ses.protocol.handle(scheme, (request) => fakeWebFetch(request, test.origin));
      }
    }
    this.ses = ses;
    return ses;
  }

  private record(tabId: string, url: string): TabRecord {
    let record = this.tabs.get(tabId);
    if (!record) {
      record = { view: null, url, title: '', icons: new Map(), lastShown: 0 };
      this.tabs.set(tabId, record);
    }
    return record;
  }

  private status(tabId: string, record: TabRecord): WebTabStatus {
    const contents = record.view?.webContents;
    const live = contents && !contents.isDestroyed() ? contents : null;
    return {
      tabId,
      url: record.url,
      title: record.title,
      ...(record.favicon ? { favicon: record.favicon } : {}),
      loading: live?.isLoading() ?? false,
      canGoBack: live?.navigationHistory.canGoBack() ?? false,
      canGoForward: live?.navigationHistory.canGoForward() ?? false,
      ...(record.error ? { error: record.error } : {}),
      zoom: live ? nearestZoom(live.getZoomFactor()) : 1,
    };
  }

  private report(tabId: string): void {
    const record = this.tabs.get(tabId);
    if (record) this.options.send({ kind: 'status', status: this.status(tabId, record) });
  }

  /** Creates the tab's page in the window, hidden, and loads its address. */
  private load(tabId: string, record: TabRecord): WebContentsView | null {
    const window = this.options.window();
    if (!window || window.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: {
        session: this.session(),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        safeDialogs: true,
      },
    });
    view.setVisible(false);
    view.setBackgroundColor('#ffffff');
    window.contentView.addChildView(view);
    record.view = view;
    this.watch(tabId, record, view.webContents);
    void view.webContents.loadURL(record.url).catch(() => {
      // Reported by did-fail-load.
    });
    return view;
  }

  private watch(tabId: string, record: TabRecord, contents: WebContents): void {
    const report = () => this.report(tabId);
    const records = this.options.records;
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (isWebTabUrl(url)) {
        this.options.send({ kind: 'open', url, front: disposition !== 'background-tab' });
      } else {
        records?.refusedNavigations.push(url);
      }
      return { action: 'deny' };
    });
    const guard = (event: Electron.Event, url: string) => {
      if (isWebTabUrl(url)) return;
      records?.refusedNavigations.push(url);
      event.preventDefault();
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      record.error = undefined;
      report();
    });
    contents.on('did-navigate', (_event, url) => {
      // A new document: its own title and icon come with it.
      record.url = url;
      record.title = pageTitle(contents);
      record.favicon = record.icons.get(url);
      report();
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      record.url = url;
      report();
    });
    contents.on('page-title-updated', (_event, title) => {
      record.title = title;
      report();
    });
    contents.on('page-favicon-updated', (_event, icons) => {
      const icon = icons.find(isWebTabUrl);
      if (!icon) return;
      const page = contents.getURL();
      void this.fetchIcon(icon).then((dataUrl) => {
        if (!dataUrl || record.view?.webContents !== contents) return;
        record.icons.set(page, dataUrl);
        if (contents.getURL() === page) record.favicon = dataUrl;
        report();
      });
    });
    contents.on('did-start-loading', () => {
      // A new page's icon comes with it; the last site's would be wrong meanwhile.
      report();
    });
    contents.on('did-stop-loading', () => {
      // A page shown again from the cache may not announce its title.
      record.title ||= pageTitle(contents);
      report();
    });
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      // -3: aborted (a new navigation replaced this one, or Stop).
      if (!isMainFrame || code === -3) return;
      record.error = { code, description, url };
      if (url) record.url = url;
      record.title = '';
      record.favicon = undefined;
      report();
    });
    contents.on('render-process-gone', () => {
      record.error = { code: -1, description: 'PAGE_CRASHED', url: record.url };
      this.unload(record);
      report();
    });
    contents.on('before-input-event', (event, input) => this.onKey(tabId, contents, event, input));
    contents.on('context-menu', (_event, params) => void this.onContextMenu(record, params));
    // Ctrl+scroll in the page (Electron does not zoom by itself).
    contents.on('zoom-changed', (_event, direction) => this.zoom(tabId, direction, true));
    // A touchpad pinch magnifies the page without laying it out again, as in Chrome (PLAN.md
    // P13.4). Electron turns Chromium's pinch off; the limits are set again for each page loaded.
    const allowPinch = () => void contents.setVisualZoomLevelLimits(1, PINCH_MAX).catch(() => {});
    allowPinch();
    contents.on('did-finish-load', allowPinch);
    // Full screen: the window goes full screen and the page covers all of it; leaving puts both
    // back. Electron leaves a view's bounds alone, so MyNote places it.
    contents.on('enter-html-full-screen', () => this.setFullScreen(tabId, true));
    contents.on('leave-html-full-screen', () => {
      if (this.fullScreen === tabId) this.setFullScreen(tabId, false);
    });
    // Find in the page (PLAN.md P13.5): where it stands, for the bar in MyNote's renderer.
    contents.on('found-in-page', (_event, result) => {
      if (result.matches === undefined) return;
      this.options.send({
        kind: 'found',
        tabId,
        current: result.matches === 0 ? 0 : result.activeMatchOrdinal,
        total: result.matches,
      });
    });
  }

  /** Chromium's find in a tab's page; `next` steps from the current match. */
  find(
    tabId: string,
    options: { text: string; forward: boolean; next: boolean; matchCase: boolean },
  ): void {
    const contents = this.tabs.get(tabId)?.view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    // Electron's `findNext` is true for a new search, false to step within it. Chromium's find has
    // a case option only: whole words and accents are MyNote's own (PLAN.md P13.5b).
    contents.findInPage(options.text, {
      forward: options.forward,
      findNext: !options.next,
      matchCase: options.matchCase,
    });
  }

  stopFind(tabId: string, keep: boolean): void {
    const contents = this.tabs.get(tabId)?.view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    if (!keep) {
      contents.stopFindInPage('clearSelection');
      return;
    }
    // Escape, as in Chrome: the page takes the keyboard, with the current match selected (a
    // match in a page without the focus is not turned into a selection).
    contents.focus();
    contents.stopFindInPage('keepSelection');
  }

  private onKey(tabId: string, contents: WebContents, event: Electron.Event, input: Input): void {
    if (input.type !== 'keyDown') return;
    this.options.onInput?.();
    const ctrl = input.control || input.meta;
    const key = input.key;
    // The browser's own keys stay fixed (§9.5); every other key follows the shortcuts in effect.
    let command: WebTabCommand | null = null;
    if (key === 'F5' || (ctrl && !input.alt && key.toLowerCase() === 'r')) command = 'reload';
    else if (key === 'Escape' && contents.isLoading()) command = 'stop';
    if (key === 'Escape' && this.fullScreen === tabId) {
      // Escape leaves a page's full screen, as in Chrome (Electron does not for a view).
      event.preventDefault();
      this.exitFullScreen();
      return;
    }
    if (command) {
      event.preventDefault();
      this.command(tabId, command);
      return;
    }
    const action = webPageKey(input, this.options.shortcuts?.() ?? DEFAULT_BINDINGS);
    if (action === null) return;
    event.preventDefault();
    if (action.kind === 'main') {
      this.pageCommand(tabId, action.command);
      return;
    }
    const window = this.options.window();
    if (window && !window.isDestroyed()) window.webContents.focus();
    this.options.send({
      kind: 'key',
      key,
      code: input.code,
      ctrl: input.control,
      shift: input.shift,
      alt: input.alt,
      meta: input.meta,
    });
  }

  /** A shortcut the main process carries out for the page that had the key (§9.5). */
  private pageCommand(tabId: string, command: ShortcutCommand): void {
    const zoom = PAGE_ZOOM[command];
    if (zoom) {
      this.zoom(tabId, zoom, true);
    } else if (command === 'back' || command === 'forward') {
      this.command(tabId, command);
    } else if (command === 'translate') {
      // Taken from the page, whatever it does with the key (§14.6). Collecting does not exist
      // in web tabs, so its key stays the page's.
      const view = this.tabs.get(tabId)?.view;
      if (view && this.translation) void this.translation.fromKey(view);
    }
  }

  /**
   * A page's right-click menu (§14.6): the editing commands Chromium allows on editable text,
   * Copy on selected text, and Translate when text is selected. A page that draws its own menu
   * cancels the event, so none arrives. Links, images and the rest are left out for now.
   */
  private async onContextMenu(record: TabRecord, params: Electron.ContextMenuParams) {
    const view = record.view;
    const menus = this.options.menus;
    if (!view || !menus) return;
    const contents = view.webContents;
    const selection = params.selectionText;
    const flags = params.editFlags;
    const items: NativeMenuItem[] = [];
    if (params.isEditable) {
      items.push(
        { id: 'cut', label: 'Cut', disabled: !flags.canCut },
        { id: 'copy', label: 'Copy', disabled: !flags.canCopy },
        { id: 'paste', label: 'Paste', disabled: !flags.canPaste },
        { id: 'selectAll', label: 'Select all', disabled: !flags.canSelectAll },
      );
    } else if (selection.trim()) {
      items.push({ id: 'copy', label: 'Copy' });
    }
    if (selection.trim() && this.translation) {
      items.push({ id: 'translate', label: 'Translate', separated: items.length > 0 });
    }
    if (items.length === 0) return;
    const bounds = view.getBounds();
    const choice = await menus.popup(bounds.x + params.x, bounds.y + params.y, items);
    if (contents.isDestroyed() || record.view !== view) return;
    switch (choice) {
      case 'cut':
        contents.cut();
        return;
      case 'copy':
        contents.copy();
        return;
      case 'paste':
        contents.paste();
        return;
      case 'selectAll':
        contents.selectAll();
        return;
      case 'translate':
        void this.translation?.fromMenu(view, selection, params.selectionRect);
        return;
      default:
        return;
    }
  }

  /** A site's icon through the private session, as a data URL. */
  private async fetchIcon(url: string): Promise<string | null> {
    try {
      const response = await this.session().fetch(url, { credentials: 'omit' } as RequestInit);
      const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
      if (!response.ok || !type.startsWith('image/')) return null;
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_ICON_BYTES) return null;
      return `data:${type};base64,${bytes.toString('base64')}`;
    } catch {
      return null;
    }
  }

  private unload(record: TabRecord): void {
    const view = record.view;
    if (this.fullScreen !== null && this.tabs.get(this.fullScreen) === record)
      this.exitFullScreen();
    record.view = null;
    if (!view) return;
    const window = this.options.window();
    if (window && !window.isDestroyed()) window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  /** Unloads the least recently shown pages beyond `MAX_LOADED` (never the one shown). */
  private trim(): void {
    const loaded = [...this.tabs.entries()]
      .filter(([, record]) => record.view)
      .sort(([, a], [, b]) => b.lastShown - a.lastShown);
    for (const [tabId, record] of loaded.slice(MAX_LOADED)) {
      if (tabId === this.shown) continue;
      this.unload(record);
      this.report(tabId);
    }
  }

  /** A page enters or leaves full screen. */
  private setFullScreen(tabId: string, on: boolean): void {
    const window = this.options.window();
    if (!window || window.isDestroyed()) return;
    if (on && this.fullScreen !== null && this.fullScreen !== tabId) this.exitFullScreen();
    this.fullScreen = on ? tabId : null;
    if (on) {
      window.on('resize', this.placeShown);
      window.on('leave-full-screen', this.windowLeft);
    } else {
      window.off('resize', this.placeShown);
      window.off('leave-full-screen', this.windowLeft);
    }
    // MyNote has no full screen of its own (no F11), so leaving one always restores the window.
    if (this.options.windowFullScreen !== false && window.isFullScreen() !== on) {
      window.setFullScreen(on);
    }
    this.placeShown();
  }

  /** The page in full screen leaves it (another tab shown, the tab closed). */
  private exitFullScreen(): void {
    const tabId = this.fullScreen;
    if (tabId === null) return;
    const contents = this.tabs.get(tabId)?.view?.webContents;
    this.setFullScreen(tabId, false);
    if (contents && !contents.isDestroyed()) {
      void contents
        .executeJavaScript('document.fullscreenElement && document.exitFullscreen()')
        .catch(() => {});
    }
  }

  /** The window left full screen by other means (Windows' own keys): the page leaves it too. */
  private readonly windowLeft = (): void => this.exitFullScreen();

  private readonly placeShown = (): void => {
    const view = this.shown === null ? null : this.tabs.get(this.shown)?.view;
    if (view) this.place(view);
  };

  private place(view: WebContentsView): void {
    const window = this.options.window();
    if (
      window &&
      !window.isDestroyed() &&
      this.fullScreen !== null &&
      this.tabs.get(this.fullScreen)?.view === view
    ) {
      // Above MyNote's page (and the other views), over the whole window.
      const [width, height] = window.getContentSize();
      window.contentView.addChildView(view);
      view.setBounds({ x: 0, y: 0, width: width!, height: height! });
      return;
    }
    const zoom = window && !window.isDestroyed() ? window.webContents.getZoomFactor() : 1;
    view.setBounds({
      x: Math.round(this.bounds.x * zoom),
      y: Math.round(this.bounds.y * zoom),
      width: Math.max(0, Math.round(this.bounds.width * zoom)),
      height: Math.max(0, Math.round(this.bounds.height * zoom)),
    });
  }

  show(tabId: string | null, options: { url?: string; bounds?: WebTabBounds; focus?: boolean }) {
    if (options.bounds) this.bounds = options.bounds;
    const record =
      tabId === null
        ? null
        : (this.tabs.get(tabId) ?? (options.url ? this.record(tabId, options.url) : null));
    const previous = this.shown;
    // The card belongs to the page it was shown over.
    if (previous !== tabId || tabId === null) this.translation?.hide();
    if (this.fullScreen !== null && this.fullScreen !== tabId) this.exitFullScreen();
    this.shown = record ? tabId : null;
    for (const [id, other] of this.tabs) {
      if (id !== this.shown) other.view?.setVisible(false);
    }
    if (!record || tabId === null) {
      // The keyboard goes back to MyNote when no page is shown.
      const window = this.options.window();
      if (previous && window && !window.isDestroyed()) window.webContents.focus();
      return;
    }
    const view = record.view ?? this.load(tabId, record);
    if (!view) return;
    this.place(view);
    view.setVisible(true);
    record.lastShown = ++this.clock;
    if (options.focus) view.webContents.focus();
    if (previous !== tabId) this.report(tabId);
    this.trim();
  }

  navigate(tabId: string, url: string): void {
    const record = this.record(tabId, url);
    record.url = url;
    record.error = undefined;
    if (!record.view) {
      this.load(tabId, record);
    } else {
      void record.view.webContents.loadURL(url).catch(() => {
        // Reported by did-fail-load.
      });
    }
    record.lastShown = ++this.clock;
    this.report(tabId);
    this.trim();
  }

  /**
   * Zooms a tab's page by one of Chrome's steps (PLAN.md P13.3). Chromium keeps the level per
   * site in the session, so other tabs of the site follow and it is gone when MyNote quits.
   * `fromPage`: asked in the page itself (keys, Ctrl+scroll), so MyNote shows the indicator.
   */
  private zoom(tabId: string, change: ZoomChange, fromPage = false): void {
    const contents = this.tabs.get(tabId)?.view?.webContents;
    if (!contents || contents.isDestroyed()) return;
    contents.setZoomFactor(changeZoom(nearestZoom(contents.getZoomFactor()), change));
    this.report(tabId);
    if (fromPage) this.options.send({ kind: 'zoomed', tabId });
  }

  command(tabId: string, command: WebTabCommand): void {
    const record = this.tabs.get(tabId);
    if (!record) return;
    if (command === 'zoomIn' || command === 'zoomOut' || command === 'zoomReset') {
      this.zoom(tabId, command === 'zoomIn' ? 'in' : command === 'zoomOut' ? 'out' : 'reset');
      return;
    }
    const contents = record.view?.webContents;
    if (!contents || contents.isDestroyed()) {
      if (command === 'reload') this.navigate(tabId, record.url);
      return;
    }
    const history = contents.navigationHistory;
    if (command === 'back' && history.canGoBack()) history.goBack();
    else if (command === 'forward' && history.canGoForward()) history.goForward();
    else if (command === 'stop') contents.stop();
    else if (command === 'reload') {
      record.error = undefined;
      // After a failed first load there is no entry to reload.
      if (contents.getURL() === '' || contents.getURL() !== record.url) {
        void contents.loadURL(record.url).catch(() => {});
      } else contents.reload();
    }
  }

  close(tabId: string): void {
    const record = this.tabs.get(tabId);
    if (!record) return;
    if (this.fullScreen === tabId) this.exitFullScreen();
    this.tabs.delete(tabId);
    if (this.shown === tabId) this.shown = null;
    this.unload(record);
  }

  /** Every web tab closes (the window reloads: locking, switching workspaces, quitting). */
  closeAll(): void {
    this.translation?.hide();
    for (const tabId of [...this.tabs.keys()]) this.close(tabId);
  }

  async snapshot(tabId: string): Promise<string | null> {
    const contents = this.tabs.get(tabId)?.view?.webContents;
    if (!contents || contents.isDestroyed()) return null;
    const image = await contents.capturePage();
    if (image.isEmpty()) return null;
    return `data:image/jpeg;base64,${image.toJPEG(85).toString('base64')}`;
  }

  async clearData(): Promise<void> {
    const ses = this.session();
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
  }

  /** For tests: whether the session keeps anything on disk. */
  isPersistent(): boolean {
    return this.session().isPersistent();
  }
}

/** The page's own title; empty while Chromium shows the address in its place. */
function pageTitle(contents: WebContents): string {
  const title = contents.getTitle();
  return title === contents.getURL() ? '' : title;
}

/** Test builds: a request answered by the local stand-in for the web, never the web itself. */
async function fakeWebFetch(request: Request, origin: string | null): Promise<Response> {
  if (!origin) return Response.error();
  const target = new URL(`/${encodeURIComponent(request.url)}`, origin);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const answer = await fetch(target, {
    method: request.method,
    headers: request.headers,
    redirect: 'manual',
    ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
  } as RequestInit);
  const headers = new Headers(answer.headers);
  // Node's fetch has already decoded the body.
  headers.delete('content-encoding');
  headers.delete('content-length');
  return new Response(answer.body, { status: answer.status, headers });
}
