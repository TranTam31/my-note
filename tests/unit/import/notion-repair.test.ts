// What a Notion export says about its blocks, for repairing an earlier import (PLAN.md P11.10),
// and the image width the export importer now keeps (P11.9).
import { describe, expect, it } from 'vitest';
import {
  factsFromHtml,
  planNotionImport,
  readNotionExportFacts,
  type ExportSource,
  type ImportBlock,
} from '@mynote/import/files';

const ID = (n: number) => `4306b585-70bb-8000-8000-${String(n).padStart(12, '0')}`;
const HEX = (n: number) => ID(n).replace(/-/g, '');

const page = (id: string, title: string, body: string) =>
  `<html><head><title>${title}</title></head><body><article id="${id}" class="page sans"><header><h1 class="page-title">${title}</h1></header><div class="page-body">${body}</div></article></body></html>`;

const equation = (tex: string) =>
  `<span data-notion-inline-equation="${tex}" class="notion-text-equation-token" contenteditable="false"><span class="katex">drawn</span></span>`;

function memorySource(files: Record<string, string>): ExportSource {
  const encoder = new TextEncoder();
  return {
    names: Object.keys(files),
    read: (name) => Promise.resolve(encoder.encode(files[name]!)),
  };
}

const all = (blocks: readonly ImportBlock[]): ImportBlock[] =>
  blocks.flatMap((b) => [b, ...all(b.children)]);

const BODY =
  `<ul id="${ID(2)}" class="bulleted-list"><li style="list-style-type:disc">` +
  `${equation('\\|\\mathbf{u}\\|')}: length of ${equation('\\mathbf{u}')}.` +
  `<ul id="${ID(3)}" class="bulleted-list"><li>nested ${equation('x^2')}</li></ul></li></ul>` +
  `<p id="${ID(4)}">A link <a href="https://example.com">${equation('y')}</a> stays code.</p>` +
  `<figure id="${ID(5)}" class="image"><a href="a.png"><img style="width:288.5px" src="a.png"/></a></figure>` +
  `<figure id="${ID(6)}" class="image"><a href="b.png"><img src="b.png"/></a></figure>`;

describe('facts from a Notion export (P11.10)', () => {
  it('lists each block’s own inline equations and each image’s width', () => {
    const facts = factsFromHtml(page(ID(1), 'Vectơ', BODY));
    expect(facts).toEqual([
      { sourceId: ID(2), equations: ['\\|\\mathbf{u}\\|', '\\mathbf{u}'] },
      { sourceId: ID(3), equations: ['x^2'] },
      { sourceId: ID(5), imageWidth: 289 },
    ]);
  });

  it('reads every page of an export and counts the ones it cannot read', async () => {
    const facts = await readNotionExportFacts(
      memorySource({
        [`Vectơ ${HEX(1)}.html`]: page(ID(1), 'Vectơ', BODY),
        [`Khác ${HEX(7)}.html`]: page(ID(7), 'Khác', `<p id="${ID(8)}">${equation('z')}</p>`),
        'a.png': 'not a page',
      }),
    );
    expect(facts.pages).toBe(2);
    expect(facts.skipped).toBe(0);
    expect(facts.blocks.map((b) => b.sourceId)).toEqual([ID(2), ID(3), ID(5), ID(8)]);
  });
});

describe('image widths from a Notion export (P11.9)', () => {
  it('keeps the width Notion wrote on the image', async () => {
    const plan = await planNotionImport(
      memorySource({
        [`Ảnh ${HEX(1)}.html`]: page(ID(1), 'Ảnh', BODY),
        'a.png': 'png',
        'b.png': 'png',
      }),
      { runId: 'run-1', storeAsset: () => '00000000-0000-4000-8000-000000000009' },
    );
    const images = all(plan.roots).filter((b) => b.type === 'image');
    expect(images.map((b) => (b.props as { width?: number }).width)).toEqual([289, undefined]);
  });
});
