// Repair from a Notion export (PLAN.md P11.10): blocks an earlier version imported get back the
// inline equations it stored as code and the image widths it dropped; nothing else changes.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { factsFromHtml } from '@mynote/import/files';
import {
  equationsFromCode,
  loadTree,
  repairFromNotionExport,
  storeAssetBytes,
  writeImport,
  type Workspace,
} from '@mynote/store';
import { openTestWorkspace } from '../../helpers/workspace';

const NOTION = (n: number) => `4306b585-70bb-8000-8000-${String(n).padStart(12, '0')}`;
const code = (text: string) => ({ type: 'text', text, styles: { code: true } });
const plain = (text: string) => ({ type: 'text', text, styles: {} });

/** A page imported the way an earlier version did: equations as code, images without a width. */
function earlierImport(ws: Workspace) {
  const ids = { page: randomUUID(), list: randomUUID(), real: randomUUID(), image: randomUUID() };
  const asset = storeAssetBytes(ws, {
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
    source: 'import',
  }).id;
  const runId = randomUUID();
  writeImport(ws.db, {
    runId,
    source: 'notion-html',
    name: 'Export.zip',
    parentId: ws.rootId,
    roots: [
      {
        id: ids.page,
        type: 'page',
        props: { title: 'Vectơ' },
        content: null,
        children: [
          {
            id: ids.list,
            type: 'bulletListItem',
            props: {},
            content: [
              code('\\|\\mathbf{u}\\|'),
              plain(': Length of vector '),
              code('\\mathbf{u}'),
              plain('.'),
            ],
            children: [],
          },
          {
            id: ids.real,
            type: 'paragraph',
            props: {},
            content: [plain('Table '), code('wp_{site_id}_options')],
            children: [],
          },
          {
            id: ids.image,
            type: 'image',
            props: { assetId: asset, name: 'a.png' },
            content: null,
            children: [],
          },
        ],
      },
    ],
    origins: [
      { sourceSystem: 'notion', sourceId: NOTION(1), localId: ids.page },
      { sourceSystem: 'notion', sourceId: NOTION(2), localId: ids.list },
      { sourceSystem: 'notion', sourceId: NOTION(4), localId: ids.real },
      { sourceSystem: 'notion', sourceId: NOTION(5), localId: ids.image },
    ],
    report: {},
  });
  return ids;
}

const EXPORT_PAGE =
  `<html><body><article id="${NOTION(1)}" class="page"><div class="page-body">` +
  `<ul id="${NOTION(2)}" class="bulleted-list"><li>` +
  `<span data-notion-inline-equation="\\|\\mathbf{u}\\|">u</span>: Length of vector ` +
  `<span data-notion-inline-equation="\\mathbf{u}">u</span>.</li></ul>` +
  `<p id="${NOTION(4)}">Table <code>wp_{site_id}_options</code></p>` +
  `<figure id="${NOTION(5)}" class="image"><a href="a.png"><img style="width:320px" src="a.png"/></a></figure>` +
  `</div></article></body></html>`;

describe('repair from a Notion export (P11.10)', () => {
  it('turns code runs that were equations into equations, and sets image widths', () => {
    const { ws } = openTestWorkspace();
    const ids = earlierImport(ws);
    const result = repairFromNotionExport(ws.db, factsFromHtml(EXPORT_PAGE));
    expect(result).toMatchObject({ equations: 2, images: 1, blocks: 2 });
    expect(result.change.removed).toEqual([]);
    expect(result.change.rows.map((r) => r.id).sort()).toEqual([ids.list, ids.image].sort());

    const blocks = new Map(loadTree(ws.db, ids.page).rows.map((r) => [r.id, r]));
    expect(blocks.get(ids.list)!.content).toEqual([
      { type: 'equation', expression: '\\|\\mathbf{u}\\|' },
      plain(': Length of vector '),
      { type: 'equation', expression: '\\mathbf{u}' },
      plain('.'),
    ]);
    // Real code stays code; the image keeps everything and gains its width.
    expect(blocks.get(ids.real)!.content).toEqual([plain('Table '), code('wp_{site_id}_options')]);
    expect(blocks.get(ids.image)!.props).toMatchObject({ name: 'a.png', width: 320 });

    // A second run finds nothing left to do.
    expect(repairFromNotionExport(ws.db, factsFromHtml(EXPORT_PAGE))).toMatchObject({
      equations: 0,
      images: 0,
      blocks: 0,
    });
  });

  it('leaves alone blocks from other sources, deleted blocks and widths set by hand', () => {
    const { ws } = openTestWorkspace();
    const ids = earlierImport(ws);
    ws.sqlite
      .prepare(`UPDATE blocks SET props = json_set(props, '$.width', 200) WHERE id = ?`)
      .run(ids.image);
    ws.sqlite.prepare('UPDATE blocks SET deleted_at = 1 WHERE id = ?').run(ids.list);
    const result = repairFromNotionExport(ws.db, [
      ...factsFromHtml(EXPORT_PAGE),
      { sourceId: NOTION(99), equations: ['x'] },
    ]);
    expect(result).toMatchObject({ equations: 0, images: 0, blocks: 0 });
    const image = loadTree(ws.db, ids.page).rows.find((r) => r.id === ids.image)!;
    expect(image.props).toMatchObject({ width: 200 });
  });
});

describe('equationsFromCode', () => {
  it('uses each equation once, in order, and matches around spaces', () => {
    expect(
      equationsFromCode([code('x'), plain(' and '), code('x'), code(' y ')], ['x', 'y']),
    ).toEqual({
      content: [
        { type: 'equation', expression: 'x' },
        plain(' and '),
        code('x'),
        { type: 'equation', expression: 'y' },
      ],
      count: 2,
    });
    expect(equationsFromCode([plain('x')], ['x'])).toBeNull();
    expect(equationsFromCode(null, ['x'])).toBeNull();
  });
});
