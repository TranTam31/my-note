// Markdown folders and files, and CSV files, written into a workspace (ARCHITECTURE.md §11.2):
// what is read from disk (and what never is), pages nested by folder, links as backlinks, assets,
// search, and a CSV database that queries like any other.
import { randomUUID } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import {
  FolderSourceError,
  openFilesSource,
  openFolderSource,
  planCsvImport,
  planMarkdownImport,
  readCsv,
  type ImportPlan,
  type MarkdownSource,
} from '@mynote/import/files';
import type { DatabaseProps } from '@mynote/model';
import {
  getAsset,
  listBacklinks,
  listChildPages,
  loadTree,
  queryDatabase,
  searchBlocks,
  storeAssetBytes,
  writeImport,
  type Workspace,
} from '@mynote/store';
import { makeTempDir } from '../../helpers/temp-dir';
import { openTestWorkspace } from '../../helpers/workspace';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

function tempFolder(files: Record<string, string | Uint8Array>): string {
  const { dir, cleanup } = makeTempDir('mynote-test-md-');
  onTestFinished(cleanup);
  for (const [name, data] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, data);
  }
  return dir;
}

async function importMarkdown(ws: Workspace, source: MarkdownSource, title: string) {
  const runId = randomUUID();
  const plan = await planMarkdownImport(source, {
    runId,
    title,
    storeAsset: (bytes) => storeAssetBytes(ws, { bytes, source: 'import' }).id,
  });
  return { plan, ...write(ws, runId, 'markdown', title, plan) };
}

function write(ws: Workspace, runId: string, source: string, name: string, plan: ImportPlan) {
  return writeImport(ws.db, {
    runId,
    source,
    name,
    parentId: ws.rootId,
    roots: plan.roots,
    origins: plan.origins,
    report: plan.report,
  });
}

describe('Markdown from disk', () => {
  it('lists a folder without hidden files or links that lead out of it', async () => {
    const outside = tempFolder({ 'secret.md': '# Secret' });
    const dir = tempFolder({
      'Home.md': '# Home',
      'Notes/a.md': '# A',
      '.obsidian/workspace.md': '# Settings',
      '.hidden.md': '# Hidden',
    });
    // A junction (Windows) or link to another folder is never followed.
    symlinkSync(outside, join(dir, 'Elsewhere'), 'junction');
    const source = await openFolderSource(dir);
    expect([...source.names].sort()).toEqual(['Home.md', 'Notes/a.md']);
    expect(source.truncated).toBe(false);
    expect(await source.has('Elsewhere/secret.md')).toBe(false);
    await expect(source.read('../x')).rejects.toThrow(FolderSourceError);
    await expect(source.read('Elsewhere/secret.md')).rejects.toThrow(FolderSourceError);
    await expect(openFolderSource(join(dir, 'missing'))).rejects.toThrow(FolderSourceError);
  });

  it('imports a folder: pages by folder, mentions with backlinks, images as assets, search', async () => {
    const { ws } = openTestWorkspace();
    const dir = tempFolder({
      'Dự án.md':
        '# Dự án\n\nTổng quan, xem [Ghi chú](Dự%20án/Ghi%20chú.md).\n\n![Sơ đồ](hinh/so-do.png)',
      'Dự án/Ghi chú.md': '# Ghi chú\n\nQuay lại [[Dự án]]. Từ khoá: chuột túi.',
      'hinh/so-do.png': PNG,
      'Nhật ký/2026-12-08.md': '- [ ] việc một',
    });
    const { plan, rootIds } = await importMarkdown(ws, await openFolderSource(dir), 'Ghi chép');
    expect(plan.report.issues).toEqual([]);
    const top = listChildPages(ws.db, ws.rootId);
    expect(top.map((p) => p.title)).toEqual(['Getting started', 'Ghi chép']);
    expect(top[1]!.id).toBe(rootIds[0]);
    const under = listChildPages(ws.db, rootIds[0]!);
    expect(under.map((p) => p.title)).toEqual(['Dự án', 'Nhật ký']);
    const project = under[0]!;
    const notes = listChildPages(ws.db, project.id);
    expect(notes.map((p) => p.title)).toEqual(['Ghi chú']);
    expect(listBacklinks(ws.db, project.id).some((b) => b.pageId === notes[0]!.id)).toBe(true);
    expect(listBacklinks(ws.db, notes[0]!.id).some((b) => b.pageId === project.id)).toBe(true);

    const blocks = loadTree(ws.db, project.id).rows;
    const image = blocks.find((b) => b.type === 'image')!;
    const asset = getAsset(ws.db, (image.props as { assetId: string }).assetId)!;
    expect(asset).toMatchObject({ mediaType: 'image/png', size: PNG.length });
    const results = searchBlocks(ws.sqlite, 'chuot tui');
    expect(results.some((r) => r.snippet.includes('chuột túi'))).toBe(true);
  });

  it('imports loose files with the images next to them, and refuses files from two folders', async () => {
    const { ws } = openTestWorkspace();
    const dir = tempFolder({
      'one.md': '# One\n\n![](pic.png)',
      'pic.png': PNG,
      'sub/two.md': '#',
    });
    const source = openFilesSource([join(dir, 'one.md')]);
    expect(source.names).toEqual(['one.md']);
    const { plan, rootIds } = await importMarkdown(ws, source, 'one.md');
    expect(plan.report.files).toBe(1);
    expect(rootIds).toHaveLength(1);
    expect(listChildPages(ws.db, ws.rootId).at(-1)!.title).toBe('One');
    expect(() => openFilesSource([join(dir, 'one.md'), join(dir, 'sub/two.md')])).toThrow(
      FolderSourceError,
    );
  });
});

describe('CSV', () => {
  it('becomes a page holding a database whose records query with typed values', () => {
    const { ws } = openTestWorkspace();
    const table = readCsv(
      new TextEncoder().encode(
        'Tên;Giá;Loại;Ngày\nCà phê;45.000;Đồ uống;08/12/2026\nBánh mì;25.000;Đồ ăn;07/12/2026\nTrà;20.000;Đồ uống;\n',
      ),
    );
    const runId = randomUUID();
    const plan = planCsvImport(table, {
      runId,
      name: 'Chi tiêu.csv',
      choices: {
        titleColumn: 0,
        types: ['text', 'number', 'select', 'date'],
        dateOrder: 'dmy',
        decimal: ',',
      },
    });
    const { rootIds } = write(ws, runId, 'csv', 'Chi tiêu.csv', plan);
    const page = listChildPages(ws.db, ws.rootId).at(-1)!;
    expect(page).toMatchObject({ id: rootIds[0], title: 'Chi tiêu' });
    const database = loadTree(ws.db, page.id).rows.find((b) => b.type === 'database')!;
    const props = database.props as DatabaseProps;
    const price = props.properties.find((p) => p.name === 'Giá')!;
    const kind = props.properties.find((p) => p.name === 'Loại')!;
    const drinks = kind.options!.find((o) => o.name === 'Đồ uống')!;

    const view = props.views[0]!;
    const sorted = queryDatabase(ws.db, { id: database.id, viewId: view.id });
    expect(sorted.total).toBe(3);
    const values = sorted.records.map((r) => [r.title, r.values[price.id]]);
    expect(values).toContainEqual(['Cà phê', 45000]);
    expect(values).toContainEqual(['Trà', 20000]);
    expect(sorted.records.filter((r) => r.values[kind.id] === drinks.id)).toHaveLength(2);
  });
});
