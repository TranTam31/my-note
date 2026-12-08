// Data worker: owns the SQLite connection and answers named operations (ARCHITECTURE.md §4.1).
// SQLite calls are synchronous, so they run here and never block the main process.
import { parentPort, workerData } from 'node:worker_threads';
import {
  addRecord,
  assetFilePath,
  describeAssets,
  getAsset,
  importAssetFile,
  missingAssetFiles,
  storeAssetBytes,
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
  searchBlocks,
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
  InternalOperationName,
  InternalOperations,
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
// Asset files missing from the folder are reported once, at open (§6.9).
let missingAssets = 0;
if (workspace) {
  try {
    missingAssets = missingAssetFiles(workspace).length;
    if (missingAssets > 0) console.warn(`[worker] ${missingAssets} asset files are missing`);
  } catch (error) {
    console.error('[worker] checking asset files failed', error);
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
    missingAssets,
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
  'search.query': (ws, { query, limit }) =>
    searchBlocks(ws.sqlite, query, limit === undefined ? {} : { limit }),
  'trash.list': (ws) => listTrash(ws.db),
  'trash.purge': (ws, input) => purgeBlocks(ws.db, input),
  'assets.add': (ws, input) => storeAssetBytes(ws, input),
  'assets.describe': (ws, { ids }) => describeAssets(ws.db, ids),
};

type InternalHandler<K extends InternalOperationName> = (
  ws: Workspace,
  payload: InternalOperations[K]['payload'],
) => InternalOperations[K]['result'];

/** Operations the main process calls for itself (asset protocol, file dialog, previews). */
const internalHandlers: { [K in InternalOperationName]: InternalHandler<K> } = {
  'assets.import': (ws, input) => importAssetFile(ws, input),
  'assets.store': (ws, input) => storeAssetBytes(ws, input),
  'assets.locate': (ws, { id }) => {
    const asset = getAsset(ws.db, id);
    if (!asset) return null;
    return {
      path: assetFilePath(ws.dir, asset.sha256),
      mediaType: asset.mediaType,
      size: asset.size,
    };
  },
};

function handle(
  op: WorkerOperationName | InternalOperationName,
  payload: unknown,
): BridgeResult<unknown> {
  if (!workspace) {
    return { ok: false, error: openError ?? { code: 'internal', message: 'No workspace.' } };
  }
  const handler = (
    Object.hasOwn(internalHandlers, op)
      ? internalHandlers[op as InternalOperationName]
      : handlers[op as WorkerOperationName]
  ) as Handler<WorkerOperationName> | undefined;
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
