// Data worker: owns the SQLite connection and answers named operations (ARCHITECTURE.md §4.1).
// SQLite calls are synchronous, so they run here and never block the main process.
import { parentPort, workerData } from 'node:worker_threads';
import {
  addRecord,
  applyChanges,
  createDatabase,
  createPage,
  databaseInfo,
  duplicatePage,
  getRecord,
  listAllPages,
  listBacklinks,
  listChildPages,
  listTrash,
  loadTree,
  locateBlock,
  moveBlock,
  openWorkspace,
  pagePath,
  purgeBlocks,
  purgeExpired,
  queryDatabase,
  resolveTargets,
  restoreBlock,
  StoreError,
  trashBlock,
  turnIntoPage,
  updateDatabase,
  updatePage,
  updateRecord,
  type Workspace,
} from '@mynote/store';
import type {
  BridgeError,
  BridgeResult,
  Operations,
  WorkerMessage,
  WorkerOperationName,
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
// Ordinary blocks deleted more than 30 days ago are purged at start (§6.6).
if (workspace) {
  try {
    purgeExpired(workspace.db);
  } catch (error) {
    console.error('[worker] purging old deleted blocks failed', error);
  }
}

type Handler<K extends WorkerOperationName> = (
  ws: Workspace,
  payload: Operations[K]['payload'],
) => Operations[K]['result'];

const handlers: { [K in WorkerOperationName]: Handler<K> } = {
  ping: (ws) => ({ workspaceId: ws.workspaceId, database: databaseInfo(ws.sqlite) }),
  'workspace.info': (ws) => ({
    workspaceId: ws.workspaceId,
    rootId: ws.rootId,
    pages: listChildPages(ws.db, ws.rootId),
  }),
  'blocks.loadTree': (ws, { rootId }) => loadTree(ws.db, rootId),
  'blocks.applyChanges': (ws, request) => applyChanges(ws.db, request),
  'blocks.move': (ws, input) => moveBlock(ws.db, input),
  'blocks.trash': (ws, input) => trashBlock(ws.db, input),
  'blocks.restore': (ws, input) => restoreBlock(ws.db, input),
  'blocks.turnIntoPage': (ws, input) => turnIntoPage(ws.db, input),
  'blocks.resolve': (ws, { ids }) => resolveTargets(ws.db, ids),
  'blocks.locate': (ws, { id }) => locateBlock(ws.db, id),
  'pages.children': (ws, { parentId }) => listChildPages(ws.db, parentId),
  'pages.all': (ws) => listAllPages(ws.db, ws.rootId),
  'pages.create': (ws, input) => createPage(ws.db, input),
  'pages.update': (ws, input) => updatePage(ws.db, input),
  'pages.duplicate': (ws, input) => {
    const { page, change } = duplicatePage(ws.db, input);
    return { page, change };
  },
  'pages.path': (ws, { id }) => pagePath(ws.db, id),
  'databases.create': (ws, input) => createDatabase(ws.db, input),
  'databases.update': (ws, input) => updateDatabase(ws.db, input),
  'databases.query': (ws, input) => queryDatabase(ws.db, input),
  'records.add': (ws, input) => addRecord(ws.db, input),
  'records.update': (ws, input) => updateRecord(ws.db, input),
  'records.get': (ws, input) => getRecord(ws.db, input),
  'pages.backlinks': (ws, { id }) => listBacklinks(ws.db, id),
  'trash.list': (ws) => listTrash(ws.db),
  'trash.purge': (ws, input) => purgeBlocks(ws.db, input),
};

function handle(op: WorkerOperationName, payload: unknown): BridgeResult<unknown> {
  if (!workspace) {
    return { ok: false, error: openError ?? { code: 'internal', message: 'No workspace.' } };
  }
  const handler = handlers[op] as Handler<WorkerOperationName> | undefined;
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
    else if (error.code === 'invalid-change' || error.code === 'batch-conflict') {
      console.error(`[worker] ${error.code}: ${error.message}`);
    }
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
