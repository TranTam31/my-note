// The native archive (ARCHITECTURE.md §11.3): a round trip reproduces every row (IDs, timestamps,
// trash), every asset and every link; an archive that is damaged, tampered with or simply not
// valid is refused before anything is used, and the chosen folder is left as it was.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  ArchiveError,
  bufferSource,
  openArchive,
  openFileSource,
  openZip,
  planNotionImport,
  writeArchive,
  zipExportSource,
  ZipError,
  type ArchiveRows,
} from '@mynote/import/files';
import {
  addSite,
  assetFilePath,
  createTopic,
  updatePage,
  checkWorkspace,
  collectWorkspaceRows,
  createPage,
  openWorkspace,
  restoreWorkspace,
  setUpStudy,
  StoreError,
  storeAssetBytes,
  trashBlock,
  writeImport,
  type Workspace,
} from '@mynote/store';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';
import { insertTerm, openTestWorkspace, paragraph } from '../../helpers/workspace';
import { buildZip } from '../../helpers/zip-writer';

const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const FIXTURE = join(import.meta.dirname, '../../fixtures/notion-export/test-page.zip');

function tempDir(): string {
  const { dir, cleanup } = makeTempDir('mynote-test-archive-');
  onTestFinished(cleanup);
  return dir;
}

/** A workspace with pages, a database with records, assets, mentions, an import and trash. */
async function seeded(): Promise<{ ws: Workspace; trashedId: string }> {
  const { ws, pageId, apply } = openTestWorkspace();
  const zip = await openZip(bufferSource(readFileSync(FIXTURE)));
  const runId = randomUUID();
  const plan = await planNotionImport(zipExportSource(zip), {
    runId,
    storeAsset: (bytes) => storeAssetBytes(ws, { bytes, source: 'import' }).id,
  });
  writeImport(ws.db, {
    runId,
    source: 'notion-html',
    name: 'test-page.zip',
    parentId: ws.rootId,
    roots: plan.roots,
    origins: plan.origins,
    report: plan.report,
  });
  // A resized image (P11.9): the restore checks the width like any prop.
  ws.sqlite
    .prepare(`UPDATE blocks SET props = json_set(props, '$.width', 320) WHERE type = 'image'`)
    .run();
  // Topics (P14.6): the tree on the Journal, a tagged block and a tagged page.
  const music = createTopic(ws.db, { name: 'Âm nhạc', color: 'purple' });
  const piano = createTopic(ws.db, { name: 'Piano', parentId: music.id });
  apply([
    paragraph(randomUUID(), pageId, 'Đoạn văn sẽ còn nguyên sau khi mở lại'),
    { ...paragraph(randomUUID(), pageId, 'Gắn chủ đề'), props: { topics: [piano.id] } },
  ]);
  updatePage(ws.db, { id: pageId, topics: [music.id] });
  const trashed = createPage(ws.db, { parentId: ws.rootId, title: 'Trang trong thùng rác' });
  trashBlock(ws.db, { id: trashed.page.id });
  // English study (P15.4): the study, its vocabulary and a term met on the starter page.
  setUpStudy(ws.db);
  insertTerm(ws, 'out of sight, out of mind', {
    meaning: 'xa mặt cách lòng',
    contexts: [
      {
        sentence: 'Out of sight, out of mind.',
        start: 0,
        end: 25,
        blockId: pageId,
        pageId,
        at: 1,
      },
    ],
  });
  // Saved sites of the start page (P12.3), one with an icon.
  const icon = storeAssetBytes(ws, { bytes: RED_PNG, source: 'site' });
  addSite(ws.db, { url: 'https://lessons.example/', title: 'Bài giảng', iconAssetId: icon.id });
  addSite(ws.db, { url: 'https://news.example/', title: '' });
  return { ws, trashedId: trashed.page.id };
}

async function exportTo(ws: Workspace, path: string) {
  return writeArchive(path, collectWorkspaceRows(ws.db), {
    app: 'MyNote test',
    readAsset: (sha) => Promise.resolve(new Uint8Array(readFileSync(assetFilePath(ws.dir, sha)))),
  });
}

