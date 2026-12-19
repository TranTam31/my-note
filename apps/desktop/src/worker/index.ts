// Data worker: owns the SQLite connection and answers named operations (ARCHITECTURE.md §4.1).
// SQLite calls are synchronous, so they run here and never block the main process.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import {
  ArchiveError,
  openArchive,
  writeArchive,
  CsvError,
  FolderSourceError,
  HtmlLimitError,
  openFileSource,
  openFilesSource,
  openFolderSource,
  openZip,
  planCsvImport,
  planMarkdownImport,
  planNotionImport,
  previewCsv,
  readCsv,
  readNotionExportFacts,
  zipExportSource,
  ZipError,
  type ImportPlan,
} from '@mynote/import/files';
import {
  addRecord,
  assetFilePath,
  changePassword,
  checkPassword,
  createRecoveryKey,
  disablePasswordLock,
  enablePasswordLock,
  inspectBackup,
  isRecoveryKey,
  readAssetBytes,
  readKeyFile,
  replaceRecoveryKey,
  settlePasswordLock,
  sweepAssetFiles,
  unlockKeys,
  collectWorkspaceRows,
  addSite,
  listSites,
  moveSite,
  removeSite,
  updateSite,
  restoreWorkspace,
  restoreBackup,
  writeBackup,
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
  moveBlocks,
  openWorkspace,
  pagePath,
  purgeBlocks,
  purgeExpired,
  queryDatabase,
  repairFromNotionExport,
  resolveTargets,
  searchBlocks,
  restoreBlock,
  findBareLinks,
  findJournal,
  setUpWeek,
  setUpStudy,
  studyOverview,
  collectTerm,
  updateTerm,
  termsForPage,
  loadTerm,
  listTerms,
  removeTermFromPage,
  deleteTerm,
  restoreTerm,
  findStudy,
  setWeekTitle,
  listTopics,
  createTopic,
  updateTopic,
  moveTopic,
  deleteTopic,
  dayChanges,
  editedPagesBetween,
  monthView,
  topicView,
  yearView,
  previewJournalConversion,
  convertJournal,
  mentionBareLinks,
  StoreError,
  trashBlock,
  turnIntoPage,
  updateDatabase,
  updatePage,
  updateRecord,
  writeImport,
  type Workspace,
  type WorkspaceKeys,
} from '@mynote/store';
import type {
  ArchiveSummary,
  CsvChoices,
  CsvPreview,
  InternalOperationName,
  InternalOperations,
  BridgeError,
  BridgeResult,
  ImportResult,
  NotionRepairResult,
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

const LOCKED: BridgeError = { code: 'locked', message: 'The workspace is locked.' };

let workspace: Workspace | null = null;
let openError: BridgeError | null = null;
/** The workspace is encrypted (§4.3): it opens only with its keys. */
let encrypted = false;
let missingAssets = 0;

/** Opens the workspace (with its keys when encrypted) and does the work due at every open. */
function openNow(keys: WorkspaceKeys | null): void {
  const ws = openWorkspace({
    dir: config.workspaceDir,
    create: true,
    migrationsFolder: config.migrationsFolder,
    keys,
  });
  workspace = ws;
  openError = null;
  // Ordinary blocks deleted more than 30 days ago are purged (§6.6).
  try {
    purgeExpired(ws.db);
  } catch (error) {
    console.error('[worker] purging old deleted blocks failed', error);
  }
  // Copies an interrupted turn on or off of the lock left behind (§4.3).
  try {
    const swept = sweepAssetFiles(ws);
    if (swept > 0) console.warn(`[worker] removed ${swept} stale asset files`);
  } catch (error) {
    console.error('[worker] sweeping asset files failed', error);
  }
  // Asset files missing from the folder are reported once, at open (§6.9).
  try {
    missingAssets = missingAssetFiles(ws).length;
    if (missingAssets > 0) console.warn(`[worker] ${missingAssets} asset files are missing`);
  } catch (error) {
    console.error('[worker] checking asset files failed', error);
  }
}

try {
  encrypted = settlePasswordLock(config.workspaceDir).encrypted;
  if (encrypted) openError = LOCKED;
  else openNow(null);
} catch (error) {
  openError = toBridgeError(error);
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
    journalId: journalOf(ws),
    ...studyIdOf(ws),
    pages: listChildPages(ws.db, ws.rootId),
    missingAssets,
  }),
  'blocks.loadTree': (ws, { rootId }) => loadTree(ws.db, rootId),
  'blocks.applyChanges': (ws, request) => applyChanges(ws.db, request),
  'blocks.move': (ws, input) => moveBlock(ws.db, input),
  'blocks.moveMany': (ws, input) => moveBlocks(ws.db, input),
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
  'search.query': (ws, { query, limit, options }) =>
    searchBlocks(ws.sqlite, query, {
      ...(limit === undefined ? {} : { limit }),
      ...(options ? { match: options } : {}),
    }),
  'links.findBare': (ws, { rootId }) =>
    findBareLinks(ws.db, rootId === undefined ? {} : { rootId }),
  'links.mention': (ws, { previews, rootId }) =>
    mentionBareLinks(ws.db, previews, rootId === undefined ? {} : { rootId }),
  'sites.list': (ws) => listSites(ws.db),
  'sites.add': (ws, { url, title, icon, iconAssetId }) =>
    addSite(ws.db, {
      url,
      title,
      iconAssetId: icon
        ? storeAssetBytes(ws, { bytes: icon, source: 'site' }).id
        : (iconAssetId ?? null),
    }),
  'sites.update': (ws, { id, url, title, icon }) =>
    updateSite(ws.db, {
      id,
      ...(url === undefined ? {} : { url }),
      ...(title === undefined ? {} : { title }),
      ...(icon === undefined
        ? {}
        : { iconAssetId: icon ? storeAssetBytes(ws, { bytes: icon, source: 'site' }).id : null }),
    }),
  'sites.remove': (ws, { id }) => {
    removeSite(ws.db, id);
    return null;
  },
  'sites.move': (ws, input) => moveSite(ws.db, input),
  'journal.setUpWeek': (ws, input) => setUpWeek(ws.db, input),
  'study.get': (ws) => studyOverview(ws.db),
  'study.setUp': (ws) => ({ studyId: setUpStudy(ws.db).study.id }),
  'terms.collect': (ws, input) => collectTerm(ws.db, input),
  'terms.update': (ws, input) => updateTerm(ws.db, input),
  'terms.forPage': (ws, { pageId }) => termsForPage(ws.db, pageId),
  'terms.get': (ws, { id }) => loadTerm(ws.db, id),
  'terms.list': (ws) => listTerms(ws.db),
  'terms.removeFromPage': (ws, input) => removeTermFromPage(ws.db, input),
  'terms.delete': (ws, input) => deleteTerm(ws.db, input),
  'terms.restore': (ws, input) => restoreTerm(ws.db, input),
  'journal.setWeekTitle': (ws, input) => setWeekTitle(ws.db, input),
  'journal.editedPages': (ws, input) => editedPagesBetween(ws.db, input),
  'history.dayChanges': (ws, input) => dayChanges(ws.db, input),
  'journal.month': (ws, input) => monthView(ws.db, input),
  'journal.year': (ws, input) => yearView(ws.db, input),
  'journal.convertPreview': (ws, input) => previewJournalConversion(ws.db, input),
  'journal.convert': (ws, input) => convertJournal(ws.db, input),
  'topics.view': (ws, input) => topicView(ws.db, input),
  'topics.list': (ws) => listTopics(ws.db),
  'topics.create': (ws, input) => createTopic(ws.db, input),
  'topics.update': (ws, input) => updateTopic(ws.db, input),
  'topics.move': (ws, input) =>
    moveTopic(ws.db, { id: input.id, parentId: input.parentId ?? undefined, before: input.before }),
  'topics.delete': (ws, input) => deleteTopic(ws.db, input),
  'trash.list': (ws) => listTrash(ws.db),
  'trash.purge': (ws, input) => purgeBlocks(ws.db, input),
  'assets.add': (ws, input) => storeAssetBytes(ws, input),
  'assets.describe': (ws, { ids }) => describeAssets(ws.db, ids),
};

