import { formatBlockLink } from '@mynote/model';
import { clipboard, ipcMain, type IpcMainInvokeEvent } from 'electron';
import {
  BRIDGE_CHANNEL,
  MAIN_OPERATIONS,
  type BridgeResult,
  type MainOperationName,
  type OperationName,
  type Payload,
  type WorkerOperationName,
} from '../shared/bridge';
import { validateRequest } from './bridge-validation';
import type { ClipboardSampleStore } from './clipboard-samples';
import type { DeepLinkRouter } from './deep-links';
import type { RecoveryStore } from './recovery';
import type { UiStateStore } from './ui-state';
import type { UrlPolicy } from './url-policy';
import type { WorkerHost } from './worker-host';

export interface BridgeOptions {
  host: WorkerHost;
  policy: UrlPolicy;
  recovery: RecoveryStore;
  uiState: UiStateStore;
  deepLinks: DeepLinkRouter;
  /** The open workspace's ID (block links name it). */
  workspaceId(): Promise<string | null>;
  /** Development builds only: where captured clipboard samples go; null refuses them. */
  clipboardSamples: ClipboardSampleStore | null;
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
      if (isMainOperation(name)) return handleMain(options, name, valid);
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

async function handleMain(
  options: BridgeOptions,
  op: MainOperationName,
  payload: unknown,
): Promise<BridgeResult<unknown>> {
  try {
    switch (op) {
      case 'recovery.save':
        options.recovery.save(payload as Payload<'recovery.save'>);
        return { ok: true, value: null };
      case 'recovery.list':
        return { ok: true, value: options.recovery.list() };
      case 'recovery.discard':
        options.recovery.discard((payload as Payload<'recovery.discard'>).pageId);
        return { ok: true, value: null };
      case 'uiState.load':
        return {
          ok: true,
          value: options.uiState.load((payload as Payload<'uiState.load'>).workspaceId),
        };
      case 'uiState.save': {
        const { workspaceId, session } = payload as Payload<'uiState.save'>;
        options.uiState.save(workspaceId, session);
        return { ok: true, value: null };
      }
      case 'clipboard.copyBlockLink': {
        const workspaceId = await options.workspaceId();
        if (!workspaceId) {
          return { ok: false, error: { code: 'not-found', message: 'No workspace is open.' } };
        }
        const link = formatBlockLink(
          workspaceId,
          (payload as Payload<'clipboard.copyBlockLink'>).blockId,
        );
        await clipboard.writeText(link);
        return { ok: true, value: { link } };
      }
      case 'deepLinks.ready':
        options.deepLinks.markReady();
        return { ok: true, value: null };
      case 'dev.saveClipboardSample': {
        if (!options.clipboardSamples) {
          return {
            ok: false,
            error: { code: 'invalid-request', message: 'Only development builds capture samples.' },
          };
        }
        const { sample } = payload as Payload<'dev.saveClipboardSample'>;
        return { ok: true, value: { path: options.clipboardSamples.save(sample) } };
      }
    }
  } catch (error) {
    console.error(`[main] ${op} failed`, error);
    return {
      ok: false,
      error: { code: 'internal', message: 'A file in the app profile could not be written.' },
    };
  }
}