async function openFile(path: string) {
  const source = await openFileSource(path);
  onTestFinished(() => source.close());
  return openArchive(await openZip(source));
}

const tableRows = (ws: Workspace, table: string, order: string) =>
  ws.sqlite.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).all();

describe('archive round trip', () => {
  it('gives the copy a new workspace ID when asked, and keeps everything else', async () => {
    const { ws } = await seeded();
    const path = join(tempDir(), 'workspace.zip');
    await exportTo(ws, path);
    const archive = await openFile(path);
    const target = join(tempDir(), 'restored');
    const newId = randomUUID();
    const restored = await restoreWorkspace({
      dir: target,
      migrationsFolder: STORE_MIGRATIONS,
      rows: archive.rows,
      readAsset: archive.readAsset,
      newWorkspaceId: newId,
    });
    expect(restored.workspaceId).toBe(newId);
    const copy = openWorkspace({ dir: target, migrationsFolder: STORE_MIGRATIONS });
    onTestFinished(() => copy.close());
    expect(copy.workspaceId).toBe(newId);
    expect(tableRows(copy, 'blocks', 'seq')).toEqual(tableRows(ws, 'blocks', 'seq'));
  });

  it('reproduces every row, link and asset in a new workspace', async () => {
    const { ws, trashedId } = await seeded();
    const path = join(tempDir(), 'workspace.zip');
    const written = await exportTo(ws, path);
    expect(existsSync(`${path}.partial`)).toBe(false);
    expect(written.manifest.counts.assets).toBeGreaterThan(0);
    expect(written.manifest.counts.origins).toBeGreaterThan(0);

    const archive = await openFile(path);
    const target = join(tempDir(), 'restored');
    const restored = await restoreWorkspace({
      dir: target,
      migrationsFolder: STORE_MIGRATIONS,
      rows: archive.rows,
      readAsset: archive.readAsset,
    });
    expect(restored.workspaceId).toBe(ws.workspaceId);

    const copy = openWorkspace({ dir: target, migrationsFolder: STORE_MIGRATIONS });
    onTestFinished(() => copy.close());
    expect(checkWorkspace(copy.db, copy.sqlite)).toEqual([]);
    expect(copy.rootId).toBe(ws.rootId);
    // Column layouts come back as they were (P11.6).
    const columnRows = (w: Workspace) =>
      w.sqlite
        .prepare(
          `SELECT type, parent_id FROM blocks WHERE type IN ('columnList', 'column') ORDER BY seq`,
        )
        .all();
    expect(columnRows(ws)).toHaveLength(3);
    expect(columnRows(copy)).toEqual(columnRows(ws));
    const widths = (w: Workspace) =>
      w.sqlite
        .prepare(`SELECT json_extract(props, '$.width') AS width FROM blocks WHERE type = 'image'`)
        .all();
    expect(widths(copy)).toEqual([{ width: 320 }]);
    // Every row of every table that holds data, byte for byte.
    expect(tableRows(copy, 'blocks', 'seq')).toEqual(tableRows(ws, 'blocks', 'seq'));
    expect(tableRows(copy, 'block_links', 'source_id, target_id')).toEqual(
      tableRows(ws, 'block_links', 'source_id, target_id'),
    );
    expect(tableRows(copy, 'assets', 'id')).toEqual(tableRows(ws, 'assets', 'id'));
    expect(tableRows(copy, 'import_runs', 'id')).toEqual(tableRows(ws, 'import_runs', 'id'));
    expect(tableRows(copy, 'import_origins', 'import_run_id, source_system, source_id')).toEqual(
      tableRows(ws, 'import_origins', 'import_run_id, source_system, source_id'),
    );
    expect(tableRows(copy, 'meta', 'key')).toEqual(tableRows(ws, 'meta', 'key'));
    // Derived from the props by the restore's inserts (P14.6).
    expect(tableRows(ws, 'block_topics', 'block_id, topic_id')).toHaveLength(2);
    expect(tableRows(copy, 'block_topics', 'block_id, topic_id')).toEqual(
      tableRows(ws, 'block_topics', 'block_id, topic_id'),
    );
    expect(tableRows(ws, 'term_sources', 'term_id, block_id')).toHaveLength(1);
    expect(tableRows(copy, 'term_sources', 'term_id, block_id')).toEqual(
      tableRows(ws, 'term_sources', 'term_id, block_id'),
    );
    expect(written.manifest.counts.sites).toBe(2);
    expect(tableRows(copy, 'saved_sites', 'sort_key')).toEqual(
      tableRows(ws, 'saved_sites', 'sort_key'),
    );
    // The edit history (P14.4): the created page, the paragraph and the trashed page.
    expect(written.manifest.counts.history).toBeGreaterThan(0);
    expect(tableRows(copy, 'block_history', 'block_id, day')).toEqual(
      tableRows(ws, 'block_history', 'block_id, day'),
    );
    const trashed = copy.sqlite
      .prepare<[string], { deleted_at: number | null }>(
        'SELECT deleted_at FROM blocks WHERE id = ?',
      )
      .get(trashedId)!;
    expect(trashed.deleted_at).not.toBeNull();
    // Asset files, by hash.
    for (const asset of archive.rows.assets) {
      const bytes = readFileSync(assetFilePath(target, asset.sha256));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset.sha256);
    }
    // Search works in the copy (the full-text index was rebuilt by the inserts).
    const hits = copy.sqlite
      .prepare<[], { n: number }>(
        "SELECT count(*) AS n FROM blocks_fts WHERE blocks_fts MATCH 'nguyen'",
      )
      .get()!;
    expect(hits.n).toBeGreaterThan(0);
    // The Notion parity blocks of the fixture came through as themselves (P11), code searchable.
    const types = copy.sqlite
      .prepare<[], { type: string }>(
        "SELECT DISTINCT type FROM blocks WHERE type IN ('divider', 'codeBlock', 'quote')",
      )
      .all()
      .map((row) => row.type)
      .sort();
    expect(types).toEqual(['codeBlock', 'divider', 'quote']);
    const code = copy.sqlite
      .prepare<[], { n: number }>(
        "SELECT count(*) AS n FROM blocks_fts WHERE blocks_fts MATCH 'chao'",
      )
      .get()!;
    expect(code.n).toBeGreaterThan(0);
  });

  it('refuses a folder that is not empty, and touches nothing in it', async () => {
    const { ws } = await seeded();
    const path = join(tempDir(), 'a.zip');
    await exportTo(ws, path);
    const archive = await openFile(path);
    const target = tempDir();
    writeFileSync(join(target, 'keep.txt'), 'mine');
    await expect(
      restoreWorkspace({
        dir: target,
        migrationsFolder: STORE_MIGRATIONS,
        rows: archive.rows,
        readAsset: archive.readAsset,
      }),
    ).rejects.toThrow(StoreError);
    expect(readdirSync(target)).toEqual(['keep.txt']);
  });
});

