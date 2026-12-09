import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { eq } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { cleanAssetStaging } from './assets';
import { ensureWorkspaceContent } from './blocks';
import { StoreError } from './errors';
import type { WorkspaceKeys } from './keys';
import { refreshSearchText } from './search';
import { acquireWriterLock, type WriterLock } from './lock';
import { upgradeFallbackBlocks } from './upgrades';
import * as schema from './schema';

export const DATABASE_FILE = 'mynote.sqlite';

/** Cipher used when a workspace is encrypted (ARCHITECTURE.md §4.3). Set before every key operation. */
const CIPHER = 'chacha20';

export type SqliteConnection = Database.Database;
export type WorkspaceDb = BetterSQLite3Database<typeof schema>;

export interface OpenWorkspaceOptions {
  /** Workspace folder. Created when `create` is true and it does not exist. */
  dir: string;
  /** Keys of an encrypted workspace, derived from its data key (§4.3). Omit for a plain one. */
  keys?: WorkspaceKeys | null | undefined;
  /** A raw database key, without asset keys (driver tests). `keys` wins when both are given. */
  key?: Buffer | undefined;
  /** Open for reading only: no lock, no migrations, no writes (ARCHITECTURE.md §4.1). */
  readonly?: boolean | undefined;
  /** Create the folder and database when missing. Ignored when `readonly`. */
  create?: boolean | undefined;
  /** Folder of drizzle-kit migrations. Required unless `readonly`. */
  migrationsFolder?: string | undefined;
}

export interface Workspace {
  readonly dir: string;
  readonly databasePath: string;
  readonly readonly: boolean;
  readonly sqlite: SqliteConnection;
  readonly db: WorkspaceDb;
  /** Workspace ID from `meta`, created with the workspace. */
  readonly workspaceId: string;
  /** The workspace root block; top-level pages are its children (§6.5). */
  readonly rootId: string;
  /**
   * Keys while an encrypted workspace is open; null for a plain one. Changed only by turning the
   * password lock on or off (`lock.ts`).
   */
  keys: WorkspaceKeys | null;
  close(): void;
}

/**
 * Opens a workspace folder: takes the writer lock, opens the database (with the key when given),
 * sets the durability pragmas, applies pending migrations and initializes `meta` on first open.
 */
export function openWorkspace(options: OpenWorkspaceOptions): Workspace {
  const readonly = options.readonly === true;
  const databasePath = join(options.dir, DATABASE_FILE);

  if (!existsSync(databasePath)) {
    if (readonly || options.create !== true) {
      throw new StoreError('workspace-missing', `No workspace database in ${options.dir}.`);
    }
    mkdirSync(options.dir, { recursive: true });
  }
  const migrationsFolder = options.migrationsFolder;
  if (!readonly && !migrationsFolder) {
    throw new Error('openWorkspace: migrationsFolder is required when writing.');
  }

  const lock: WriterLock | null = readonly ? null : acquireWriterLock(options.dir);
  let sqlite: SqliteConnection | null = null;
  try {
    sqlite = new Database(databasePath, readonly ? { readonly: true, fileMustExist: true } : {});
    const databaseKey = options.keys?.database ?? options.key;
    if (databaseKey) applyKey(sqlite, databaseKey);
    verifyReadable(sqlite, databaseKey !== undefined);

    if (!readonly) {
      sqlite.pragma('journal_mode = WAL');
      sqlite.pragma('synchronous = FULL');
    }
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');

    const db = drizzle({ client: sqlite, schema });
    if (migrationsFolder && !readonly) {
      try {
        migrate(db, { migrationsFolder });
      } catch (error) {
        throw new StoreError('migration-failed', 'The workspace could not be upgraded.', {
          cause: error,
        });
      }
    }
    // What an interrupted asset write left behind is removed (§6.9).
    if (!readonly) cleanAssetStaging(options.dir);
    // Search text written by an older version is brought up to date, once (§6.2).
    if (!readonly) refreshSearchText(db, sqlite);
    // Boxes of types MyNote has since learned to edit become those types, once (§7.4).
    if (!readonly) upgradeFallbackBlocks(sqlite);
    const workspaceId = readOrCreateWorkspaceId(db, readonly);
    const rootId = readonly
      ? readRootId(db)
      : db.transaction((tx) => ensureWorkspaceContent(tx)).rootId;

    const connection = sqlite;
    let closed = false;
    return {
      dir: options.dir,
      databasePath,
      readonly,
      sqlite: connection,
      db,
      workspaceId,
      rootId,
      keys: options.keys ?? null,
      close() {
        if (closed) return;
        closed = true;
        try {
          connection.close();
        } finally {
          lock?.release();
        }
      },
    };
  } catch (error) {
    sqlite?.close();
    lock?.release();
    throw error;
  }
}

