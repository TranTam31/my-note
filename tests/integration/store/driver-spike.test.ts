/**
 * P1.6 gate: the encrypting SQLite driver and Drizzle do what the design needs
 * (ARCHITECTURE.md §4.3, §5.2). Results are recorded in PLAN.md under P1 Evidence.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyKey, databaseInfo, DATABASE_FILE, openWorkspace, rekey } from '@mynote/store';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';

const MARKER = 'Mật khẩu-marker-7f3a';
const TRIGGER_MIGRATIONS = join(import.meta.dirname, '../fixtures/trigger-migrations');

let dir: string;
let cleanup: () => void;

beforeEach(() => {
  ({ dir, cleanup } = makeTempDir());
});
afterEach(() => cleanup());

const fileContains = (path: string, text: string) =>
  existsSync(path) && readFileSync(path).includes(Buffer.from(text, 'utf8'));

function writeMarker(sqlite: Database.Database) {
  sqlite.exec('CREATE TABLE IF NOT EXISTS notes (body TEXT NOT NULL)');
  sqlite.prepare('INSERT INTO notes (body) VALUES (?)').run(MARKER);
}

function applyKeyCipher(sqlite: Database.Database) {
  sqlite.pragma("cipher = 'chacha20'");
}

function readMarker(path: string, key?: Buffer): string | undefined {
  const sqlite = new Database(path, { readonly: true, fileMustExist: true });
  try {
    if (key) applyKey(sqlite, key);
    return sqlite.prepare<[], { body: string }>('SELECT body FROM notes').get()?.body;
  } finally {
    sqlite.close();
  }
}

describe('driver', () => {
  it('reports SQLite, SQLite3 Multiple Ciphers and FTS5', () => {
    const sqlite = new Database(':memory:');
    const info = databaseInfo(sqlite);
    expect(info.sqliteVersion).toMatch(/^3\.\d+\.\d+$/);
    expect(info.cipherVersion).toMatch(/SQLite3 Multiple Ciphers/);
    expect(info.fts5).toBe(true);
    sqlite.close();
  });

  it('runs an FTS5 query with Vietnamese diacritics folded', () => {
    const sqlite = new Database(':memory:');
    sqlite.exec(
      "CREATE VIRTUAL TABLE t USING fts5(body, tokenize='unicode61 remove_diacritics 2')",
    );
    sqlite.prepare('INSERT INTO t (body) VALUES (?)').run('Tiếng Việt có dấu');
    const hits = sqlite.prepare("SELECT body FROM t WHERE t MATCH 'tieng viet'").all();
    expect(hits).toHaveLength(1);
    sqlite.close();
  });
});

describe('encrypted workspace', () => {
  const key = randomBytes(32);

  it('opens with its key and is unreadable without it', () => {
    const ws = openWorkspace({ dir, key, create: true, migrationsFolder: STORE_MIGRATIONS });
    writeMarker(ws.sqlite);
    ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');
    ws.close();

    const databasePath = join(dir, DATABASE_FILE);
    expect(fileContains(databasePath, MARKER)).toBe(false);
    expect(fileContains(databasePath, 'SQLite format 3')).toBe(false);

    expect(() => openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS })).toThrowError(
      expect.objectContaining({ code: 'not-a-workspace' }),
    );
    expect(() =>
      openWorkspace({ dir, key: randomBytes(32), migrationsFolder: STORE_MIGRATIONS }),
    ).toThrowError(expect.objectContaining({ code: 'wrong-key' }));

    const again = openWorkspace({ dir, key, migrationsFolder: STORE_MIGRATIONS });
    expect(again.sqlite.prepare('SELECT body FROM notes').pluck().get()).toBe(MARKER);
    again.close();
  });

  it('keeps the WAL file encrypted too', () => {
    const ws = openWorkspace({ dir, key, create: true, migrationsFolder: STORE_MIGRATIONS });
    expect(ws.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    ws.sqlite.pragma('wal_autocheckpoint = 0');
    writeMarker(ws.sqlite);
    const walPath = join(dir, `${DATABASE_FILE}-wal`);
    expect(existsSync(walPath)).toBe(true);
    expect(fileContains(walPath, MARKER)).toBe(false);
    ws.close();
  });

  it('runs FTS5 inside the encrypted file', () => {
    const ws = openWorkspace({ dir, key, create: true, migrationsFolder: STORE_MIGRATIONS });
    ws.sqlite.exec(
      "CREATE VIRTUAL TABLE f USING fts5(body, tokenize='unicode61 remove_diacritics 2')",
    );
    ws.sqlite.prepare('INSERT INTO f (body) VALUES (?)').run(MARKER);
    expect(ws.sqlite.prepare("SELECT count(*) FROM f WHERE f MATCH 'mat'").pluck().get()).toBe(1);
    ws.close();
  });

  it('VACUUM INTO writes a backup encrypted with the same key', () => {
    const ws = openWorkspace({ dir, key, create: true, migrationsFolder: STORE_MIGRATIONS });
    writeMarker(ws.sqlite);
    const backup = join(dir, 'backup.sqlite');
    ws.sqlite.prepare('VACUUM INTO ?').run(backup);
    ws.close();

    expect(fileContains(backup, MARKER)).toBe(false);
    expect(() => readMarker(backup)).toThrow();
    expect(readMarker(backup, key)).toBe(MARKER);
  });

  it('the online backup API refuses an encrypted source, so no plain copy can leak', async () => {
    const ws = openWorkspace({ dir, key, create: true, migrationsFolder: STORE_MIGRATIONS });
    try {
      writeMarker(ws.sqlite);
      const backup = join(dir, 'online.sqlite');
      // Recorded for P8/P9: backups of an encrypted workspace must use VACUUM INTO.
      await expect(ws.sqlite.backup(backup)).rejects.toThrow(/incompatible/);
      expect(fileContains(backup, MARKER)).toBe(false);
    } finally {
      ws.close();
    }
  });
});

describe('rekey', () => {
  it('raw rekey works in WAL mode', () => {
    const path = join(dir, 'wal.sqlite');
    const newKey = randomBytes(32);
    const sqlite = new Database(path);
    try {
      sqlite.pragma('journal_mode = WAL');
      writeMarker(sqlite);
      applyKeyCipher(sqlite);
      expect(sqlite.rekey(newKey)).toBe(0);
      expect(sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    } finally {
      sqlite.close();
    }
    expect(fileContains(path, MARKER)).toBe(false);
    expect(readMarker(path, newKey)).toBe(MARKER);
  });

  it('encrypts a plain WAL workspace, changes the key and decrypts it again', () => {
    const keyA = randomBytes(32);
    const keyB = randomBytes(32);
    const databasePath = join(dir, DATABASE_FILE);

    const plain = openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS });
    writeMarker(plain.sqlite);
    rekey(plain.sqlite, keyA);
    expect(plain.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    plain.close();
    expect(fileContains(databasePath, MARKER)).toBe(false);
    expect(readMarker(databasePath, keyA)).toBe(MARKER);

    const a = openWorkspace({ dir, key: keyA, migrationsFolder: STORE_MIGRATIONS });
    rekey(a.sqlite, keyB);
    a.close();
    expect(() => readMarker(databasePath, keyA)).toThrow();
    expect(readMarker(databasePath, keyB)).toBe(MARKER);

    const b = openWorkspace({ dir, key: keyB, migrationsFolder: STORE_MIGRATIONS });
    rekey(b.sqlite, null);
    b.close();
    expect(readMarker(databasePath)).toBe(MARKER);
    expect(fileContains(databasePath, 'SQLite format 3')).toBe(true);
  });
});

describe('Drizzle migrations', () => {
  it('applies a hand-written migration with multi-statement triggers intact', () => {
    const sqlite = new Database(join(dir, 'migrations.sqlite'));
    const db = drizzle({ client: sqlite });
    migrate(db, { migrationsFolder: TRIGGER_MIGRATIONS });
    migrate(db, { migrationsFolder: TRIGGER_MIGRATIONS }); // second run is a no-op

    sqlite.prepare('INSERT INTO items (id, title) VALUES (1, ?)').run('Ghi chú đầu tiên');
    const log = sqlite.prepare('SELECT kind FROM item_log ORDER BY rowid').pluck().all();
    expect(log).toEqual(['insert', 'audit']);
    const hits = sqlite.prepare("SELECT count(*) FROM items_fts WHERE items_fts MATCH 'ghi chu'");
    expect(hits.pluck().get()).toBe(1);
    sqlite.close();
  });

  it('the generated store migrations create the meta table', () => {
    const sqlite = new Database(':memory:');
    migrate(drizzle({ client: sqlite }), { migrationsFolder: STORE_MIGRATIONS });
    const tables = sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
      .pluck()
      .all();
    expect(tables).toEqual(['meta']);
    sqlite.close();
  });
});