function studyIdOf(ws: Workspace): { studyId?: string } {
  const studyId = findStudy(ws.db);
  return studyId ? { studyId } : {};
}

function journalOf(ws: Workspace): string {
  const journalId = findJournal(ws.db);
  if (!journalId) throw new StoreError('not-found', 'This workspace has no Journal.');
  return journalId;
}

type InternalHandler<K extends InternalOperationName> = (
  ws: Workspace,
  payload: InternalOperations[K]['payload'],
) => InternalOperations[K]['result'] | Promise<InternalOperations[K]['result']>;

/**
 * Notion export → workspace (§11.2): the ZIP is read in pieces, attachments are stored as assets
 * as the pages that use them are converted, then everything is written in one transaction.
 */
async function importNotionExport(
  ws: Workspace,
  input: { path: string; name: string },
): Promise<ImportResult> {
  let source;
  try {
    source = await openFileSource(input.path);
  } catch (error) {
    throw new StoreError('not-found', 'The file could not be read.', { cause: error });
  }
  try {
    const zip = await openZip(source);
    const runId = randomUUID();
    const plan = await planNotionImport(zipExportSource(zip), {
      runId,
      storeAsset: (bytes) => storeAssetBytes(ws, { bytes, source: 'import' }).id,
    });
    if (plan.roots.length === 0) {
      throw new ImportFileError(
        'no-pages',
        'The file has no Notion pages. Choose the ZIP that Notion’s Export (HTML) makes.',
      );
    }
    return writePlan(ws, runId, 'notion-html', input.name, plan);
  } finally {
    await source.close();
  }
}

