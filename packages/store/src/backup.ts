// Backup and restore (ARCHITECTURE.md §11.4). A backup is a folder: a consistent copy of the
// database made with `VACUUM INTO` while the workspace stays open (the online backup API refuses
// an encrypted source, §4.3), the asset files it names, and `backup.json`, written last, with the
// size and SHA-256 of every file. A restore checks all of that, copies it into a new empty folder,
// opens it once (migrating an older copy) and runs the workspace check. The open workspace is
// never touched, and a failed restore leaves the chosen folder as it was found. A backup of an
// encrypted workspace (§4.3) stays encrypted: the database copy keeps its key, the files keep
// their encryption and keyed names, and the key file comes along, so the backup opens with the
// same password or recovery key.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { copyFile, open, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { blockTypes, type Registry } from '@mynote/model';
import Database from 'better-sqlite3-multiple-ciphers';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { z } from 'zod';
import {
  assetFilePath,
  assetRelativePath,
  readAssetBytes,
  writeAssetFile,
  writeStoredFile,
} from './assets';
import { isEmptyFolder, leaveFolderAsFound } from './archive';
import { checkWorkspace } from './check';
import { StoreError } from './errors';
import { KEYS_FILE, readKeyFile, writeKeyFile, type KeyFile, type WorkspaceKeys } from './keys';
import { acquireWriterLock } from './lock';
import { applyKey, DATABASE_FILE, openWorkspace, type Workspace } from './workspace';

export const BACKUP_FILE = 'backup.json';
export const BACKUP_FORMAT = 'mynote-backup';
export const BACKUP_VERSION = 1;

const SHA256 = /^[0-9a-f]{64}$/;
const ASSET_PATH = /^assets\/([0-9a-f]{2})\/([0-9a-f]{64})$/;

const fileSchema = z.object({
  path: z.string().max(200),
  size: z.number().int().nonnegative(),
  sha256: z.string().regex(SHA256),
});

const manifestSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().positive(),
  app: z.string().max(200),
  createdAt: z.number().int().nonnegative(),
  workspaceId: z.string().min(1).max(100),
  /** The newest migration the database has (drizzle's `created_at`), and how many. */
  schema: z.object({ latest: z.number().nonnegative(), migrations: z.number().int() }),
  counts: z.object({
    blocks: z.number().int().nonnegative(),
    pages: z.number().int().nonnegative(),
    assets: z.number().int().nonnegative(),
  }),
  files: z.array(fileSchema).max(1_000_000),
  /** The workspace was encrypted: so are the database copy and the files, and `mynote.keys.json` is listed. */
  encrypted: z.boolean().optional(),
});

export type BackupManifest = z.infer<typeof manifestSchema>;

export interface BackupSummary {
  pages: number;
  blocks: number;
  assets: number;
}

export interface BackupWritten extends BackupSummary {
  /** The backup folder. */
  dir: string;
  /** Stored files that were missing or damaged in the workspace, so not in the backup. */
  missingAssets: number;
}

const backupError = (message: string, cause?: unknown) =>
  new StoreError('invalid-backup', message, cause === undefined ? undefined : { cause });

const pad = (n: number) => String(n).padStart(2, '0');

