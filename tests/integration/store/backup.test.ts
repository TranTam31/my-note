// Backup and restore (ARCHITECTURE.md §11.4): a backup taken while the workspace is open is one
// consistent copy with its files and a manifest written last; restoring it builds an identical
// workspace in a new folder. A backup that is damaged, changed, from a newer MyNote or simply not
// a backup is refused, and the chosen folder is left as it was.
import { createHash, randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  assetFilePath,
  BACKUP_FILE,
  checkWorkspace,
  createPage,
  openWorkspace,
  restoreBackup,
  searchBlocks,
  setUpStudy,
  StoreError,
  storeAssetBytes,
  trashBlock,
  writeBackup,
  type BackupManifest,
  type Workspace,
} from '@mynote/store';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';
import { insertTerm, openTestWorkspace, paragraph } from '../../helpers/workspace';

function tempDir(): string {
  const { dir, cleanup } = makeTempDir('mynote-test-backup-');
  onTestFinished(cleanup);
  return dir;
}

const NOW = new Date(2026, 11, 8, 15, 30);

/** A workspace with text, a stored file and a page in the trash, still open. */
function seeded(): { ws: Workspace; sha256: string } {
  const { ws, pageId, apply } = openTestWorkspace();
  apply([paragraph(randomUUID(), pageId, 'Ghi chú sao lưu còn nguyên')]);
  const asset = storeAssetBytes(ws, {
    bytes: new TextEncoder().encode('tệp đính kèm '.repeat(50)),
    source: 'paste',
  });
  const trashed = createPage(ws.db, { parentId: ws.rootId, title: 'Trang trong thùng rác' });
  trashBlock(ws.db, { id: trashed.page.id });
  // English study (P15.4): a term met on the starter page.
  setUpStudy(ws.db);
  const sentence = 'Out of sight, out of mind.';
  insertTerm(ws, 'out of sight, out of mind', {
    meaning: 'xa mặt cách lòng',
    contexts: [{ sentence, start: 0, end: 25, blockId: pageId, pageId, at: 1 }],
  });
  return { ws, sha256: asset.sha256 };
}

const tableRows = (ws: Workspace, table: string, order: string) =>
  ws.sqlite.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all();

function snapshot(ws: Workspace) {
  return {
    blocks: tableRows(ws, 'blocks', 'seq'),
    links: tableRows(ws, 'block_links', 'source_id, target_id'),
    assets: tableRows(ws, 'assets', 'id'),
    meta: tableRows(ws, 'meta', 'key'),
    history: tableRows(ws, 'block_history', 'block_id, day'),
    termSources: tableRows(ws, 'term_sources', 'term_id, block_id'),
  };
}

async function backUp(ws: Workspace, parent = tempDir()) {
  return writeBackup(ws, { parent, app: 'MyNote test', now: NOW });
}

function restore(source: string, dir: string, knownWorkspaceIds: string[] = []) {
  return restoreBackup({ source, dir, migrationsFolder: STORE_MIGRATIONS, knownWorkspaceIds });
}

function openCopy(dir: string): Workspace {
  const copy = openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS });
  onTestFinished(() => copy.close());
  return copy;
}

const readManifest = (dir: string) =>
  JSON.parse(readFileSync(join(dir, BACKUP_FILE), 'utf8')) as BackupManifest;

/** Changes backup.json, keeping it valid JSON. */
function editManifest(dir: string, change: (manifest: BackupManifest) => void) {
  const manifest = readManifest(dir);
  change(manifest);
  writeFileSync(join(dir, BACKUP_FILE), JSON.stringify(manifest));
}

/** Records a file's new size and hash in backup.json, as someone covering their tracks would. */
function relist(dir: string, path: string) {
  const bytes = readFileSync(join(dir, path));
  editManifest(dir, (manifest) => {
    const file = manifest.files.find((f) => f.path === path)!;
    file.size = bytes.length;
    file.sha256 = createHash('sha256').update(bytes).digest('hex');
  });
}