// ---------------------------------------------------------------------------------------------
// Hostile and damaged archives, built by hand with a valid manifest unless stated otherwise.

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const enc = new TextEncoder();

function craft(
  rows: ArchiveRows,
  assets: Record<string, Uint8Array>,
  change: {
    manifest?: (m: Record<string, unknown>) => void;
    files?: (f: Map<string, Uint8Array>) => void;
  } = {},
): Uint8Array {
  const files = new Map<string, Uint8Array>();
  files.set('meta.json', enc.encode(JSON.stringify(rows.meta)));
  files.set('blocks/0001.jsonl', enc.encode(rows.blocks.map((b) => JSON.stringify(b)).join('\n')));
  files.set('assets.jsonl', enc.encode(rows.assets.map((a) => JSON.stringify(a)).join('\n')));
  files.set(
    'imports.json',
    enc.encode(JSON.stringify({ importRuns: rows.importRuns, origins: rows.origins })),
  );
  for (const [hash, bytes] of Object.entries(assets)) files.set(`assets/${hash}`, bytes);
  // Rows with history make a version 3 archive (sites and history); others a version 1.
  const withHistory = rows.history.length > 0;
  if (withHistory) {
    files.set('sites.json', enc.encode(JSON.stringify(rows.sites)));
    files.set(
      'history/0001.jsonl',
      enc.encode(rows.history.map((h) => JSON.stringify(h)).join('\n')),
    );
  }
  const manifest: Record<string, unknown> = {
    format: 'mynote-archive',
    version: withHistory ? 3 : 1,
    createdAt: 1,
    app: 'test',
    workspaceId: rows.meta.workspace_id,
    counts: {
      blocks: rows.blocks.length,
      assets: rows.assets.length,
      importRuns: rows.importRuns.length,
      origins: rows.origins.length,
      ...(withHistory ? { sites: rows.sites.length, history: rows.history.length } : {}),
    },
    blockFiles: ['blocks/0001.jsonl'],
    ...(withHistory ? { historyFiles: ['history/0001.jsonl'] } : {}),
    files: Object.fromEntries(
      [...files].map(([name, bytes]) => [name, { size: bytes.length, sha256: sha(bytes) }]),
    ),
  };
  change.manifest?.(manifest);
  change.files?.(files);
  return buildZip([
    ...[...files].map(([name, data]) => ({ name, data })),
    { name: 'manifest.json', data: enc.encode(JSON.stringify(manifest)) },
  ]);
}

