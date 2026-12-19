// The web tab's translation card (ARCHITECTURE.md §14.6): it receives what to show and sends back
// Copy, Close and its height, nothing else. Sandboxed and bundled to one CommonJS file.
import { contextBridge, ipcRenderer } from 'electron';
import {
  CARD_ACTION_CHANNEL,
  CARD_SHOW_CHANNEL,
  type CardAction,
  type CardBridge,
  type CardContent,
} from '../shared/translation';

let showHandler: ((content: CardContent) => void) | null = null;
ipcRenderer.on(CARD_SHOW_CHANNEL, (_event, content: CardContent) => showHandler?.(content));

const bridge: CardBridge = {
  onShow: (handler) => {
    showHandler = handler;
  },
  act: (action: CardAction) => ipcRenderer.send(CARD_ACTION_CHANNEL, action),
};

contextBridge.exposeInMainWorld('mynoteCard', bridge);