/** Sets the cipher and the key on a freshly opened connection. */
export function applyKey(sqlite: SqliteConnection, key: Buffer): void {
  sqlite.pragma(`cipher = '${CIPHER}'`);
  sqlite.key(key);
}

/**
 * Encrypts a plain database, changes the key of an encrypted one, or (with `null`) decrypts it.
 * Works in WAL mode (confirmed by the P1.6 spike with SQLite3 Multiple Ciphers 2.7.1).
 */
export function rekey(sqlite: SqliteConnection, newKey: Buffer | null): void {
  sqlite.pragma(`cipher = '${CIPHER}'`);
  sqlite.rekey(newKey ?? Buffer.alloc(0));
}

/** True when the database file opens without a key (a plain workspace, or no database yet). */
export function isPlainDatabase(dir: string): boolean {
  const path = join(dir, DATABASE_FILE);
  if (!existsSync(path)) return true;
  const sqlite = new Database(path, { readonly: true, fileMustExist: true });
  try {
    sqlite.prepare('SELECT count(*) FROM sqlite_master').get();
    return true;
  } catch (error) {
    if ((error as { code?: string }).code === 'SQLITE_NOTADB') return false;
    throw error;
  } finally {
    sqlite.close();
  }
}

/** Facts about the open database, reported by the worker's `ping`. */
export interface DatabaseInfo {
  sqliteVersion: string;
  cipherVersion: string;
  journalMode: string;
  fts5: boolean;
}

export function databaseInfo(sqlite: SqliteConnection): DatabaseInfo {
  const row = sqlite
    .prepare<[], { sqlite: string; cipher: string }>(
      'SELECT sqlite_version() AS sqlite, sqlite3mc_version() AS cipher',
    )
    .get();
  const fts5 = sqlite
    .prepare<[], { n: number }>(
      "SELECT count(*) AS n FROM pragma_compile_options WHERE compile_options = 'ENABLE_FTS5'",
    )
    .get();
  return {
    sqliteVersion: row?.sqlite ?? 'unknown',
    cipherVersion: row?.cipher ?? 'unknown',
    journalMode: String(sqlite.pragma('journal_mode', { simple: true })),
    fts5: (fts5?.n ?? 0) > 0,
  };
}

function verifyReadable(sqlite: SqliteConnection, keyed: boolean): void {
  try {
    sqlite.prepare('SELECT count(*) FROM sqlite_master').get();
  } catch (error) {
    if ((error as { code?: string }).code === 'SQLITE_NOTADB') {
      throw keyed
        ? new StoreError('wrong-key', 'The password does not open this workspace.', {
            cause: error,
          })
        : new StoreError(
            'not-a-workspace',
            'The workspace database is encrypted or is not a MyNote database.',
            { cause: error },
          );
    }
    throw error;
  }
}

function readRootId(db: WorkspaceDb): string {
  const row = db.select().from(schema.meta).where(eq(schema.meta.key, 'root_block_id')).get();
  if (!row) throw new StoreError('not-a-workspace', 'The database has no workspace root.');
  return row.value;
}

function readOrCreateWorkspaceId(db: WorkspaceDb, readonly: boolean): string {
  const existing = db.select().from(schema.meta).where(eq(schema.meta.key, 'workspace_id')).get();
  if (existing) return existing.value;
  if (readonly) {
    throw new StoreError('not-a-workspace', 'The database has no workspace ID.');
  }
  const workspaceId = randomUUID();
  db.insert(schema.meta)
    .values([
      { key: 'workspace_id', value: workspaceId },
      { key: 'created_at', value: String(Date.now()) },
    ])
    .run();
  return workspaceId;
}
