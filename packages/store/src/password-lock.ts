// Turning the password lock on and off, changing the password and the recovery key
// (ARCHITECTURE.md §4.3). The order of every step keeps the workspace readable if MyNote stops
// halfway: new copies are written and checked before old ones are removed, and the key file only
// takes its final name once the database is encrypted. `settlePasswordLock` finishes or undoes
// what an interrupted change left behind; `sweepAssetFiles` removes stale copies of files.
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';

import { ASSETS_FOLDER, assetFilePath, readAssetBytes, writeAssetFile } from './assets';
import { StoreError } from './errors';
import {
  createDataKey,
  createKeyFile,
  deriveWorkspaceKeys,
  KEYS_FILE,
  openKeyFile,
  readKeyFile,
  wrapDataKey,
  writeKeyFile,
  type ScryptParams,
  type Secret,
  type WorkspaceKeys,
} from './keys';
import { assets } from './schema';
import { applyKey, DATABASE_FILE, isPlainDatabase, rekey, type Workspace } from './workspace';

const PENDING_KEYS = `${KEYS_FILE}.pending`;

/** Where a long change stands, for the progress bar. */
export interface LockProgress {
  step: 'files' | 'database' | 'check' | 'cleanup';
  done: number;
  total: number;
}

export interface LockChangeOptions {
  onProgress?: (progress: LockProgress) => void;
  /** scrypt cost; tests pass a cheap one. */
  scrypt?: ScryptParams;
}

/** What a workspace folder is, before it is opened. */
export interface LockState {
  /** The database is encrypted: it needs the password (or recovery key) to open. */
  encrypted: boolean;
}

/**
 * Settles the folder's key files against its database, finishing or undoing an interrupted turn
 * on or off: a plain database never keeps a key file, and an encrypted one always has one.
 */
export function settlePasswordLock(dir: string): LockState {
  const final = join(dir, KEYS_FILE);
  const pending = join(dir, PENDING_KEYS);
  if (isPlainDatabase(dir)) {
    // Turning on stopped before the database was encrypted, or turning off after it was decrypted.
    rmSync(pending, { force: true });
    rmSync(final, { force: true });
    return { encrypted: false };
  }
  if (!existsSync(final) && existsSync(pending)) renameSync(pending, final);
  rmSync(pending, { force: true });
  if (!existsSync(final)) {
    throw new StoreError(
      'not-a-workspace',
      'The workspace database is encrypted or is not a MyNote database.',
    );
  }
  return { encrypted: true };
}

/** Unlocks a folder's keys with the password or the recovery key. */
export async function unlockKeys(dir: string, secret: Secret): Promise<WorkspaceKeys> {
  const file = readKeyFile(dir);
  if (!file) throw new StoreError('invalid-keys', 'The workspace has no key file.');
  const dataKey = await openKeyFile(file, secret);
  try {
    return deriveWorkspaceKeys(dataKey);
  } finally {
    dataKey.fill(0);
  }
}

/** The open workspace's key file, unwrapped with a secret and checked to be its key. */
async function openOwnKeys(ws: Workspace, secret: Secret) {
  if (!ws.keys) throw new StoreError('invalid-change', 'The password lock is off.');
  const file = readKeyFile(ws.dir);
  if (!file) throw new StoreError('invalid-keys', 'The workspace has no key file.');
  const dataKey = await openKeyFile(file, secret);
  if (file.keyId !== ws.keys.keyId) {
    dataKey.fill(0);
    throw new StoreError('invalid-keys', 'The key file does not belong to this workspace.');
  }
  return { file, dataKey };
}

/** True when the password opens the workspace's key file. */
export async function checkPassword(ws: Workspace, password: string): Promise<boolean> {
  try {
    (await openOwnKeys(ws, { password })).dataKey.fill(0);
    return true;
  } catch (error) {
    if (error instanceof StoreError && error.code === 'wrong-password') return false;
    throw error;
  }
}

/** Change password: the data key is wrapped again; nothing is re-encrypted. */
export async function changePassword(
  ws: Workspace,
  input: { current: Secret; next: string },
  options: LockChangeOptions = {},
): Promise<void> {
  const { file, dataKey } = await openOwnKeys(ws, input.current);
  try {
    const password = await wrapDataKey(dataKey, { password: input.next }, options.scrypt);
    writeKeyFile(ws.dir, { ...file, password });
  } finally {
    dataKey.fill(0);
  }
}

