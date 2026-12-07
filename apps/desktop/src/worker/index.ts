// Data worker: owns the SQLite connection and answers named operations (ARCHITECTURE.md §4.1).
// SQLite calls are synchronous, so they run here and never block the main process.
import { parentPort, workerData } from 'node:worker_threads';
import { databaseInfo, openWorkspace, StoreError, type Workspace } from '@mynote/store';
import type {
  BridgeError,
  BridgeResult,
  OperationName,
  Operations,
  WorkerMessage,
  WorkerRequest,
} from '../shared/bridge';

export interface WorkerConfig {
  workspaceDir: string;
  migrationsFolder: string;
}

const port = parentPort;
if (!port) throw new Error('The data worker must run in a worker thread.');
const config = workerData as WorkerConfig;

let workspace: Workspace | null = null;
let openError: BridgeError | null = null;
try {
  workspace = openWorkspace({
    dir: config.workspaceDir,
    create: true,
    migrationsFolder: config.migrationsFolder,
  });
} catch (error) {
  openError = toBridgeError(error);
}

type Handler<K extends OperationName> = (
  ws: Workspace,
  payload: Operations[K]['payload'],
) => Operations[K]['result'];

const handlers: { [K in OperationName]: Handler<K> } = {
  ping: (ws) => ({ workspaceId: ws.workspaceId, database: databaseInfo(ws.sqlite) }),
};

function handle(op: OperationName, payload: unknown): BridgeResult<unknown> {
  if (!workspace) {
    return { ok: false, error: openError ?? { code: 'internal', message: 'No workspace.' } };
  }
  const handler = handlers[op] as Handler<OperationName> | undefined;
  if (!handler) {
    return { ok: false, error: { code: 'invalid-request', message: `Unknown operation ${op}.` } };
  }
  try {
    return { ok: true, value: handler(workspace, payload as never) };
  } catch (error) {
    return { ok: false, error: toBridgeError(error) };
  }
}

function toBridgeError(error: unknown): BridgeError {
  if (error instanceof StoreError) {
    if (error.cause) console.error(`[worker] ${error.code}`, error.cause);
    return { code: error.code, message: error.message };
  }
  console.error('[worker]', error);
  return { code: 'internal', message: 'Something went wrong in the data worker.' };
}

const send = (message: WorkerMessage) => port.postMessage(message);

port.on('message', (message: WorkerRequest) => {
  if (message.kind === 'shutdown') {
    workspace?.close();
    workspace = null;
    send({ kind: 'closed' });
    port.close();
    return;
  }
  send({ kind: 'response', id: message.id, result: handle(message.op, message.payload) });
});

send({ kind: 'ready' });
