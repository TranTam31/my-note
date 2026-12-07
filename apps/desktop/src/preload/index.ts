// Preload bridge: exposes named operations only, never ipcRenderer itself (ARCHITECTURE.md §4.1).
// Runs sandboxed, so it is bundled to a single CommonJS file.
import { contextBridge, ipcRenderer } from 'electron';
import {
  BRIDGE_CHANNEL,
  FLUSH_CHANNEL,
  FLUSHED_CHANNEL,
  type MyNoteBridge,
  type OperationName,
} from '../shared/bridge';

const call = (op: OperationName, payload: unknown = {}) =>
  ipcRenderer.invoke(BRIDGE_CHANNEL, op, payload);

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

const bridge: MyNoteBridge = {
  ping: () => call('ping'),
  workspaceInfo: () => call('workspace.info'),
  loadTree: (payload) => call('blocks.loadTree', payload),
  applyChanges: (payload) => call('blocks.applyChanges', payload),
  saveRecovery: (payload) => call('recovery.save', payload),
  listRecovery: () => call('recovery.list'),
  discardRecovery: (payload) => call('recovery.discard', payload),
  onFlushRequest: (handler) => {
    flushHandler = handler;
  },
};

contextBridge.exposeInMainWorld('mynote', bridge);