/** New recovery key: the old one stops working. */
export async function replaceRecoveryKey(
  ws: Workspace,
  input: { password: string; recoveryKey: string },
  options: LockChangeOptions = {},
): Promise<void> {
  const { file, dataKey } = await openOwnKeys(ws, { password: input.password });
  try {
    const recovery = await wrapDataKey(dataKey, { recoveryKey: input.recoveryKey }, options.scrypt);
    writeKeyFile(ws.dir, { ...file, recovery });
  } finally {
    dataKey.fill(0);
  }
}

function assetRows(ws: Workspace) {
  return ws.db.select({ sha256: assets.sha256, size: assets.size }).from(assets).all();
}

/**
 * Rewrites every asset file from one key (or none) to another, checking each copy. Old files are
 * kept. Files already missing or damaged are left as they are and counted.
 */
function convertAssetFiles(
  ws: Workspace,
  to: WorkspaceKeys | null,
  report: (done: number, total: number) => void,
): number {
  const rows = assetRows(ws);
  let skipped = 0;
  report(0, rows.length);
  rows.forEach((row, index) => {
    let bytes: Buffer;
    try {
      bytes = readAssetBytes(ws, row.sha256, row.size);
    } catch {
      skipped++;
      return;
    }
    writeAssetFile(ws.dir, bytes, row.sha256, row.size, to?.assets ?? null);
    bytes.fill(0);
    report(index + 1, rows.length);
  });
  return skipped;
}

/** Removes the copies a conversion left under the other key's names. */
function removeAssetCopies(ws: Workspace, of: WorkspaceKeys | null): void {
  for (const row of assetRows(ws)) {
    rmSync(assetFilePath(ws.dir, row.sha256, of?.assets ?? null), { force: true });
  }
}

/** A second connection to the database file must open (with the key, or without) and pass. */
function verifyDatabase(ws: Workspace, keys: WorkspaceKeys | null): void {
  const encrypted = !isPlainDatabase(ws.dir);
  if (encrypted !== (keys !== null)) {
    throw new StoreError('internal', 'The database was not converted.');
  }
  const check = new Database(join(ws.dir, DATABASE_FILE), { fileMustExist: true });
  try {
    if (keys) applyKey(check, keys.database);
    const result = check.prepare<[], { quick_check: string }>('PRAGMA quick_check').all();
    if (result.length !== 1 || result[0]!.quick_check !== 'ok') {
      throw new StoreError('internal', 'The converted database failed its check.');
    }
    const id = check
      .prepare<[], { value: string }>("SELECT value FROM meta WHERE key = 'workspace_id'")
      .get();
    if (id?.value !== ws.workspaceId) {
      throw new StoreError('internal', 'The converted database is not this workspace.');
    }
  } finally {
    check.close();
  }
}

/**
 * Turns the password lock on: the files are encrypted first (plain copies kept), then the key
 * file is written under a temporary name, then the database is encrypted in place, checked, and
 * only then the key file takes its name and the plain copies are removed.
 */