/**
 * Repair from a Notion export (PLAN.md P11.10): the export an earlier import read, read again for
 * the inline equations it stored as code and the image widths it dropped; one transaction.
 */
async function repairNotionExport(
  ws: Workspace,
  input: { path: string },
): Promise<NotionRepairResult> {
  let source;
  try {
    source = await openFileSource(input.path);
  } catch (error) {
    throw new StoreError('not-found', 'The file could not be read.', { cause: error });
  }
  try {
    const facts = await readNotionExportFacts(zipExportSource(await openZip(source)));
    if (facts.pages === 0) {
      throw new ImportFileError(
        'no-pages',
        'The file has no Notion pages. Choose the ZIP that Notion’s Export (HTML) makes.',
      );
    }
    const repaired = repairFromNotionExport(ws.db, facts.blocks);
    return { pages: facts.pages, skipped: facts.skipped, ...repaired };
  } finally {
    await source.close();
  }
}

/** Writes a plan at the end of the workspace's top level, in one transaction. */
function writePlan(
  ws: Workspace,
  runId: string,
  source: string,
  name: string,
  plan: ImportPlan,
): ImportResult {
  const written = writeImport(ws.db, {
    runId,
    source,
    name: name.slice(0, 1_000),
    parentId: ws.rootId,
    roots: plan.roots,
    origins: plan.origins,
    report: plan.report,
  });
  return { runId, rootIds: written.rootIds, report: plan.report, change: written.change };
}

const storeImportAsset = (ws: Workspace) => (bytes: Uint8Array) =>
  storeAssetBytes(ws, { bytes, source: 'import' }).id;

/** Markdown (§11.2): a folder, one ZIP, or files chosen together; pages nest by folder. */
async function importMarkdown(
  ws: Workspace,
  input: { paths: string[]; kind: 'files' | 'folder' | 'zip'; name: string },
): Promise<ImportResult> {
  const runId = randomUUID();
  const title = input.name.replace(/\.zip$/i, '') || 'Markdown import';
  const options = { runId, title, storeAsset: storeImportAsset(ws) };
  let plan: ImportPlan;
  if (input.kind === 'zip') {
    let file;
    try {
      file = await openFileSource(input.paths[0]!);
    } catch (error) {
      throw new StoreError('not-found', 'The file could not be read.', { cause: error });
    }
    try {
      plan = await planMarkdownImport(zipExportSource(await openZip(file)), options);
    } finally {
      await file.close();
    }
  } else {
    const source =
      input.kind === 'folder'
        ? await openFolderSource(input.paths[0]!)
        : openFilesSource(input.paths);
    plan = await planMarkdownImport(source, options);
    if (source.truncated) {
      plan.report.issues.push({
        code: 'file-skipped',
        message: 'The folder has too many files; only the first 20,000 were looked at.',
        count: 1,
        examples: [],
      });
    }
  }
  if (plan.roots.length === 0) {
    throw new ImportFileError(
      'no-pages',
      input.kind === 'folder'
        ? 'The folder has no Markdown files (.md).'
        : 'There are no Markdown files (.md) to import.',
    );
  }
  return writePlan(ws, runId, 'markdown', input.name, plan);
}

