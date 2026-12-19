// The web tab's translation card (ARCHITECTURE.md §14.6, PLAN.md P15.1, P15.3). A web page is a
// native view over MyNote's renderer, so the renderer's card cannot cover it: this card is a
// `WebContentsView` of its own, added above the page's view at the selection. It is made once and
// kept hidden between uses, never takes the focus (the page keeps the keyboard and its selection),
// and closes on any key or press in the page, a navigation, another tab or a resize.
import {
  session,
  WebContentsView,
  type BrowserWindow,
  type IpcMainEvent,
  type Session,
  type WebContents,
} from 'electron';
import {
  CARD_ACTION_CHANNEL,
  CARD_SHOW_CHANNEL,
  type CardAction,
  type CardContent,
  type TranslationResult,
} from '../shared/translation';
import { CARD_MARGIN, CARD_WIDTH, cardPageUrl } from './translation-card-page';
import { TranslationError, type Translator } from './translate';

/** In-memory session of the card alone: it refuses every request. */
const CARD_PARTITION = 'mynote-translation-card';
/** Gap between the selection and the card, in CSS pixels. */
const GAP = 4;
/** The card's height before it reports its own, in CSS pixels (margins included). */
const FIRST_HEIGHT = 96;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Where the card's view goes, in window pixels: under the selection, or above it when there is no
 * room below; inside the page's view sideways and up and down. `height` is the card's own (CSS
 * pixels, margins included) and `zoom` MyNote's zoom, which the card follows.
 */
export function placeCard(selection: Rect, area: Rect, height: number, zoom: number): Rect {
  const width = Math.round((CARD_WIDTH + 2 * CARD_MARGIN) * zoom);
  const tall = Math.round(height * zoom);
  const margin = CARD_MARGIN * zoom;
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  const x = Math.max(area.x, Math.min(selection.x - margin, right - width));
  let y = selection.y + selection.height + GAP * zoom - margin;
  if (y + tall > bottom) y = selection.y - GAP * zoom - tall + margin;
  y = Math.max(area.y, Math.min(y, bottom - tall));
  return { x: Math.round(x), y: Math.round(y), width, height: tall };
}

/** Run in the page's main frame, in an isolated world (§14.6): the selection and its rectangle. */
const READ_SELECTION = `(() => {
  const a = document.activeElement;
  const box = (r) => ({ x: r.left, y: r.top, width: r.width, height: r.height });
  if (a && a.tagName === 'IFRAME') return { kind: 'frame', rect: box(a.getBoundingClientRect()) };
  if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|url|email)?$/i.test(a.type)))) {
    const text = a.value.slice(a.selectionStart ?? 0, a.selectionEnd ?? 0);
    return text.trim() ? { kind: 'text', text, rect: box(a.getBoundingClientRect()) } : null;
  }
  const s = getSelection();
  if (!s || s.rangeCount === 0 || s.isCollapsed) return null;
  const text = s.toString();
  if (!text.trim()) return null;
  const range = s.getRangeAt(0);
  let r = range.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) r = range.getClientRects()[0] || r;
  return { kind: 'text', text, rect: box(r) };
})()`;

/** Isolated world for reading selections; any number not used by Electron itself. */
const WORLD_ID = 1015;

type Selected = { kind: 'text'; text: string; rect: Rect } | { kind: 'frame'; rect: Rect } | null;

export interface TranslationCardDeps {
  window(): BrowserWindow | null;
  translator: Translator;
  /** The card's preload (`out/preload/card.cjs`). */
  preload: string;
  writeClipboard(text: string): Promise<void>;
  /** Translate was asked while translation is off: the renderer opens its setting. */
  translationOff(): void;
  /** Names a language for the card's heading ("English"). */
  languageName(code: string): string;
}

export class WebTranslationCard {
  private view: WebContentsView | null = null;
  private loaded: Promise<void> | null = null;
  private ses: Session | null = null;
  /** The page view the card is shown over, while it is shown. */
  private page: WebContentsView | null = null;
  /** The selection, in window pixels. */
  private anchor: Rect | null = null;
  private height = FIRST_HEIGHT;
  private content: CardContent | null = null;
  private result: TranslationResult | null = null;
  private request = 0;
  private readonly watched = new WeakSet<WebContents>();
  private watchedWindow: BrowserWindow | null = null;

  constructor(private readonly deps: TranslationCardDeps) {}

