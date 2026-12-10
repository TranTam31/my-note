// Preload bridge: exposes named operations only, never ipcRenderer itself (ARCHITECTURE.md §4.1).
// Runs sandboxed, so it is bundled to a single CommonJS file.
import { contextBridge, ipcRenderer } from 'electron';
import {
  BRIDGE_CHANNEL,
  DEEP_LINK_CHANNEL,
  FLUSH_CHANNEL,
  FLUSHED_CHANNEL,
  LOCK_PROGRESS_CHANNEL,
  OPERATION_NAMES,
  TEXT_MENU_CHANNEL,
  WEB_TAB_CHANNEL,
  type DeepLinkEvent,
  type LockProgress,
  type MyNoteBridge,
  type TextMenuEvent,
  type WebTabEvent,
} from '../shared/bridge';

const allowed = new Set<string>(OPERATION_NAMES);

let flushHandler: (() => Promise<void>) | null = null;
ipcRenderer.on(FLUSH_CHANNEL, (_event, token: unknown) => {
  const done = () => ipcRenderer.send(FLUSHED_CHANNEL, token);
  if (!flushHandler) {
    done();
    return;
  }
  flushHandler().then(done, (error: unknown) => {
    console.error('[preload] flush before close failed', error);
    done();
  });
});

let deepLinkHandler: ((event: DeepLinkEvent) => void) | null = null;
ipcRenderer.on(DEEP_LINK_CHANNEL, (_event, payload: DeepLinkEvent) => {
  deepLinkHandler?.(payload);
});

let lockProgressHandler: ((progress: LockProgress) => void) | null = null;
ipcRenderer.on(LOCK_PROGRESS_CHANNEL, (_event, payload: LockProgress) => {
  lockProgressHandler?.(payload);
});

let webTabHandler: ((event: WebTabEvent) => void) | null = null;
ipcRenderer.on(WEB_TAB_CHANNEL, (_event, payload: WebTabEvent) => {
  webTabHandler?.(payload);
});

let textMenuHandler: ((event: TextMenuEvent) => void) | null = null;
ipcRenderer.on(TEXT_MENU_CHANNEL, (_event, payload: TextMenuEvent) => {
  textMenuHandler?.(payload);
});

const bridge: MyNoteBridge = {
  call: (op, payload) => {
    if (typeof op !== 'string' || !allowed.has(op)) {
      return Promise.resolve({
        ok: false,
        error: { code: 'invalid-request', message: 'Unknown operation.' },
      });
    }
    return ipcRenderer.invoke(BRIDGE_CHANNEL, op, payload ?? {});
  },
  onFlushRequest: (handler) => {
    flushHandler = handler;
  },
  onDeepLink: (handler) => {
    deepLinkHandler = handler;
  },
  onLockProgress: (handler) => {
    lockProgressHandler = handler;
  },
  onWebTab: (handler) => {
    webTabHandler = handler;
  },
  onTextMenu: (handler) => {
    textMenuHandler = handler;
  },
};

contextBridge.exposeInMainWorld('mynote', bridge);