/** Changes one byte of a file, keeping its size (a negative index counts from the end). */
function flipByte(path: string, index: number) {
  const bytes = readFileSync(path);
  const at = index < 0 ? bytes.length + index : index;
  bytes.writeUInt8(bytes.readUInt8(at) ^ 0xff, at);
  writeFileSync(path, bytes);
}

describe('backup', () => {
  it('copies the open workspace, and a restore reproduces it in a new folder', async () => {
    const { ws, sha256 } = seeded();
    const before = snapshot(ws);
    // The edit history travels with the database (§14.1).
    expect(before.history.length).toBeGreaterThan(0);
    expect(before.termSources).toHaveLength(1);
    const parent = tempDir();
    const written = await backUp(ws, parent);

    expect(written.dir).toBe(join(parent, 'MyNote backup 2026-12-08 15-30'));
    expect(written).toMatchObject({ pages: 1, assets: 1, missingAssets: 0 });
    expect(readdirSync(parent)).toEqual(['MyNote backup 2026-12-08 15-30']);
    // One database file with no journal beside it, the asset, and the manifest.
    expect(readdirSync(written.dir).sort()).toEqual(['assets', BACKUP_FILE, 'mynote.sqlite']);
    const manifest = readManifest(written.dir);
    expect(manifest).toMatchObject({
      format: 'mynote-backup',
      version: 1,
      app: 'MyNote test',
      workspaceId: ws.workspaceId,
      createdAt: NOW.getTime(),
    });
    expect(manifest.files.map((f) => f.path)).toEqual([
      'mynote.sqlite',
      `assets/${sha256.slice(0, 2)}/${sha256}`,
    ]);

    // The workspace stays open and in use: what is written later is not in the backup.
    createPage(ws.db, { parentId: ws.rootId, title: 'Sau khi sao lưu' });

    const target = join(tempDir(), 'Bản khôi phục');
    const restored = await restore(written.dir, target);
    expect(restored).toMatchObject({
      workspaceId: ws.workspaceId,
      newWorkspaceId: false,
      pages: 1,
      assets: 1,
    });
    const copy = openCopy(target);
    expect(checkWorkspace(copy.db, copy.sqlite)).toEqual([]);
    expect(snapshot(copy)).toEqual(before);
    expect(readFileSync(assetFilePath(target, sha256))).toEqual(
      readFileSync(assetFilePath(ws.dir, sha256)),
    );
    expect(searchBlocks(copy.sqlite, 'sao luu').map((hit) => hit.snippet)).toContain(
      'Ghi chú sao lưu còn nguyên',
    );
    expect(String(copy.sqlite.pragma('journal_mode', { simple: true }))).toBe('wal');
  });

  it('names a second backup in the same minute apart from the first', async () => {
    const { ws } = seeded();
    const parent = tempDir();
    await backUp(ws, parent);
    const second = await backUp(ws, parent);
    expect(second.dir).toBe(join(parent, 'MyNote backup 2026-12-08 15-30 (2)'));
  });

  it('gives the copy a new workspace ID when its own is already known here', async () => {
    const { ws } = seeded();
    const before = snapshot(ws);
    const written = await backUp(ws);
    const target = join(tempDir(), 'copy');
    const restored = await restore(written.dir, target, [ws.workspaceId]);
    expect(restored.newWorkspaceId).toBe(true);
    expect(restored.workspaceId).not.toBe(ws.workspaceId);
    const copy = openCopy(target);
    expect(copy.workspaceId).toBe(restored.workspaceId);
    expect(snapshot(copy).blocks).toEqual(before.blocks);
  });

  it('leaves out stored files that are missing or damaged, and says how many', async () => {
    const { ws, sha256 } = seeded();
    const other = storeAssetBytes(ws, { bytes: new Uint8Array([1, 2, 3, 4]), source: 'paste' });
    rmSync(assetFilePath(ws.dir, sha256));
    writeFileSync(assetFilePath(ws.dir, other.sha256), new Uint8Array([9, 9, 9, 9]));
    const written = await backUp(ws);
    expect(written).toMatchObject({ assets: 2, missingAssets: 2 });
    expect(readManifest(written.dir).files.map((f) => f.path)).toEqual(['mynote.sqlite']);
    // The copy is the workspace as it is: the same rows, the same files missing.
    const target = join(tempDir(), 'copy');
    await restore(written.dir, target);
    expect(existsSync(assetFilePath(target, sha256))).toBe(false);
  });
});

