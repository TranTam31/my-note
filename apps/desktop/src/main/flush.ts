// Before a window closes, the renderer saves what is pending (ARCHITECTURE.md §8.3): the close
// waits for the acknowledgement, or for a recovery file when the save cannot finish.
import { ipcMain, type BrowserWindow, type IpcMainEvent } from 'electron';
import { FLUSH_CHANNEL, FLUSHED_CHANNEL } from '../shared/bridge';

/** Long enough for a large save; a hung renderer must not keep the app open forever. */
const FLUSH_TIMEOUT_MS = 20_000;

let nextToken = 1;

/** Asks the window's renderer to flush and resolves when it reports back (or gives up). */
export function requestFlush(window: BrowserWindow, timeoutMs = FLUSH_TIMEOUT_MS): Promise<void> {
  if (window.isDestroyed() || window.webContents.isDestroyed() || window.webContents.isCrashed()) {
    return Promise.resolve();
  }
  const contents = window.webContents;
  const token = nextToken++;
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      ipcMain.removeListener(FLUSHED_CHANNEL, onFlushed);
      contents.removeListener('render-process-gone', finish);
      contents.removeListener('destroyed', finish);
      resolve();
    };
    const onFlushed = (event: IpcMainEvent, reported: unknown) => {
      if (event.sender === contents && reported === token) finish();
    };
    const timer = setTimeout(() => {
      console.error('[main] the window did not finish saving in time; closing anyway');
      finish();
    }, timeoutMs);
    ipcMain.on(FLUSHED_CHANNEL, onFlushed);
    contents.once('render-process-gone', finish);
    contents.once('destroyed', finish);
    contents.send(FLUSH_CHANNEL, token);
  });
}
