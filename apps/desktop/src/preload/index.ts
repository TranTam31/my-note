// Preload bridge: exposes named operations only, never ipcRenderer itself (ARCHITECTURE.md §4.1).
// Runs sandboxed, so it is bundled to a single CommonJS file.
import { contextBridge, ipcRenderer } from 'electron';
import { BRIDGE_CHANNEL, type MyNoteBridge } from '../shared/bridge';

const bridge: MyNoteBridge = {
  ping: () => ipcRenderer.invoke(BRIDGE_CHANNEL, 'ping', {}),
};

contextBridge.exposeInMainWorld('mynote', bridge);
