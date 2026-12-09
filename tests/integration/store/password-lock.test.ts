// The password lock on disk (ARCHITECTURE.md §4.3, PLAN.md P9): turning it on encrypts the
// database and every stored file, so neither SQLite nor a byte search reads the notes; the
// password and the recovery key open it; changing the password is instant; turning it off gives
// back a plain workspace with the same content. Interrupted changes are settled at open.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  assetFilePath,
  changePassword,
  checkPassword,
  checkWorkspace,
  createRecoveryKey,
  DATABASE_FILE,
  disablePasswordLock,
  enablePasswordLock,
  importAssetFile,
  isPlainDatabase,
  KEYS_FILE,
  openWorkspace,
  readAssetBytes,
  readKeyFile,
  replaceRecoveryKey,
  restoreBackup,
  searchBlocks,
  settlePasswordLock,
  StoreError,
  storeAssetBytes,
  sweepAssetFiles,
  unlockKeys,
  writeBackup,
  type ScryptParams,
  type Workspace,
  type WorkspaceKeys,
} from '@mynote/store';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';
import { openTestWorkspace, paragraph } from '../../helpers/workspace';

const FAST: ScryptParams = { N: 2 ** 10, r: 8, p: 1 };
const PASSWORD = 'Mật khẩu thử 2026';
const SECRET_TEXT = 'Ghi chú bí mật về hợp đồng';
const FILE_TEXT = 'nội dung tệp đính kèm riêng tư ';

function tempDir(): string {
  const { dir, cleanup } = makeTempDir('mynote-test-lock-');
  onTestFinished(cleanup);
  return dir;
}

/** A workspace with text and a stored file, still open. */
function seeded() {
  // Tests close and reopen the folder, so they run the workspace check themselves.
  const test = openTestWorkspace({ check: false });
  test.apply([paragraph(randomUUID(), test.pageId, SECRET_TEXT)]);
  const asset = storeAssetBytes(test.ws, {
    bytes: new TextEncoder().encode(FILE_TEXT.repeat(40)),
    source: 'paste',
  });
  return { ...test, asset };
}

const rows = (ws: Workspace) => ({
  blocks: ws.sqlite.prepare('SELECT * FROM blocks ORDER BY seq').all(),
  assets: ws.sqlite.prepare('SELECT * FROM assets ORDER BY id').all(),
  links: ws.sqlite.prepare('SELECT * FROM block_links ORDER BY source_id, target_id').all(),
  meta: ws.sqlite.prepare('SELECT * FROM meta ORDER BY key').all(),
});

/** Every file in a folder, recursively. */
function allFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** True when a known text appears in any file, in UTF-8 or UTF-16 (FTS keeps both forms out). */
function textOnDisk(dir: string, text: string): boolean {
  const needles = [Buffer.from(text, 'utf8'), Buffer.from(text, 'utf16le')];
  return allFiles(dir).some((file) => {
    const bytes = readFileSync(file);
    return needles.some((needle) => bytes.includes(needle));
  });
}

function reopen(dir: string, keys: WorkspaceKeys | null): Workspace {
  const ws = openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS, keys });
  onTestFinished(() => ws.close());
  return ws;
}

async function enable(ws: Workspace, recoveryKey = createRecoveryKey()) {
  await enablePasswordLock(ws, { password: PASSWORD, recoveryKey }, { scrypt: FAST });
  return recoveryKey;
}