  /** Ctrl+Shift+X in a page: its selection, read in an isolated world. */
  async fromKey(page: WebContentsView): Promise<void> {
    const contents = page.webContents;
    const frame = contents.focusedFrame;
    let selected: Selected;
    try {
      selected = (await contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [
        { code: READ_SELECTION },
      ])) as Selected;
    } catch {
      return;
    }
    if (!selected) return;
    if (selected.kind === 'frame' || (frame && frame !== contents.mainFrame)) {
      // A frame's selection cannot be read from the main frame; its right-click menu can.
      await this.show(page, this.toWindow(page, selected.rect, true), {
        status: 'error',
        languages: 'Translate',
        text: 'Right-click the selection to translate text inside a frame.',
        copy: 'none',
      });
      return;
    }
    await this.translate(page, selected.text, this.toWindow(page, selected.rect, true));
  }

  /** Translate in a page's right-click menu: Chromium's selection, in the view's pixels. */
  async fromMenu(page: WebContentsView, text: string, rect: Rect): Promise<void> {
    await this.translate(page, text, this.toWindow(page, rect, false));
  }

  hide(): void {
    this.request += 1;
    this.page = null;
    this.anchor = null;
    this.view?.setVisible(false);
  }

  private async translate(page: WebContentsView, text: string, anchor: Rect): Promise<void> {
    if (!this.deps.translator.settings().enabled) {
      this.hide();
      this.deps.translationOff();
      return;
    }
    const request = await this.show(page, anchor, {
      status: 'loading',
      languages: 'Translate',
      text: 'Translating…',
      copy: 'none',
    });
    if (request === null) return;
    try {
      const result = await this.deps.translator.translate(text);
      if (request !== this.request) return;
      this.result = result;
      const from = result.detected ?? (result.from === 'auto' ? undefined : result.from);
      this.send({
        status: 'done',
        languages: `${from ? `${this.deps.languageName(from)} → ` : ''}${this.deps.languageName(result.to)}`,
        text: result.text,
        copy: 'ready',
      });
    } catch (error) {
      if (request !== this.request) return;
      if (error instanceof TranslationError && error.code === 'translation-off') {
        this.hide();
        this.deps.translationOff();
        return;
      }
      this.send({
        status: 'error',
        languages: 'Translate',
        text:
          error instanceof TranslationError
            ? `Translation is unavailable: ${error.message}`
            : 'Translation is unavailable.',
        copy: 'none',
      });
    }
  }

  /** Shows the card over `page` at `anchor`; answers the request's number, or null. */
  private async show(
    page: WebContentsView,
    anchor: Rect,
    content: CardContent,
  ): Promise<number | null> {
    const window = this.deps.window();
    if (!window || window.isDestroyed()) return null;
    const request = ++this.request;
    const view = await this.ensureView(window);
    if (request !== this.request) return null;
    this.watch(page.webContents, window);
    this.page = page;
    this.anchor = anchor;
    this.result = null;
    view.webContents.setZoomFactor(window.webContents.getZoomFactor());
    // Added again, so it is above every page view, including one made since.
    window.contentView.addChildView(view);
    this.send(content);
    this.place();
    view.setVisible(true);
    return request;
  }

  private send(content: CardContent): void {
    this.content = content;
    const contents = this.view?.webContents;
    if (contents && !contents.isDestroyed()) contents.send(CARD_SHOW_CHANNEL, content);
  }

  private place(): void {
    const window = this.deps.window();
    if (!this.view || !this.page || !this.anchor || !window || window.isDestroyed()) return;
    const zoom = window.webContents.getZoomFactor();
    this.view.setBounds(placeCard(this.anchor, this.page.getBounds(), this.height, zoom));
  }

  /** A rectangle in the page (CSS pixels when `css`, else the view's pixels) in window pixels. */
  private toWindow(page: WebContentsView, rect: Rect, css: boolean): Rect {
    const bounds = page.getBounds();
    const scale = css ? page.webContents.getZoomFactor() : 1;
    return {
      x: bounds.x + rect.x * scale,
      y: bounds.y + rect.y * scale,
      width: rect.width * scale,
      height: rect.height * scale,
    };
  }

  private cardSession(): Session {
    if (this.ses) return this.ses;
    const ses = session.fromPartition(CARD_PARTITION);
    // Its page is a data URL; nothing else is ever loaded.
    ses.webRequest.onBeforeRequest((details, callback) =>
      callback({ cancel: !details.url.startsWith('data:') }),
    );
    ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    this.ses = ses;
    return ses;
  }

  private async ensureView(window: BrowserWindow): Promise<WebContentsView> {
    if (this.view && !this.view.webContents.isDestroyed() && this.loaded) {
      await this.loaded;
      return this.view;
    }
    const view = new WebContentsView({
      webPreferences: {
        session: this.cardSession(),
        preload: this.deps.preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
      },
    });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    window.contentView.addChildView(view);
    const contents = view.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    const onAction = (event: IpcMainEvent, action: CardAction) => {
      if (event.sender !== contents) return;
      this.act(action);
    };
    contents.ipc.on(CARD_ACTION_CHANNEL, onAction);
    this.view = view;
    this.loaded = contents.loadURL(cardPageUrl()).catch(() => {});
    await this.loaded;
    return view;
  }

  private act(action: CardAction): void {
    // A press on the card took the focus from the page: it goes back, with the page's selection.
    const page = this.page?.webContents;
    const refocus = () => {
      if (page && !page.isDestroyed()) page.focus();
    };
    switch (action.kind) {
      case 'close':
        this.hide();
        refocus();
        return;
      case 'copy': {
        const text = this.result?.text;
        if (!text || !this.content) return;
        const content = this.content;
        void this.deps.writeClipboard(text).then(() => {
          if (this.content === content) this.send({ ...content, copy: 'copied' });
          refocus();
        });
        return;
      }
      case 'height':
        if (Number.isFinite(action.height) && action.height > 0 && action.height < 2000) {
          this.height = action.height + 2 * CARD_MARGIN;
          this.place();
        }
        return;
    }
  }

  /** Keys, presses, the wheel and navigations in a page close the card; so does a resize. */
  private watch(contents: WebContents, window: BrowserWindow): void {
    if (!this.watched.has(contents)) {
      this.watched.add(contents);
      const closeIfOver = () => {
        if (this.page?.webContents === contents) this.hide();
      };
      contents.on('before-input-event', (_event, input) => {
        if (input.type === 'keyDown') closeIfOver();
      });
      contents.on('before-mouse-event', (_event, mouse) => {
        if (mouse.type === 'mouseDown' || mouse.type === 'mouseWheel') closeIfOver();
      });
      contents.on('did-start-navigation', (details) => {
        if (details.isMainFrame) closeIfOver();
      });
    }
    if (this.watchedWindow !== window) {
      this.watchedWindow = window;
      window.on('resize', () => this.hide());
    }
  }
}
