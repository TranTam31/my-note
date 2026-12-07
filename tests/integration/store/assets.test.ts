// The asset store (PLAN.md P6.1; ARCHITECTURE.md §6.9): staged, verified writes, one copy per
// content, cleanup of interrupted writes, missing files reported.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ASSETS_FOLDER,
  assetFilePath,
  checkWorkspace,
  describeAssets,
  getAsset,
  importAssetFile,
  missingAssetFiles,
  openWorkspace,
  storeAssetBytes,
  StoreError,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { countRows, openTestWorkspace } from '../../helpers/workspace';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2, 3]);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const staging = (dir: string) => join(dir, ASSETS_FOLDER, '.staging');
const assetRows = (ws: { sqlite: { prepare(sql: string): { get(): unknown } } }) =>
  (ws.sqlite.prepare('SELECT count(*) AS n FROM assets').get() as { n: number }).n;

function expectStoreError(fn: () => unknown, code: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(StoreError);
  expect((caught as StoreError).code).toBe(code);
}

describe('storing bytes', () => {
  it('stores a file under its hash with the media type read from its bytes', () => {
    const { ws, dir } = openTestWorkspace();
    const asset = storeAssetBytes(ws, { bytes: PNG, source: 'paste' });
    expect(asset).toMatchObject({
      sha256: sha(PNG),
      mediaType: 'image/png',
      size: PNG.length,
      source: 'paste',
    });
    const path = assetFilePath(dir, asset.sha256);
    expect(path).toBe(join(dir, 'assets', asset.sha256.slice(0, 2), asset.sha256));
    expect(readFileSync(path)).toEqual(PNG);
    expect(getAsset(ws.db, asset.id)).toEqual(asset);
    expect(readdirSync(staging(dir))).toEqual([]);
  });

  it('stores duplicate bytes once', () => {
    const { ws, dir } = openTestWorkspace();
    const first = storeAssetBytes(ws, { bytes: PNG, source: 'paste' });
    const second = storeAssetBytes(ws, { bytes: Buffer.from(PNG), source: 'drop' });
    expect(second.id).toBe(first.id);
    expect(assetRows(ws)).toBe(1);
    expect(readdirSync(join(dir, 'assets', first.sha256.slice(0, 2)))).toEqual([first.sha256]);
    const other = storeAssetBytes(ws, { bytes: Buffer.from('plain text'), source: 'paste' });
    expect(other.id).not.toBe(first.id);
    expect(other.mediaType).toBe('application/octet-stream');
    expect(assetRows(ws)).toBe(2);
    expect(describeAssets(ws.db, [first.id, other.id, randomUUID()]).map((a) => a.id)).toEqual([
      first.id,
      other.id,
    ]);
  });

  it('refuses files over the limit and leaves nothing behind', () => {
    const { ws, dir } = openTestWorkspace();
    expectStoreError(
      () => storeAssetBytes(ws, { bytes: new Uint8Array(65), source: 'paste' }, { maxBytes: 64 }),
      'asset-too-large',
    );
    expect(assetRows(ws)).toBe(0);
    expect(existsSync(staging(dir)) ? readdirSync(staging(dir)) : []).toEqual([]);
  });

  it('rewrites a stored file that went missing or was damaged', () => {
    const { ws, dir } = openTestWorkspace();
    const asset = storeAssetBytes(ws, { bytes: PNG, source: 'paste' });
    const path = assetFilePath(dir, asset.sha256);
    writeFileSync(path, 'damaged');
    expect(storeAssetBytes(ws, { bytes: PNG, source: 'paste' }).id).toBe(asset.id);
    expect(readFileSync(path)).toEqual(PNG);
    rmSync(path);
    storeAssetBytes(ws, { bytes: PNG, source: 'paste' });
    expect(readFileSync(path)).toEqual(PNG);
    expect(assetRows(ws)).toBe(1);
  });
});