describe('turning the lock on', () => {
  it('leaves nothing readable on disk, and the password opens it again', async () => {
    const { ws, dir, asset } = seeded();
    const before = rows(ws);
    expect(textOnDisk(dir, SECRET_TEXT)).toBe(true);
    const progress: string[] = [];
    await enablePasswordLock(
      ws,
      { password: PASSWORD, recoveryKey: createRecoveryKey() },
      { scrypt: FAST, onProgress: (p) => progress.push(p.step) },
    );
    expect(progress).toEqual(expect.arrayContaining(['files', 'database', 'check', 'cleanup']));
    // Still usable while open, and the check passes on the encrypted connection.
    expect(searchBlocks(ws.sqlite, 'hợp đồng').length).toBeGreaterThan(0);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
    ws.sqlite.pragma('wal_checkpoint(TRUNCATE)');

    // A plain SQLite connection cannot read it; no file holds the text or the file's content.
    expect(isPlainDatabase(dir)).toBe(false);
    const plain = new Database(join(dir, DATABASE_FILE), { readonly: true });
    expect(() => plain.prepare('SELECT * FROM blocks').all()).toThrow(/not a database/);
    plain.close();
    expect(textOnDisk(dir, SECRET_TEXT)).toBe(false);
    expect(textOnDisk(dir, 'hợp đồng')).toBe(false);
    expect(textOnDisk(dir, FILE_TEXT)).toBe(false);
    // The file is stored under its keyed name only; the plain-hash name is gone.
    expect(existsSync(assetFilePath(dir, asset.sha256))).toBe(false);
    expect(existsSync(assetFilePath(dir, asset.sha256, ws.keys!.assets))).toBe(true);
    expect(readFileSync(join(dir, KEYS_FILE), 'utf8')).not.toContain(PASSWORD);

    // Closed and opened with the password: the same rows and the same file.
    ws.close();
    expect(settlePasswordLock(dir)).toEqual({ encrypted: true });
    const keys = await unlockKeys(dir, { password: PASSWORD });
    const again = reopen(dir, keys);
    expect(rows(again)).toEqual(before);
    expect(readAssetBytes(again, asset.sha256, asset.size).toString()).toBe(FILE_TEXT.repeat(40));
    expect(searchBlocks(again.sqlite, 'bí mật').length).toBeGreaterThan(0);
    expect(checkWorkspace(again.db, again.sqlite)).toEqual([]);
  });

  it('refuses a wrong password; the recovery key opens it', async () => {
    const { ws, dir } = seeded();
    const recoveryKey = await enable(ws);
    ws.close();
    await expect(unlockKeys(dir, { password: 'not it at all' })).rejects.toMatchObject({
      code: 'wrong-password',
    });
    // Opening without keys says it is encrypted, not that it is broken.
    expect(() => openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS })).toThrow(StoreError);
    const keys = await unlockKeys(dir, { recoveryKey: recoveryKey.toLowerCase() });
    expect(rows(reopen(dir, keys)).blocks.length).toBeGreaterThan(0);
  });

  it('stores new files encrypted and still stores identical bytes once', async () => {
    const { ws, dir } = seeded();
    await enable(ws);
    const bytes = new TextEncoder().encode('một tệp mới sau khi khóa '.repeat(30));
    const first = storeAssetBytes(ws, { bytes, source: 'paste' });
    const second = storeAssetBytes(ws, { bytes, source: 'drop' });
    expect(second.id).toBe(first.id);
    const source = join(tempDir(), 'chosen.txt');
    writeFileSync(source, bytes);
    expect(importAssetFile(ws, { path: source, source: 'file' }).id).toBe(first.id);
    expect(textOnDisk(dir, 'một tệp mới')).toBe(false);
    expect(readAssetBytes(ws, first.sha256, first.size).equals(Buffer.from(bytes))).toBe(true);
    // A damaged encrypted file is reported, never served.
    const path = assetFilePath(dir, first.sha256, ws.keys!.assets);
    const damaged = readFileSync(path);
    damaged[damaged.length - 1] = damaged[damaged.length - 1]! ^ 1;
    writeFileSync(path, damaged);
    expect(() => readAssetBytes(ws, first.sha256, first.size)).toThrow(/damaged/);
  });
});

describe('changing the password and the recovery key', () => {
  it('changes the password at once; the old one stops working and the data is not rewritten', async () => {
    const { ws, dir } = seeded();
    const recoveryKey = await enable(ws);
    const databaseBefore = readFileSync(join(dir, DATABASE_FILE));
    await changePassword(ws, { current: { password: PASSWORD }, next: 'new password 99' });
    expect(await checkPassword(ws, PASSWORD)).toBe(false);
    expect(await checkPassword(ws, 'new password 99')).toBe(true);
    await expect(
      changePassword(ws, { current: { password: PASSWORD }, next: 'whatever123' }),
    ).rejects.toMatchObject({ code: 'wrong-password' });
    expect(readFileSync(join(dir, DATABASE_FILE)).equals(databaseBefore)).toBe(true);
    ws.close();
    await expect(unlockKeys(dir, { password: PASSWORD })).rejects.toMatchObject({
      code: 'wrong-password',
    });
    expect((await unlockKeys(dir, { password: 'new password 99' })).keyId).toBe(
      readKeyFile(dir)!.keyId,
    );
    // The recovery key keeps working, and can set a new password.
    const keys = await unlockKeys(dir, { recoveryKey });
    const again = reopen(dir, keys);
    await changePassword(again, { current: { recoveryKey }, next: 'third password' });
    expect(await checkPassword(again, 'third password')).toBe(true);
  });

  it('replaces the recovery key; the old one stops working', async () => {
    const { ws, dir } = seeded();
    const oldKey = await enable(ws);
    const newKey = createRecoveryKey();
    await expect(
      replaceRecoveryKey(ws, { password: 'wrong one', recoveryKey: newKey }),
    ).rejects.toMatchObject({ code: 'wrong-password' });
    await replaceRecoveryKey(ws, { password: PASSWORD, recoveryKey: newKey }, { scrypt: FAST });
    ws.close();
    await expect(unlockKeys(dir, { recoveryKey: oldKey })).rejects.toMatchObject({
      code: 'wrong-password',
    });
    await expect(unlockKeys(dir, { recoveryKey: newKey })).resolves.toBeTruthy();
  });
});