export async function enablePasswordLock(
  ws: Workspace,
  input: { password: string; recoveryKey: string },
  options: LockChangeOptions = {},
): Promise<{ skippedFiles: number }> {
  if (ws.keys) throw new StoreError('invalid-change', 'The password lock is already on.');
  const progress = options.onProgress ?? (() => {});
  const dataKey = createDataKey();
  const keyFile = await createKeyFile(dataKey, input, options.scrypt);
  const keys = deriveWorkspaceKeys(dataKey);
  dataKey.fill(0);

  let skippedFiles: number;
  let databaseEncrypted = false;
  try {
    skippedFiles = convertAssetFiles(ws, keys, (done, total) =>
      progress({ step: 'files', done, total }),
    );
    writeKeyFile(ws.dir, keyFile, PENDING_KEYS);
    progress({ step: 'database', done: 0, total: 1 });
    ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    rekey(ws.sqlite, keys.database);
    databaseEncrypted = true;
    ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    progress({ step: 'database', done: 1, total: 1 });
    progress({ step: 'check', done: 0, total: 1 });
    verifyDatabase(ws, keys);
    renameSync(join(ws.dir, PENDING_KEYS), join(ws.dir, KEYS_FILE));
    progress({ step: 'check', done: 1, total: 1 });
  } catch (error) {
    // Back to how it was: a plain database and plain files only.
    if (databaseEncrypted) {
      try {
        rekey(ws.sqlite, null);
        ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');
      } catch (undo) {
        console.error('[store] could not decrypt the database again', undo);
      }
    }
    if (isPlainDatabase(ws.dir)) {
      rmSync(join(ws.dir, PENDING_KEYS), { force: true });
      ws.keys = keys;
      removeAssetCopies(ws, keys);
      ws.keys = null;
    }
    throw error;
  }
  ws.keys = keys;
  progress({ step: 'cleanup', done: 0, total: 1 });
  removeAssetCopies(ws, null);
  progress({ step: 'cleanup', done: 1, total: 1 });
  return { skippedFiles };
}

/**
 * Turns the password lock off with the password: plain copies of the files first, then the
 * database is decrypted and checked, then the key file and the encrypted copies are removed.
 */
export async function disablePasswordLock(
  ws: Workspace,
  input: { password: string },
  options: LockChangeOptions = {},
): Promise<{ skippedFiles: number }> {
  const { dataKey } = await openOwnKeys(ws, { password: input.password });
  dataKey.fill(0);
  const keys = ws.keys!;
  const progress = options.onProgress ?? (() => {});
  const skippedFiles = convertAssetFiles(ws, null, (done, total) =>
    progress({ step: 'files', done, total }),
  );
  progress({ step: 'database', done: 0, total: 1 });
  ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  rekey(ws.sqlite, null);
  ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  progress({ step: 'database', done: 1, total: 1 });
  progress({ step: 'check', done: 0, total: 1 });
  try {
    verifyDatabase(ws, null);
  } catch (error) {
    rekey(ws.sqlite, keys.database);
    ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    ws.keys = null;
    removeAssetCopies(ws, null);
    ws.keys = keys;
    throw error;
  }
  rmSync(join(ws.dir, KEYS_FILE), { force: true });
  ws.keys = null;
  progress({ step: 'check', done: 1, total: 1 });
  progress({ step: 'cleanup', done: 0, total: 1 });
  removeAssetCopies(ws, keys);
  progress({ step: 'cleanup', done: 1, total: 1 });
  return { skippedFiles };
}

const ENCRYPTED_MAGIC = Buffer.from('MNE1');

function startsWithMagic(path: string): boolean {
  try {
    const fd = openSync(path, 'r');
    try {
      const head = Buffer.alloc(4);
      return readSync(fd, head, 0, 4, 0) === 4 && head.equals(ENCRYPTED_MAGIC);
    } finally {
      closeSync(fd);
    }
  } catch {
    return false; // Unreadable: left alone.
  }
}

/**
 * Removes what an interrupted turn on or off left in the asset folder: plain copies beside
 * encrypted files (lock on), or encrypted files no plain asset is named after (lock off).
 * Returns how many files were removed.
 */
export function sweepAssetFiles(ws: Workspace): number {
  let removed = 0;
  const rows = assetRows(ws);
  if (ws.keys) {
    for (const row of rows) {
      const plain = assetFilePath(ws.dir, row.sha256, null);
      if (!existsSync(plain)) continue;
      try {
        readAssetBytes(ws, row.sha256, row.size);
      } catch {
        continue; // The encrypted copy is not good; the plain one is all there is.
      }
      rmSync(plain, { force: true });
      removed++;
    }
    return removed;
  }
  const known = new Set(rows.map((r) => r.sha256));
  const root = join(ws.dir, ASSETS_FOLDER);
  if (!existsSync(root)) return 0;
  for (const folder of readdirSync(root)) {
    if (!/^[0-9a-f]{2}$/.test(folder)) continue;
    for (const name of readdirSync(join(root, folder))) {
      if (known.has(name)) continue;
      const path = join(root, folder, name);
      if (startsWithMagic(path)) {
        rmSync(path, { force: true });
        removed++;
      }
    }
  }
  return removed;
}