async function small(): Promise<{ rows: ArchiveRows; assets: Record<string, Uint8Array> }> {
  const { ws } = openTestWorkspace();
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const asset = storeAssetBytes(ws, { bytes: png, source: 'file' });
  return { rows: collectWorkspaceRows(ws.db), assets: { [asset.sha256]: png } };
}

const open = async (bytes: Uint8Array) => openArchive(await openZip(bufferSource(bytes)));

async function expectArchiveError(bytes: Uint8Array, code: string) {
  await expect(open(bytes)).rejects.toSatisfy(
    (error: unknown) => error instanceof ArchiveError && error.code === code,
  );
}

async function expectRefusedRestore(rows: ArchiveRows, assets: Record<string, Uint8Array>) {
  const archive = await open(craft(rows, assets));
  const parent = tempDir();
  const target = join(parent, 'new');
  await expect(
    restoreWorkspace({
      dir: target,
      migrationsFolder: STORE_MIGRATIONS,
      rows: archive.rows,
      readAsset: archive.readAsset,
    }),
  ).rejects.toThrow(StoreError);
  expect(existsSync(target)).toBe(false);
  // An existing empty folder is emptied again, not removed.
  mkdirSync(target);
  await expect(
    restoreWorkspace({
      dir: target,
      migrationsFolder: STORE_MIGRATIONS,
      rows: archive.rows,
      readAsset: archive.readAsset,
    }),
  ).rejects.toThrow(StoreError);
  expect(readdirSync(target)).toEqual([]);
}