describe('restoring a backup refuses', () => {
  /** A fresh backup to spoil, and an empty folder that must stay empty. */
  async function spoiled(spoil: (dir: string, sha256: string) => void) {
    const { ws, sha256 } = seeded();
    const { dir } = await backUp(ws);
    spoil(dir, sha256);
    const target = join(tempDir(), 'existing');
    mkdirSync(target);
    return { source: dir, target };
  }

  async function expectRefused(
    spoil: (dir: string, sha256: string) => void,
    message: string | RegExp,
  ) {
    const { source, target } = await spoiled(spoil);
    const error = await restore(source, target).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).message).toMatch(message);
    expect(readdirSync(target)).toEqual([]);
  }

  const assetPath = (sha256: string) => `assets/${sha256.slice(0, 2)}/${sha256}`;

  it('a folder that is not a backup', async () => {
    const source = tempDir();
    writeFileSync(join(source, 'notes.txt'), 'plain text');
    const target = join(tempDir(), 'new');
    await expect(restore(source, target)).rejects.toThrow('has no backup.json');
    expect(existsSync(target)).toBe(false);
  });

  it('another format, or a newer version', async () => {
    await expectRefused(
      (dir) => editManifest(dir, (m) => ((m as { format: string }).format = 'other')),
      'not a MyNote backup',
    );
    await expectRefused(
      (dir) => editManifest(dir, (m) => (m.version = 2)),
      'newer version of MyNote',
    );
    await expectRefused((dir) => writeFileSync(join(dir, BACKUP_FILE), '{'), 'damaged');
  });

  it('a database that was changed, or a stored file that was damaged', async () => {
    await expectRefused(
      (dir) => appendFileSync(join(dir, 'mynote.sqlite'), 'x'),
      'mynote.sqlite in the backup was changed',
    );
    await expectRefused(
      (dir) => flipByte(join(dir, 'mynote.sqlite'), -1),
      'does not match its checksum',
    );
    await expectRefused(
      (dir, sha256) => flipByte(join(dir, assetPath(sha256)), 0),
      'does not match its checksum',
    );
  });

  it('files that are missing, or paths MyNote does not write', async () => {
    await expectRefused(
      (dir, sha256) => rmSync(join(dir, assetPath(sha256))),
      'The backup is missing assets/',
    );
    await expectRefused(
      (dir) =>
        editManifest(dir, (m) => m.files.push({ ...m.files[0]!, path: '../outside.sqlite' })),
      'a file MyNote does not write',
    );
    await expectRefused(
      (dir) => editManifest(dir, (m) => m.files.push({ ...m.files[0]! })),
      'lists a file twice',
    );
  });

  it('a database that is damaged, from a newer MyNote, or not this backup’s', async () => {
    await expectRefused((dir) => {
      writeFileSync(join(dir, 'mynote.sqlite'), 'not a database at all');
      relist(dir, 'mynote.sqlite');
    }, /database (is damaged|could not be read)/);
    await expectRefused((dir) => {
      const db = new Database(join(dir, 'mynote.sqlite'));
      db.prepare('INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)').run(
        'future',
        Date.UTC(2100, 0, 1),
      );
      db.close();
      relist(dir, 'mynote.sqlite');
    }, 'newer version of MyNote');
    await expectRefused(
      (dir) => editManifest(dir, (m) => (m.workspaceId = randomUUID())),
      'does not belong to its backup.json',
    );
  });

  it('a folder that is not empty', async () => {
    const { ws } = seeded();
    const { dir } = await backUp(ws);
    const target = tempDir();
    writeFileSync(join(target, 'placeholder'), '');
    await expect(restore(dir, target)).rejects.toThrow('Choose an empty folder');
    expect(readdirSync(target)).toEqual(['placeholder']);
  });
});