/** `MyNote backup 2026-12-08 15-30`, in local time, with ` (2)` and so on when taken. */
function freeBackupName(parent: string, now: Date): string {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}-${pad(now.getMinutes())}`;
  const base = `MyNote backup ${stamp}`;
  const taken = (name: string) =>
    existsSync(join(parent, name)) || existsSync(join(parent, `${name}.partial`));
  if (!taken(base)) return base;
  for (let n = 2; ; n++) if (!taken(`${base} (${n})`)) return `${base} (${n})`;
}

/** SHA-256 and size of a file, read in pieces. */
async function hashFile(path: string): Promise<{ sha256: string; size: number }> {
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(path, { highWaterMark: 1024 * 1024 })) {
    hash.update(chunk as Buffer);
    size += (chunk as Buffer).length;
  }
  return { sha256: hash.digest('hex'), size };
}

/** What a database copy holds, read straight from it. */
function describeCopy(sqlite: Database.Database) {
  const one = <T>(sql: string) => sqlite.prepare<[], T>(sql).get();
  const workspaceId = one<{ value: string }>(
    "SELECT value FROM meta WHERE key = 'workspace_id'",
  )?.value;
  const migrations = one<{ n: number; latest: number | null }>(
    'SELECT count(*) AS n, max(created_at) AS latest FROM __drizzle_migrations',
  );
  return {
    workspaceId,
    schema: { latest: Number(migrations?.latest ?? 0), migrations: migrations?.n ?? 0 },
    counts: {
      blocks: one<{ n: number }>('SELECT count(*) AS n FROM blocks')?.n ?? 0,
      pages:
        one<{ n: number }>(
          "SELECT count(*) AS n FROM blocks WHERE type = 'page' AND deleted_at IS NULL",
        )?.n ?? 0,
      assets: one<{ n: number }>('SELECT count(*) AS n FROM assets')?.n ?? 0,
    },
    assets: sqlite
      .prepare<[], { sha256: string; size: number }>('SELECT sha256, size FROM assets')
      .all(),
  };
}

function integrityProblem(sqlite: Database.Database): string | null {
  const rows = sqlite.prepare<[], { integrity_check: string }>('PRAGMA integrity_check').all();
  if (rows.length !== 1 || rows[0]!.integrity_check !== 'ok') {
    return rows[0]?.integrity_check ?? 'unknown';
  }
  const broken = sqlite.prepare('PRAGMA foreign_key_check').all();
  return broken.length > 0 ? 'a block refers to one that is missing' : null;
}

async function writeJsonDurably(path: string, value: unknown): Promise<void> {
  const handle = await open(path, 'w');
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Backs the open workspace up into a new folder inside `parent`. The database copy is one
 * snapshot; asset files never change once written, so copying them afterwards is safe. Written
 * to `<name>.partial` and renamed when `backup.json` is in place.
 */
export async function writeBackup(
  ws: Workspace,
  options: { parent: string; app: string; now?: Date },
): Promise<BackupWritten> {
  const now = options.now ?? new Date();
  const name = freeBackupName(options.parent, now);
  const dir = join(options.parent, name);
  const partial = `${dir}.partial`;
  const keys = ws.keys;
  mkdirSync(partial, { recursive: true });
  try {
    const databasePath = join(partial, DATABASE_FILE);
    // Encrypted with the workspace's key when it has one (P1.6).
    ws.sqlite.prepare('VACUUM INTO ?').run(databasePath);
    // One file with no journal beside it; a restore switches it back to WAL when it opens.
    const copy = new Database(databasePath);
    let described: ReturnType<typeof describeCopy>;
    try {
      if (keys) applyKey(copy, keys.database);
      copy.pragma('journal_mode = DELETE');
      const problem = integrityProblem(copy);
      if (problem) throw backupError(`The backup copy failed its check: ${problem}`);
      described = describeCopy(copy);
    } finally {
      copy.close();
    }

    const files: BackupManifest['files'] = [
      { path: DATABASE_FILE, ...(await hashFile(databasePath)) },
    ];
    if (keys) {
      const keyFile = readKeyFile(ws.dir);
      if (!keyFile) throw backupError('The workspace’s key file is missing.');
      writeKeyFile(partial, keyFile);
      files.push({ path: KEYS_FILE, ...(await hashFile(join(partial, KEYS_FILE))) });
    }
    const copied = { dir: partial, db: ws.db, keys };
    let missingAssets = 0;
    for (const asset of described.assets) {
      const source = assetFilePath(ws.dir, asset.sha256, keys?.assets);
      const relative = assetRelativePath(asset.sha256, keys?.assets);
      const target = join(partial, relative);
      try {
        mkdirSync(dirname(target), { recursive: true });
        await copyFile(source, target);
      } catch {
        missingAssets++;
        continue;
      }
      // A damaged file is left out rather than kept under a name it does not match.
      try {
        readAssetBytes(copied, asset.sha256, asset.size).fill(0);
      } catch {
        rmSync(target, { force: true });
        missingAssets++;
        continue;
      }
      files.push({ path: relative, ...(await hashFile(target)) });
    }

    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      app: options.app,
      createdAt: now.getTime(),
      workspaceId: described.workspaceId ?? ws.workspaceId,
      schema: described.schema,
      counts: described.counts,
      files,
      ...(keys ? { encrypted: true } : {}),
    };
    await writeJsonDurably(join(partial, BACKUP_FILE), manifest);
    renameSync(partial, dir);
    return { dir, ...described.counts, missingAssets };
  } catch (error) {
    rmSync(partial, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    throw error;
  }
}

/** Reads and checks `backup.json`: its shape, its version and that every path is one we write. */
export async function readBackupManifest(source: string): Promise<BackupManifest> {
  let text: string;
  try {
    text = await readFile(join(source, BACKUP_FILE), 'utf8');
  } catch {
    throw backupError('The folder is not a MyNote backup (it has no backup.json).');
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw backupError('The backup’s backup.json is damaged.', error);
  }
  const format = (json as { format?: unknown } | null)?.format;
  if (format !== BACKUP_FORMAT) throw backupError('The folder is not a MyNote backup.');
  const version = (json as { version?: unknown }).version;
  if (typeof version === 'number' && version > BACKUP_VERSION) {
    throw backupError(
      'The backup was made by a newer version of MyNote. Update MyNote to open it.',
    );
  }
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) throw backupError('The backup’s backup.json is not valid.');
  const manifest = parsed.data;
  const encrypted = manifest.encrypted === true;
  const paths = new Set<string>();
  let databases = 0;
  for (const file of manifest.files) {
    if (paths.has(file.path)) throw backupError('The backup lists a file twice.');
    paths.add(file.path);
    if (file.path === DATABASE_FILE) {
      databases++;
      continue;
    }
    if (file.path === KEYS_FILE && encrypted) continue;
    const match = ASSET_PATH.exec(file.path);
    // Encrypted files are named by a keyed hash, so only plain names can be checked here.
    if (!match || !match[2]!.startsWith(match[1]!) || (!encrypted && match[2] !== file.sha256)) {
      throw backupError('The backup lists a file MyNote does not write.');
    }
  }
  if (databases !== 1) throw backupError('The backup has no database.');
  if (encrypted && !paths.has(KEYS_FILE)) throw backupError('The backup has no key file.');
  return manifest;
}

/** What a restore of this backup needs: nothing, or (encrypted) its key file to unlock. */
export async function inspectBackup(
  source: string,
): Promise<{ manifest: BackupManifest; keyFile: KeyFile | null }> {
  const manifest = await readBackupManifest(source);
  if (!manifest.encrypted) return { manifest, keyFile: null };
  try {
    const keyFile = readKeyFile(source);
    if (!keyFile) throw backupError('The backup has no key file.');
    return { manifest, keyFile };
  } catch (error) {
    if (error instanceof StoreError && error.code === 'invalid-backup') throw error;
    throw backupError('The backup’s key file is damaged.', error);
  }
}

export interface RestoreBackupInput {
  /** The backup folder (the one holding `backup.json`). */
  source: string;
  /** The new workspace's folder: missing or empty. */
  dir: string;
  migrationsFolder: string;
  /**
   * Workspace IDs already known on this device. A copy whose ID is one of them gets a new ID,
   * so the two never share tabs or links.
   */
  knownWorkspaceIds?: readonly string[];
  /**
   * An encrypted backup's keys, and the key file the new workspace keeps: the backup's own, or
   * the open workspace's when both share the data key (so the current password opens it).
   */
  unlock?: { keys: WorkspaceKeys; keyFile: KeyFile } | undefined;
  registry?: Registry;
}

export interface BackupRestored extends BackupSummary {
  workspaceId: string;
  /** The copy got a new workspace ID (its own was already known here). */
  newWorkspaceId: boolean;
}

/** Restores a backup into a new folder (§11.4), checking every file before it is used. */
export async function restoreBackup(input: RestoreBackupInput): Promise<BackupRestored> {
  const { source, dir } = input;
  const manifest = await readBackupManifest(source);
  const unlock = manifest.encrypted ? input.unlock : undefined;
  if (manifest.encrypted && !unlock) {
    throw new StoreError('locked', 'The backup is encrypted: its password is needed.');
  }
  if (!isEmptyFolder(dir)) {
    throw new StoreError('invalid-change', 'Choose an empty folder for the new workspace.');
  }
  // Every listed file must be there with its size, before anything is written.
  for (const file of manifest.files) {
    const found = await stat(join(source, file.path)).catch(() => null);
    if (!found?.isFile()) throw backupError(`The backup is missing ${file.path}.`);
    if (found.size !== file.size) throw backupError(`${file.path} in the backup was changed.`);
  }

  const created = !existsSync(dir);
  mkdirSync(dir, { recursive: true });
  let lock: ReturnType<typeof acquireWriterLock> | null = acquireWriterLock(dir);
  let workspace: Workspace | null = null;
  try {
    for (const file of manifest.files) {
      const from = join(source, file.path);
      if (file.path === DATABASE_FILE) {
        const target = join(dir, DATABASE_FILE);
        await copyFile(from, target);
        const copied = await hashFile(target);
        if (copied.sha256 !== file.sha256 || copied.size !== file.size) {
          throw backupError(`${DATABASE_FILE} in the backup does not match its checksum.`);
        }
      } else if (unlock) {
        // Kept encrypted, byte for byte; whether each file opens is checked after opening.
        const bytes = new Uint8Array(await readFile(from));
        const sha256 = createHash('sha256').update(bytes).digest('hex');
        if (sha256 !== file.sha256 || bytes.byteLength !== file.size) {
          throw backupError(`${file.path} in the backup does not match its checksum.`);
        }
        if (file.path !== KEYS_FILE) writeStoredFile(dir, file.path, bytes);
      } else {
        const bytes = new Uint8Array(await readFile(from));
        try {
          writeAssetFile(dir, bytes, file.sha256, file.size);
        } catch (error) {
          throw backupError(`${file.path} in the backup does not match its checksum.`, error);
        }
      }
    }

    // The copy as it came: SQLite's own check, the schema it was made with, and its identity.
    const latestKnown = Math.max(
      0,
      ...readMigrationFiles({ migrationsFolder: input.migrationsFolder }).map(
        (m) => m.folderMillis,
      ),
    );
    if (unlock) writeKeyFile(dir, unlock.keyFile);
    let raw: Database.Database | null = null;
    try {
      raw = new Database(join(dir, DATABASE_FILE), { fileMustExist: true });
      if (unlock) applyKey(raw, unlock.keys.database);
      const problem = integrityProblem(raw);
      if (problem) throw backupError(`The backup’s database is damaged: ${problem}`);
      const described = describeCopy(raw);
      if (described.schema.latest > latestKnown) {
        throw backupError(
          'The backup was made by a newer version of MyNote. Update MyNote to open it.',
        );
      }
      if (described.workspaceId !== manifest.workspaceId) {
        throw backupError('The backup’s database does not belong to its backup.json.');
      }
      if (
        described.counts.blocks !== manifest.counts.blocks ||
        described.counts.assets !== manifest.counts.assets
      ) {
        throw backupError('The backup’s database does not match its backup.json.');
      }
    } catch (error) {
      if (error instanceof StoreError) throw error;
      if ((error as { code?: string }).code === 'SQLITE_NOTADB' && unlock) {
        throw backupError('The backup’s database does not open with its key.', error);
      }
      throw backupError('The backup’s database could not be read.', error);
    } finally {
      raw?.close();
    }

    lock.release();
    lock = null;
    // Opening it once migrates an older copy, refreshes search text and empties asset staging.
    workspace = openWorkspace({
      dir,
      migrationsFolder: input.migrationsFolder,
      keys: unlock?.keys,
    });
    const problems = checkWorkspace(workspace.db, workspace.sqlite, input.registry ?? blockTypes);
    if (problems.length > 0) {
      throw backupError(`The backup does not make a valid workspace: ${problems[0]!.message}`);
    }
    if (unlock) {
      for (const asset of describeCopy(workspace.sqlite).assets) {
        try {
          readAssetBytes(workspace, asset.sha256, asset.size).fill(0);
        } catch (error) {
          throw backupError('A stored file in the backup does not open with its key.', error);
        }
      }
    }
    let workspaceId = workspace.workspaceId;
    const renamed = (input.knownWorkspaceIds ?? []).includes(workspaceId);
    if (renamed) {
      workspaceId = randomUUID();
      workspace.sqlite
        .prepare("UPDATE meta SET value = ? WHERE key = 'workspace_id'")
        .run(workspaceId);
    }
    const counts = describeCopy(workspace.sqlite).counts;
    workspace.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    workspace.close();
    workspace = null;
    return { workspaceId, newWorkspaceId: renamed, ...counts };
  } catch (error) {
    workspace?.close();
    lock?.release();
    leaveFolderAsFound(dir, created);
    if (error instanceof StoreError) throw error;
    throw backupError('The backup could not be restored.', error);
  }
}