describe('turning the lock off', () => {
  it('needs the password and gives back a plain workspace with the same content', async () => {
    const { ws, dir, asset } = seeded();
    const before = rows(ws);
    await enable(ws);
    await expect(disablePasswordLock(ws, { password: 'nope nope' })).rejects.toMatchObject({
      code: 'wrong-password',
    });
    await disablePasswordLock(ws, { password: PASSWORD });
    expect(ws.keys).toBeNull();
    expect(existsSync(join(dir, KEYS_FILE))).toBe(false);
    expect(isPlainDatabase(dir)).toBe(true);
    // Plain names and plain bytes again; no encrypted copy left.
    expect(readFileSync(assetFilePath(dir, asset.sha256)).toString()).toBe(FILE_TEXT.repeat(40));
    const assetFiles = allFiles(join(dir, 'assets')).filter((f) => !f.includes('.staging'));
    expect(assetFiles).toHaveLength(1);
    ws.close();
    const again = reopen(dir, null);
    expect(rows(again)).toEqual(before);
    expect(checkWorkspace(again.db, again.sqlite)).toEqual([]);
  });
});

describe('interrupted changes', () => {
  it('drops a key file a plain database does not use', async () => {
    const { ws, dir } = seeded();
    await enable(ws);
    const keyFile = readFileSync(join(dir, KEYS_FILE));
    await disablePasswordLock(ws, { password: PASSWORD });
    ws.close();
    // As if turning it off stopped after decrypting the database, before removing the key file.
    writeFileSync(join(dir, KEYS_FILE), keyFile);
    writeFileSync(join(dir, `${KEYS_FILE}.pending`), keyFile);
    expect(settlePasswordLock(dir)).toEqual({ encrypted: false });
    expect(existsSync(join(dir, KEYS_FILE))).toBe(false);
    expect(existsSync(join(dir, `${KEYS_FILE}.pending`))).toBe(false);
  });

  it('keeps the new key file when the database was already encrypted', async () => {
    const { ws, dir } = seeded();
    await enable(ws);
    ws.close();
    // As if turning it on stopped after encrypting, before the key file took its name.
    renameSync(join(dir, KEYS_FILE), join(dir, `${KEYS_FILE}.pending`));
    expect(settlePasswordLock(dir)).toEqual({ encrypted: true });
    expect(existsSync(join(dir, KEYS_FILE))).toBe(true);
    await expect(unlockKeys(dir, { password: PASSWORD })).resolves.toBeTruthy();
  });

  it('removes plain copies left beside encrypted files', async () => {
    const { ws, dir, asset } = seeded();
    const plainBytes = readFileSync(assetFilePath(dir, asset.sha256));
    await enable(ws);
    // As if MyNote stopped before removing the plain copy.
    writeFileSync(assetFilePath(dir, asset.sha256), plainBytes);
    expect(sweepAssetFiles(ws)).toBe(1);
    expect(existsSync(assetFilePath(dir, asset.sha256))).toBe(false);
    expect(readAssetBytes(ws, asset.sha256, asset.size).equals(plainBytes)).toBe(true);
  });
});

describe('backups of an encrypted workspace', () => {
  it('stay encrypted and restore with the same key or with the password', async () => {
    const { ws, asset } = seeded();
    await enable(ws);
    const before = rows(ws);
    const written = await writeBackup(ws, { parent: tempDir(), app: 'MyNote test' });
    expect(textOnDisk(written.dir, SECRET_TEXT)).toBe(false);
    expect(textOnDisk(written.dir, FILE_TEXT)).toBe(false);
    expect(existsSync(join(written.dir, KEYS_FILE))).toBe(true);
    expect(JSON.parse(readFileSync(join(written.dir, 'backup.json'), 'utf8')).encrypted).toBe(true);

    // Without its keys, a restore refuses and writes nothing.
    const refusedDir = join(tempDir(), 'refused');
    await expect(
      restoreBackup({ source: written.dir, dir: refusedDir, migrationsFolder: STORE_MIGRATIONS }),
    ).rejects.toMatchObject({ code: 'locked' });
    expect(existsSync(refusedDir)).toBe(false);

    // With the password (another computer): the backup's key file comes along.
    const keys = await unlockKeys(written.dir, { password: PASSWORD });
    const target = join(tempDir(), 'restored');
    await restoreBackup({
      source: written.dir,
      dir: target,
      migrationsFolder: STORE_MIGRATIONS,
      unlock: { keys, keyFile: readKeyFile(written.dir)! },
    });
    expect(textOnDisk(target, SECRET_TEXT)).toBe(false);
    const restored = reopen(target, await unlockKeys(target, { password: PASSWORD }));
    expect(rows(restored)).toEqual(before);
    expect(readAssetBytes(restored, asset.sha256, asset.size).toString()).toBe(
      FILE_TEXT.repeat(40),
    );

    // The wrong keys never make a workspace.
    const other = seeded();
    await enable(other.ws);
    const wrong = join(tempDir(), 'wrong');
    await expect(
      restoreBackup({
        source: written.dir,
        dir: wrong,
        migrationsFolder: STORE_MIGRATIONS,
        unlock: { keys: other.ws.keys!, keyFile: readKeyFile(other.dir)! },
      }),
    ).rejects.toMatchObject({ code: 'invalid-backup' });
    expect(existsSync(wrong)).toBe(false);
  });
});