describe('importing a chosen file', () => {
  it('streams the file in, verified, and finds an identical earlier copy', () => {
    const { ws, dir } = openTestWorkspace();
    const { dir: outside, cleanup } = makeTempDir();
    try {
      const big = Buffer.alloc(3 * 1024 * 1024 + 17, 7);
      PNG.copy(big);
      const path = join(outside, 'Ảnh lớn.png');
      writeFileSync(path, big);
      const asset = importAssetFile(ws, { path, source: 'file' });
      expect(asset).toMatchObject({ sha256: sha(big), size: big.length, mediaType: 'image/png' });
      expect(readFileSync(assetFilePath(dir, asset.sha256)).equals(big)).toBe(true);
      const copy = join(outside, 'copy.bin');
      writeFileSync(copy, big);
      expect(importAssetFile(ws, { path: copy, source: 'file' }).id).toBe(asset.id);
      expect(assetRows(ws)).toBe(1);
      expect(readdirSync(staging(dir))).toEqual([]);
      expectStoreError(() => importAssetFile(ws, { path: outside, source: 'file' }), 'not-found');
      expectStoreError(
        () => importAssetFile(ws, { path: join(outside, 'missing'), source: 'file' }),
        'not-found',
      );
      expectStoreError(
        () => importAssetFile(ws, { path, source: 'file' }, { maxBytes: 1024 }),
        'asset-too-large',
      );
      expect(readdirSync(staging(dir))).toEqual([]);
    } finally {
      cleanup();
    }
  });
});

describe('opening a workspace', () => {
  it('removes what interrupted writes left in the staging folder', () => {
    const { dir, cleanup } = makeTempDir();
    try {
      let ws = openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS });
      const asset = storeAssetBytes(ws, { bytes: PNG, source: 'paste' });
      ws.close();
      // A crash between writing the staged file and moving it into place.
      mkdirSync(staging(dir), { recursive: true });
      writeFileSync(join(staging(dir), randomUUID()), PNG.subarray(0, 5));
      writeFileSync(join(staging(dir), randomUUID()), 'half');
      ws = openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS });
      try {
        expect(readdirSync(staging(dir))).toEqual([]);
        expect(readFileSync(assetFilePath(dir, asset.sha256))).toEqual(PNG);
        expect(missingAssetFiles(ws)).toEqual([]);
      } finally {
        ws.close();
      }
    } finally {
      cleanup();
    }
  });

  it('reports stored assets whose file is missing', () => {
    const { ws, dir } = openTestWorkspace();
    const asset = storeAssetBytes(ws, { bytes: PNG, source: 'paste' });
    rmSync(assetFilePath(dir, asset.sha256));
    expect(missingAssetFiles(ws).map((a) => a.id)).toEqual([asset.id]);
  });
});

describe('media blocks', () => {
  it('save as ordinary blocks, one row each, and are checked against the assets table', () => {
    const { ws, pageId, apply } = openTestWorkspace({ check: false });
    const asset = storeAssetBytes(ws, { bytes: PNG, source: 'paste' });
    const before = countRows(ws);
    const imageId = randomUUID();
    apply([
      {
        op: 'upsert',
        id: imageId,
        type: 'image',
        parentId: pageId,
        sortKey: 'a1',
        content: null,
        props: { assetId: asset.id, name: 'chart.png', caption: 'Doanh thu' },
      },
      {
        op: 'upsert',
        id: randomUUID(),
        type: 'bookmark',
        parentId: pageId,
        sortKey: 'a2',
        content: null,
        props: { url: 'https://example.com/', title: 'Example', thumbnailAssetId: asset.id },
      },
      {
        op: 'upsert',
        id: randomUUID(),
        type: 'paragraph',
        parentId: pageId,
        sortKey: 'a3',
        props: {},
        content: [
          { type: 'text', text: 'Watch ', styles: {} },
          {
            type: 'webMention',
            url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
            title: 'Video',
            thumbnailAssetId: asset.id,
          },
        ],
      },
    ]);
    expect(countRows(ws)).toBe(before + 3);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);

    // An image whose asset is not in this workspace (pasted from another one) is reported.
    const missing = randomUUID();
    apply([
      {
        op: 'upsert',
        id: randomUUID(),
        type: 'image',
        parentId: pageId,
        sortKey: 'a4',
        content: null,
        props: { assetId: missing },
      },
    ]);
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([
      expect.objectContaining({ kind: 'missing-asset' }),
    ]);
  });
});
