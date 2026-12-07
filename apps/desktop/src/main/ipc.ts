import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
  BRIDGE_CHANNEL,
  MAIN_OPERATIONS,
  type BridgeResult,
  type MainOperationName,
  type OperationName,
  type RecoveryEntry,
  type WorkerOperationName,
} from '../shared/bridge';
import { validateRequest } from './bridge-validation';
import type { RecoveryStore } from './recovery';
import type { UrlPolicy } from './url-policy';
import type { WorkerHost } from './worker-host';

export interface BridgeOptions {
  host: WorkerHost;
  policy: UrlPolicy;
  recovery: RecoveryStore;
  /** Development and test builds only: refuse every save, to exercise the failure path. */
  failSaves?: boolean;
}

const isMainOperation = (op: OperationName): op is MainOperationName =>
  (MAIN_OPERATIONS as readonly string[]).includes(op);

/** Routes bridge calls from the app's own top-level page, after validation (§4.1). */
export function registerBridge(options: BridgeOptions): void {
  ipcMain.handle(
    BRIDGE_CHANNEL,
    async (
      event: IpcMainInvokeEvent,
      op: unknown,
      payload: unknown,
    ): Promise<BridgeResult<unknown>> => {
      const frame = event.senderFrame;
      if (!frame || frame.parent || !options.policy.isAppUrl(frame.url)) {
        return {
          ok: false,
          error: { code: 'invalid-request', message: 'Request refused: unknown sender.' },
        };
      }
      const request = validateRequest(op, payload);
      if (!request.ok) return request;
      const { op: name, payload: valid } = request.value;
      if (isMainOperation(name)) return handleMain(options.recovery, name, valid);
      if (name === 'blocks.applyChanges' && options.failSaves) {
        return {
          ok: false,
          error: { code: 'test-failure', message: 'Saving is turned off for this test.' },
        };
      }
      return options.host.request(name as WorkerOperationName, valid);
    },
  );
}

function handleMain(
  recovery: RecoveryStore,
  op: MainOperationName,
  payload: unknown,
): BridgeResult<unknown> {
  try {
    switch (op) {
      case 'recovery.save':
        recovery.save(payload as RecoveryEntry);
        return { ok: true, value: null };
      case 'recovery.list':
        return { ok: true, value: recovery.list() };
      case 'recovery.discard':
        recovery.discard((payload as { pageId: string }).pageId);
        return { ok: true, value: null };
    }
  } catch (error) {
    console.error(`[main] ${op} failed`, error);
    return {
      ok: false,
      error: { code: 'internal', message: 'The recovery file could not be written.' },
    };
  }
}
