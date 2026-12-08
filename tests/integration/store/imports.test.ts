// Writing a Notion export into a workspace (ARCHITECTURE.md §11.2): one transaction, provenance,
// assets, searchable text, working databases, and nothing left behind when an import is refused.
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bufferSource,
  openZip,
  planNotionImport,
  zipExportSource,
  type NotionImportPlan,
} from '@mynote/import/files';
import {
  assetFilePath,
  getAsset,
  listChildPages,
  listBacklinks,
  loadTree,
  queryDatabase,
  schema,
  searchBlocks,
  storeAssetBytes,
  writeImport,
  type Workspace,
} from '@mynote/store';
import { openTestWorkspace } from '../../helpers/workspace';

const FIXTURE = join(import.meta.dirname, '../../fixtures/notion-export/test-page.zip');

async function importFixture(
  ws: Workspace,
  file = FIXTURE,
): Promise<{ plan: NotionImportPlan; runId: string; rootIds: string[] }> {
  const zip = await openZip(bufferSource(readFileSync(file)));
  const runId = randomUUID();
  const plan = await planNotionImport(zipExportSource(zip), {
    runId,
    storeAsset: (bytes) => storeAssetBytes(ws, { bytes, source: 'import' }).id,
  });
  const result = writeImport(ws.db, {
    runId,
    source: 'notion-html',
    name: 'test-page.zip',
    parentId: ws.rootId,
    roots: plan.roots,
    origins: plan.origins,
    report: plan.report,
  });
  return { plan, runId, rootIds: result.rootIds };
}

describe('writeImport', () => {
  it('writes the whole export under the top level, after the existing pages', async () => {
    const { ws } = openTestWorkspace();
    const { rootIds, runId, plan } = await importFixture(ws);
    const top = listChildPages(ws.db, ws.rootId);
    expect(top.map((p) => p.title)).toEqual(['Getting started', 'MyNote — bộ mẫu import Notion']);
    expect(top[1]!.id).toBe(rootIds[0]);

    const runs = ws.db.select().from(schema.importRuns).all();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ id: runId, source: 'notion-html', name: 'test-page.zip' });
    expect(runs[0]!.report).toEqual(plan.report);
    const origins = ws.db.select().from(schema.importOrigins).all();
    expect(origins.find((o) => o.localId === rootIds[0])).toMatchObject({
      importRunId: runId,
      sourceSystem: 'notion',
      sourceId: '4306b585-70bb-811a-ba7c-f924925e25e9',
    });
    // Every origin points at a block that exists.
    const ids = new Set(
      ws.db
        .select({ id: schema.blocks.id })
        .from(schema.blocks)
        .all()
        .map((r) => r.id),
    );
    expect(origins.every((o) => ids.has(o.localId))).toBe(true);
  });

  it('loads as pages with bodies, working mentions and backlinks', async () => {
    const { ws } = openTestWorkspace();
    const { rootIds } = await importFixture(ws);
    const tree = loadTree(ws.db, rootIds[0]!);
    expect(tree.root.props).toMatchObject({ title: 'MyNote — bộ mẫu import Notion', icon: '🧪' });
    expect(tree.rows.filter((r) => r.parentId === rootIds[0]).length).toBeGreaterThan(20);
    const level1 = listChildPages(ws.db, rootIds[0]!).find((p) => p.title === 'Trang con cấp 1')!;
    // "Trang con cấp 1" mentions the root page, so the root has a backlink from it.
    expect(listBacklinks(ws.db, rootIds[0]!).some((b) => b.pageId === level1.id)).toBe(true);
  });

  it('makes imported text searchable', async () => {
    const { ws } = openTestWorkspace();
    await importFixture(ws);
    const results = searchBlocks(ws.sqlite, 'tai hien loi');
    expect(results.some((r) => r.snippet.includes('tái hiện lỗi'))).toBe(true);
  });

  it('gives databases a schema and records that query like any other', async () => {
    const { ws } = openTestWorkspace();
    const { rootIds } = await importFixture(ws);
    const tree = loadTree(ws.db, rootIds[0]!);
    const tasks = tree.rows.find(
      (r) => r.type === 'database' && (r.props as { title: string }).title === 'Công việc mẫu',
    )!;
    const view = (tasks.props as { views: { id: string }[] }).views[0]!;
    const result = queryDatabase(ws.db, { id: tasks.id, viewId: view.id });
    expect(result.total).toBe(3);
    expect(result.records.map((r) => r.title)).toEqual([
      'Sửa lỗi lưu khi mất điện',
      'Thêm chế độ tối',
      'Bản ghi trống',
    ]);
  });

  it('stores attachments once, as import assets', async () => {
    const { ws, dir } = openTestWorkspace();
    const { rootIds } = await importFixture(ws);
    const image = loadTree(ws.db, rootIds[0]!).rows.find((r) => r.type === 'image')!;
    const asset = getAsset(ws.db, (image.props as { assetId: string }).assetId)!;
    expect(asset).toMatchObject({ mediaType: 'image/png', size: 1292, source: 'import' });
    expect(existsSync(assetFilePath(dir, asset.sha256))).toBe(true);
    // A second import of the same export is a new copy, but the same bytes are stored once.
    await importFixture(ws);
    expect(ws.db.select().from(schema.assets).all()).toHaveLength(2);
    expect(listChildPages(ws.db, ws.rootId)).toHaveLength(3);
  });

  it('keeps the source creation time of records', async () => {
    const { ws } = openTestWorkspace();
    await importFixture(ws);
    const row = ws.db
      .select()
      .from(schema.blocks)
      .all()
      .find((r) => (r.props as { title?: string }).title === 'Sửa lỗi lưu khi mất điện')!;
    expect(row.createdAt).toBe(new Date(2026, 11, 8, 13, 43).getTime());
  });

  it('writes nothing when one block is invalid', async () => {
    const { ws } = openTestWorkspace();
    const zip = await openZip(bufferSource(readFileSync(FIXTURE)));
    const runId = randomUUID();
    const plan = await planNotionImport(zipExportSource(zip), { runId, storeAsset: () => null });
    const before = ws.db.select().from(schema.blocks).all().length;
    const broken = structuredClone(plan.roots);
    broken[0]!.children[1]!.props = { level: 9 };
    expect(() =>
      writeImport(ws.db, {
        runId,
        source: 'notion-html',
        name: 'x.zip',
        parentId: ws.rootId,
        roots: broken,
        origins: plan.origins,
        report: plan.report,
      }),
    ).toThrow(/heading/);
    expect(ws.db.select().from(schema.blocks).all()).toHaveLength(before);
    expect(ws.db.select().from(schema.importRuns).all()).toEqual([]);
  });

  it('refuses a block where its parent may not hold it, and an ID already in use', async () => {
    const { ws, pageId } = openTestWorkspace();
    const base = {
      runId: randomUUID(),
      source: 'notion-html',
      name: 'x',
      parentId: ws.rootId,
      origins: [],
      report: {},
    };
    expect(() =>
      writeImport(ws.db, {
        ...base,
        roots: [{ id: randomUUID(), type: 'paragraph', props: {}, content: [], children: [] }],
      }),
    ).toThrow();
    expect(() =>
      writeImport(ws.db, {
        ...base,
        roots: [{ id: pageId, type: 'page', props: { title: 'x' }, content: null, children: [] }],
      }),
    ).toThrow(/already in use/);
  });
});