describe('refused archives', () => {
  it('a crafted archive that is valid opens', async () => {
    const { rows, assets } = await small();
    const archive = await open(craft(rows, assets));
    expect(archive.rows.blocks).toHaveLength(rows.blocks.length);
    // A version 1 archive, written before saved sites, opens with none.
    expect(archive.manifest.version).toBe(1);
    expect(archive.rows.sites).toEqual([]);
    expect(archive.rows.history).toEqual([]);
  });

  it('history rows that do not fit the workspace, or a version 3 manifest without them', async () => {
    const { rows, assets } = await small();
    const page = rows.blocks.find((b) => b.type === 'page')!;
    const entry = { blockId: page.id, day: '2026-12-15', pageId: page.id, before: null };
    // Valid: it opens.
    const good = { ...rows, history: [{ ...entry, kind: 'created' as const }] };
    expect((await open(craft(good, assets))).rows.history).toEqual(good.history);
    // A row for a block the archive does not hold, or a change with no earlier state.
    await expectRefusedRestore(
      { ...rows, history: [{ ...entry, blockId: randomUUID(), kind: 'created' }] },
      assets,
    );
    await expectRefusedRestore({ ...rows, history: [{ ...entry, kind: 'changed' }] }, assets);
    await expectArchiveError(
      craft(good, assets, { manifest: (m) => delete m.historyFiles }),
      'invalid',
    );
  });

  it('a ZIP without a manifest, or another format', async () => {
    await expectArchiveError(buildZip([{ name: 'a.txt', data: 'x' }]), 'not-an-archive');
    const { rows, assets } = await small();
    await expectArchiveError(
      craft(rows, assets, { manifest: (m) => (m.format = 'other') }),
      'not-an-archive',
    );
  });

  it('a newer version', async () => {
    const { rows, assets } = await small();
    await expectArchiveError(
      craft(rows, assets, { manifest: (m) => (m.version = 4) }),
      'newer-version',
    );
  });

  it('a file changed after the manifest was written', async () => {
    const { rows, assets } = await small();
    await expectArchiveError(
      craft(rows, assets, {
        files: (f) => {
          const meta = f.get('meta.json')!;
          const changed = new Uint8Array(meta);
          changed[2] = changed[2] === 0x41 ? 0x42 : 0x41;
          f.set('meta.json', changed);
        },
      }),
      'checksum',
    );
    // Asset bytes are checked as they are read, before they are written to the new folder.
    const [hash] = Object.keys(assets);
    const tampered = await open(
      craft(rows, assets, {
        files: (f) => f.set(`assets/${hash}`, new Uint8Array(assets[hash!]!.length)),
      }),
    );
    await expect(tampered.readAsset(hash!)).rejects.toSatisfy(
      (error: unknown) => error instanceof ArchiveError && error.code === 'checksum',
    );
    const target = join(tempDir(), 'new');
    await expect(
      restoreWorkspace({
        dir: target,
        migrationsFolder: STORE_MIGRATIONS,
        rows: tampered.rows,
        readAsset: tampered.readAsset,
      }),
    ).rejects.toThrow(ArchiveError);
    expect(existsSync(target)).toBe(false);
  });

  it('files the manifest does not list, or listed files that are missing', async () => {
    const { rows, assets } = await small();
    await expectArchiveError(
      craft(rows, assets, { files: (f) => f.set('extra.txt', enc.encode('x')) }),
      'mismatch',
    );
    await expectArchiveError(
      craft(rows, assets, { files: (f) => f.delete('imports.json') }),
      'mismatch',
    );
    // An asset row without its file.
    await expectArchiveError(craft(rows, {}), 'mismatch');
  });

  it('counts that do not match the rows', async () => {
    const { rows, assets } = await small();
    await expectArchiveError(
      craft(rows, assets, {
        manifest: (m) => ((m.counts as { blocks: number }).blocks += 1),
      }),
      'mismatch',
    );
  });

  it('rows that are not the right shape', async () => {
    const { rows, assets } = await small();
    const broken = { ...rows, blocks: [{ ...rows.blocks[0]!, createdAt: 'yesterday' as never }] };
    await expectArchiveError(craft(broken, assets), 'invalid');
  });

  it('unsafe names are refused by the ZIP reader before the archive is read', async () => {
    const bytes = buildZip([{ name: '../evil.txt', data: 'x' }]);
    await expect(open(bytes)).rejects.toThrow(ZipError);
  });

  it('blocks the registry does not accept, and a tree that is not a tree, write nothing', async () => {
    const { rows, assets } = await small();
    const page = rows.blocks.find((b) => b.type === 'page')!;
    const swap = (patch: Partial<(typeof rows.blocks)[number]>) => ({
      ...rows,
      blocks: rows.blocks.map((b) => (b.id === page.id ? { ...b, ...patch } : b)),
    });
    await expectRefusedRestore(swap({ type: 'hologram' }), assets);
    await expectRefusedRestore(swap({ props: { title: 42 } }), assets);
    await expectRefusedRestore(swap({ sortKey: 'b0' }), assets);
    await expectRefusedRestore(swap({ parentId: page.id }), assets);
    await expectRefusedRestore(swap({ parentId: randomUUID() }), assets);
    await expectRefusedRestore({ ...rows, meta: { ...rows.meta, root_block_id: page.id } }, assets);
  });
});