async function readCsvFile(path: string) {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(path));
  } catch (error) {
    throw new StoreError('not-found', 'The file could not be read.', { cause: error });
  }
  return readCsv(bytes);
}

/** Live pages in archive rows: what a person counts. */
function summary(rows: {
  blocks: { type: string; deletedAt: number | null }[];
  assets: unknown[];
}): ArchiveSummary {
  return {
    pages: rows.blocks.filter((b) => b.type === 'page' && b.deletedAt === null).length,
    blocks: rows.blocks.length,
    assets: rows.assets.length,
  };
}

/** Export everything (§11.3): one snapshot of every row, then the files it names. */
async function writeWorkspaceArchive(
  ws: Workspace,
  input: { path: string; app: string },
): Promise<ArchiveSummary> {
  const rows = collectWorkspaceRows(ws.db);
  const sizes = new Map(rows.assets.map((a) => [a.sha256, a.size]));
  await writeArchive(input.path, rows, {
    app: input.app,
    // Plain bytes, decrypted when the workspace is encrypted; the writer checks the hash again.
    readAsset: (sha256) => {
      const size = sizes.get(sha256);
      if (size === undefined) return Promise.reject(new Error('Unknown asset.'));
      try {
        return Promise.resolve(new Uint8Array(readAssetBytes(ws, sha256, size)));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  });
  return summary(rows);
}

/**
 * The keys an encrypted backup opens with: this workspace's own when the backup shares its data
 * key (then the new workspace keeps this workspace's current key file, so today's password opens
 * it), else the backup's, unlocked with `password`. Null for a plain backup.
 */
async function backupUnlock(ws: Workspace, source: string, password: string | undefined) {
  const { keyFile } = await inspectBackup(source);
  if (!keyFile) return null;
  if (ws.keys && keyFile.keyId === ws.keys.keyId) {
    const own = readKeyFile(ws.dir);
    if (own) return { keys: ws.keys, keyFile: own };
  }
  if (password === undefined) {
    throw new StoreError('locked', 'The backup is encrypted: its password is needed.');
  }
  try {
    return { keys: await unlockKeys(source, { password }), keyFile };
  } catch (error) {
    // The recovery key opens a backup too.
    if (error instanceof StoreError && error.code === 'wrong-password' && isRecoveryKey(password)) {
      return { keys: await unlockKeys(source, { recoveryKey: password }), keyFile };
    }
    throw error;
  }
}

/** Sends progress of a long lock change to the main process, which passes it to the window. */
const reportProgress = (progress: { step: string; done: number; total: number }) =>
  send({ kind: 'progress', progress: progress as WorkerProgress });
type WorkerProgress = Extract<WorkerMessage, { kind: 'progress' }>['progress'];

/** Open an archive as a new workspace (§11.3): checked whole, then built in the empty folder. */
async function restoreArchive(
  ws: Workspace,
  input: { path: string; dir: string; knownWorkspaceIds: string[] },
): Promise<ArchiveSummary & { workspaceId: string; newWorkspaceId: boolean }> {
  let source;
  try {
    source = await openFileSource(input.path);
  } catch (error) {
    throw new StoreError('not-found', 'The file could not be read.', { cause: error });
  }
  try {
    const archive = await openArchive(await openZip(source));
    // Another copy of a workspace this device knows gets its own ID (§11.3).
    const known = [ws.workspaceId, ...input.knownWorkspaceIds];
    const renamed = known.includes(archive.rows.meta.workspace_id ?? '');
    const restored = await restoreWorkspace({
      dir: input.dir,
      migrationsFolder: config.migrationsFolder,
      rows: archive.rows,
      readAsset: archive.readAsset,
      ...(renamed ? { newWorkspaceId: randomUUID() } : {}),
    });
    return {
      ...summary(archive.rows),
      workspaceId: restored.workspaceId,
      newWorkspaceId: renamed,
    };
  } finally {
    await source.close();
  }
}

/** CSV, step 1: the columns and first rows, for the dialog. */
async function csvPreview(input: { path: string }): Promise<CsvPreview> {
  return previewCsv(await readCsvFile(input.path));
}

/** CSV, step 2: a page holding a database, one record per row, with the person's types. */
async function importCsvFile(
  ws: Workspace,
  input: { path: string; name: string; choices: CsvChoices },
): Promise<ImportResult> {
  const table = await readCsvFile(input.path);
  if (input.choices.titleColumn >= table.columns.length) {
    throw new ImportFileError('changed', 'The file changed since it was chosen. Choose it again.');
  }
  const runId = randomUUID();
  const plan = planCsvImport(table, { runId, name: input.name, choices: input.choices });
  return writePlan(ws, runId, 'csv', input.name, plan);
}

/** A chosen file that is not a usable export; the message is shown as is. */
class ImportFileError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Lock operations that need no open workspace (it is closed while locked). */
type FreeLockOp = 'lock.status' | 'lock.unlock' | 'lock.lock' | 'lock.newRecoveryKey';

/** Operations the main process calls for itself (asset protocol, file dialog, previews). */
const internalHandlers: { [K in Exclude<InternalOperationName, FreeLockOp>]: InternalHandler<K> } =
  {
    'import.notionExport': (ws, input) => importNotionExport(ws, input),
    'import.notionRepairExport': (ws, input) => repairNotionExport(ws, input),
    'import.markdownFiles': (ws, input) => importMarkdown(ws, input),
    'import.csvPreview': (_ws, input) => csvPreview(input),
    'import.csvFile': (ws, input) => importCsvFile(ws, input),
    'archive.write': (ws, input) => writeWorkspaceArchive(ws, input),
    'archive.restore': (ws, input) => restoreArchive(ws, input),
    'backup.write': (ws, input) => writeBackup(ws, input),
    'backup.restoreFolder': async (ws, input) =>
      restoreBackup({
        source: input.source,
        dir: input.dir,
        migrationsFolder: config.migrationsFolder,
        knownWorkspaceIds: [ws.workspaceId, ...input.knownWorkspaceIds],
        unlock: (await backupUnlock(ws, input.source, input.password)) ?? undefined,
      }),
    'backup.inspect': async (ws, input) => {
      const { keyFile } = await inspectBackup(input.source);
      if (!keyFile) return { encrypted: false, opens: true };
      try {
        await backupUnlock(ws, input.source, input.password);
        return { encrypted: true, opens: true };
      } catch (error) {
        if (
          error instanceof StoreError &&
          (error.code === 'locked' || error.code === 'wrong-password')
        ) {
          return { encrypted: true, opens: false };
        }
        throw error;
      }
    },
    'assets.import': (ws, input) => importAssetFile(ws, input),
    'assets.store': (ws, input) => storeAssetBytes(ws, input),
    'assets.locate': (ws, { id }) => {
      const asset = getAsset(ws.db, id);
      if (!asset) return null;
      return {
        path: assetFilePath(ws.dir, asset.sha256, ws.keys?.assets),
        mediaType: asset.mediaType,
        size: asset.size,
        encrypted: ws.keys !== null,
      };
    },
    'assets.read': (ws, { id }) => {
      const asset = getAsset(ws.db, id);
      if (!asset) return null;
      return {
        bytes: new Uint8Array(readAssetBytes(ws, asset.sha256, asset.size)),
        mediaType: asset.mediaType,
        size: asset.size,
      };
    },
    'lock.enable': async (ws, input) => {
      const result = await enablePasswordLock(ws, input, { onProgress: reportProgress });
      encrypted = true;
      return { ...result, recoveryFilesKey: new Uint8Array(ws.keys!.recoveryFiles) };
    },
    'lock.disable': async (ws, input) => {
      const result = await disablePasswordLock(ws, input, { onProgress: reportProgress });
      encrypted = false;
      return result;
    },
    'lock.change': async (ws, input) => {
      await changePassword(ws, input);
      return null;
    },
    'lock.check': (ws, { password }) => checkPassword(ws, password),
    'lock.setRecoveryKey': async (ws, input) => {
      await replaceRecoveryKey(ws, input);
      return null;
    },
  };

/** Lock operations answered whether or not the workspace is open (it is closed while locked). */
const lockHandlers: {
  [K in FreeLockOp]: (
    payload: InternalOperations[K]['payload'],
  ) => InternalOperations[K]['result'] | Promise<InternalOperations[K]['result']>;
} = {
  'lock.status': () => ({ encrypted, unlocked: workspace !== null }),
  'lock.newRecoveryKey': () => createRecoveryKey(),
  'lock.unlock': async ({ secret }) => {
    if (workspace) {
      return {
        recoveryFilesKey: workspace.keys ? new Uint8Array(workspace.keys.recoveryFiles) : null,
      };
    }
    if (!encrypted) throw new StoreError('invalid-change', 'The workspace is not locked.');
    const keys = await unlockKeys(config.workspaceDir, secret);
    openNow(keys);
    return { recoveryFilesKey: new Uint8Array(keys.recoveryFiles) };
  },
  'lock.lock': () => {
    if (!encrypted || !workspace) return null;
    try {
      workspace.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    } finally {
      workspace.close();
      workspace = null;
      openError = LOCKED;
    }
    return null;
  },
};

async function handle(
  op: WorkerOperationName | InternalOperationName,
  payload: unknown,
): Promise<BridgeResult<unknown>> {
  if (Object.hasOwn(lockHandlers, op)) {
    try {
      const handler = lockHandlers[op as keyof typeof lockHandlers] as (p: never) => unknown;
      return { ok: true, value: await handler(payload as never) };
    } catch (error) {
      return { ok: false, error: toBridgeError(error) };
    }
  }
  if (!workspace) {
    return { ok: false, error: openError ?? { code: 'internal', message: 'No workspace.' } };
  }
  const handler = (
    Object.hasOwn(internalHandlers, op)
      ? internalHandlers[op as Exclude<InternalOperationName, FreeLockOp>]
      : handlers[op as WorkerOperationName]
  ) as Handler<WorkerOperationName> | undefined;
  if (!handler) {
    return { ok: false, error: { code: 'invalid-request', message: `Unknown operation ${op}.` } };
  }
  try {
    // Most handlers answer synchronously; imports read files and answer later.
    return { ok: true, value: await handler(workspace, payload as never) };
  } catch (error) {
    return { ok: false, error: toBridgeError(error) };
  }
}

function toBridgeError(error: unknown): BridgeError {
  if (error instanceof ZipError) {
    return { code: 'invalid-file', message: zipMessage(error) };
  }
  if (error instanceof ImportFileError) return { code: 'invalid-file', message: error.message };
  if (error instanceof HtmlLimitError) return { code: 'invalid-file', message: error.message };
  if (error instanceof CsvError) return { code: 'invalid-file', message: error.message };
  if (error instanceof ArchiveError) return { code: 'invalid-file', message: error.message };
  if (error instanceof FolderSourceError) {
    return {
      code: error.code === 'not-found' ? 'not-found' : 'invalid-file',
      message: error.message,
    };
  }
  if (error instanceof StoreError) {
    // A wrong password is an answer, not a failure.
    if (error.code === 'wrong-password') return { code: error.code, message: error.message };
    if (error.cause) console.error(`[worker] ${error.code}`, error.cause);
    else if (error.code === 'invalid-change' || error.code === 'batch-conflict') {
      console.error(`[worker] ${error.code}: ${error.message}`);
    }
    return { code: error.code, message: error.message };
  }
  console.error('[worker]', error);
  return { code: 'internal', message: 'Something went wrong in the data worker.' };
}

/** What a refused archive means for the person who chose it. */
function zipMessage(error: ZipError): string {
  switch (error.code) {
    case 'not-zip':
      return 'The file is not a ZIP archive.';
    case 'encrypted':
      return 'The archive is password-protected, so it cannot be read.';
    case 'too-large':
    case 'too-many-entries':
    case 'ratio':
      return `The archive is too large to import safely (${error.message})`;
    case 'unsafe-name':
    case 'duplicate-name':
    case 'overlap':
      return `The archive was refused because it could be harmful (${error.message})`;
    default:
      return `The archive is damaged (${error.message})`;
  }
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
  void handle(message.op, message.payload).then((result) =>
    send({ kind: 'response', id: message.id, result }),
  );
});

send({ kind: 'ready' });
