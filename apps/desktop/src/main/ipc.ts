import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { BRIDGE_CHANNEL, type BridgeResult } from '../shared/bridge';
import { validateRequest } from './bridge-validation';
import type { UrlPolicy } from './url-policy';
import type { WorkerHost } from './worker-host';

/** Routes bridge calls from the app's own top-level page to the data worker, after validation. */
export function registerBridge(host: WorkerHost, policy: UrlPolicy): void {
  ipcMain.handle(
    BRIDGE_CHANNEL,
    async (
      event: IpcMainInvokeEvent,
      op: unknown,
      payload: unknown,
    ): Promise<BridgeResult<unknown>> => {
      const frame = event.senderFrame;
      if (!frame || frame.parent || !policy.isAppUrl(frame.url)) {
        return {
          ok: false,
          error: { code: 'invalid-request', message: 'Request refused: unknown sender.' },
        };
      }
      const request = validateRequest(op, payload);
      if (!request.ok) return request;
      return host.request(request.value.op, request.value.payload);
    },
  );
}
