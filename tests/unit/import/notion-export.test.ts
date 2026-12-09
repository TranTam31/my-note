import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockTypes, type DatabaseProps, type Inline } from '@mynote/model';
import {
  bufferSource,
  deriveId,
  openZip,
  parseNumberText,
  planNotionImport,
  zipExportSource,
  type ExportSource,
  type ImportBlock,
  type NotionImportPlan,
} from '@mynote/import/files';

const FIXTURES = join(import.meta.dirname, '../../fixtures/notion-export');
const RUN = 'run-1';

async function planFixture(
  name: string,
  runId = RUN,
): Promise<{ plan: NotionImportPlan; stored: string[] }> {
  const zip = await openZip(bufferSource(readFileSync(join(FIXTURES, name))));
  const stored: string[] = [];
  const plan = await planNotionImport(zipExportSource(zip), {
    runId,
    storeAsset: (_bytes, fileName) => {
      stored.push(fileName);
      return `00000000-0000-4000-8000-${String(stored.length).padStart(12, '0')}`;
    },
  });
  return { plan, stored };
}

/** An export made of in-memory files. */
function memorySource(files: Record<string, string>): ExportSource {
  const encoder = new TextEncoder();
  return {
    names: Object.keys(files),
    read: (name) => Promise.resolve(encoder.encode(files[name]!)),
  };
}

const page = (id: string, title: string, body: string, header = '') =>
  `<html><head><title>${title}</title></head><body><article id="${id}" class="page sans"><header>${header}<h1 class="page-title">${title}</h1></header><div class="page-body">${body}</div></article></body></html>`;

const ID = (n: number) => `4306b585-70bb-8000-8000-${String(n).padStart(12, '0')}`;
const HEX = (n: number) => ID(n).replace(/-/g, '');

const all = (blocks: readonly ImportBlock[]): ImportBlock[] =>
  blocks.flatMap((b) => [b, ...all(b.children)]);
const text = (content: unknown) =>
  (content as Inline[])
    .map((i) =>
      i.type === 'text' ? i.text : i.type === 'link' ? i.content.map((c) => c.text).join('') : '@',
    )
    .join('');
const titled = (blocks: readonly ImportBlock[], title: string) =>
  all(blocks).find((b) => (b.props as { title?: string }).title === title)!;

/** Every block must pass the registry, as the store will check it. */
function expectValid(blocks: readonly ImportBlock[]): void {
  for (const block of all(blocks)) {
    const definition = blockTypes.get(block.type);
    expect(definition, block.type).toBeDefined();
    expect(definition!.props.safeParse(block.props).success, `${block.type} props`).toBe(true);
    if (definition!.content) {
      expect(definition!.content.safeParse(block.content).success, `${block.type} content`).toBe(
        true,
      );
    }
  }
}

describe('Notion export: the test page fixture', () => {
  it('nests the pages, records and databases as in Notion', async () => {
    const { plan } = await planFixture('test-page.zip');
    expect(plan.roots).toHaveLength(1);
    const root = plan.roots[0]!;
    expect(root.props).toEqual({ title: 'MyNote — bộ mẫu import Notion', icon: '🧪' });
    const level1 = titled(plan.roots, 'Trang con cấp 1');
    expect(root.children).toContain(level1);
    expect(level1.children.at(-1)!.props).toMatchObject({ title: 'Trang con cấp 2', icon: '📄' });
    const databases = root.children.filter((b) => b.type === 'database');
    expect(databases.map((d) => (d.props as DatabaseProps).title)).toEqual([
      'Dự án mẫu',
      'Công việc mẫu',
    ]);
    expect(databases[1]!.children.map((r) => (r.props as { title: string }).title)).toEqual([
      'Sửa lỗi lưu khi mất điện',
      'Thêm chế độ tối',
      'Bản ghi trống',
    ]);
    expect(plan.report).toMatchObject({ pages: 3, databases: 2, records: 5, files: 2 });
    expectValid(plan.roots);
  });

  it('maps every block type in the order of the page', async () => {
    const { plan } = await planFixture('test-page.zip');
    const types = plan.roots[0]!.children.map((b) =>
      b.type === 'fallback' ? `fallback:${(b.props as { sourceType: string }).sourceType}` : b.type,
    );
    expect(types).toEqual([
      'paragraph',
      'heading',
      'heading',
      'heading',
      'bulletListItem',
      'bulletListItem',
      'numberedListItem',
      'numberedListItem',
      'numberedListItem',
      'checkListItem',
      'checkListItem',
      'toggleListItem',
      'toggleHeading',
      'quote',
      'callout',
      'divider',
      'codeBlock',
      'equation',
      'fallback:table_of_contents',
      'table',
      'columnList',
      'bookmark',
      'image',
      'file',
      'page',
      'database',
      'database',
      'paragraph',
    ]);
    const children = plan.roots[0]!.children;
    expect(children[4]!.children[0]!.children[0]!.content).toEqual([
      { type: 'text', text: 'Cấp thứ ba', styles: {} },
    ]);
    expect(children[9]!.props).toEqual({ checked: true });
    expect(children[10]!.props).toEqual({ checked: false });
    expect(children[12]!.props).toEqual({ level: 3 });
    expect(children[16]!.props).toEqual({ language: 'tsx' });
    expect(text(children[16]!.content)).toContain('Xin chào');
    // A block equation keeps its TeX source as its text.
    expect(children[17]!.props).toEqual({});
    expect(text(children[17]!.content)).not.toBe('');
    expect(text(children[13]!.content)).toBe('Trích dẫn: “Học, học nữa, học mãi.”');
    // The light bulb is the default icon, so only the colour is stored.
    expect(text(children[14]!.content)).toBe('Ghi chú nổi bật với biểu tượng bóng đèn.');
    expect(children[14]!.props).toEqual({ backgroundColor: 'yellow' });
    // Two equal columns side by side, each holding its paragraph (P11.6).
    const columns = children[20]!;
    expect(columns.children.map((c) => [c.type, c.props])).toEqual([
      ['column', {}],
      ['column', {}],
    ]);
    expect(columns.children.map((c) => text(c.children[0]!.content))).toEqual([
      'Cột trái: đoạn văn thứ nhất.',
      'Cột phải: đoạn văn thứ hai.',
    ]);
  });

  it('keeps inline styles, colours, links and equations', async () => {
    const { plan } = await planFixture('test-page.zip');
    const content = plan.roots[0]!.children[0]!.content as Inline[];
    const styled = (t: string) => content.find((i) => i.type === 'text' && i.text === t);
    expect(styled('chữ đậm')).toMatchObject({ styles: { bold: true } });
    expect(styled('chữ nghiêng')).toMatchObject({ styles: { italic: true } });
    expect(styled('gạch ngang')).toMatchObject({ styles: { strike: true } });
    expect(styled('gạch chân')).toMatchObject({ styles: { underline: true } });
    expect(styled('mã nội tuyến')).toMatchObject({ styles: { code: true } });
    expect(styled('chữ đỏ')).toMatchObject({ styles: { textColor: 'red' } });
    expect(styled('nền xanh')).toMatchObject({ styles: { backgroundColor: 'blue' } });
    expect(content).toContainEqual({ type: 'equation', expression: 'E = mc^2' });
    expect(content).toContainEqual({
      type: 'link',
      href: 'https://example.com/tai-lieu',
      content: [{ type: 'text', text: 'một liên kết ngoài', styles: {} }],
    });
  });

  it('turns links to pages in the export into mentions of their new IDs', async () => {
    const { plan } = await planFixture('test-page.zip');
    const last = plan.roots[0]!.children.at(-1)!.content as Inline[];
    const record = titled(plan.roots, 'Sửa lỗi lưu khi mất điện');
    const nested = titled(plan.roots, 'Trang con cấp 2');
    expect(last.filter((i) => i.type === 'mention')).toEqual([
      { type: 'mention', targetId: record.id },
      { type: 'mention', targetId: nested.id },
    ]);
    const level1 = titled(plan.roots, 'Trang con cấp 1');
    expect(level1.children[0]!.content).toContainEqual({
      type: 'mention',
      targetId: plan.roots[0]!.id,
    });
  });

  it('builds the database schema from the record pages, with typed values', async () => {
    const { plan } = await planFixture('test-page.zip');
    const tasks = plan.roots[0]!.children.filter((b) => b.type === 'database')[1]!;
    const schema = tasks.props as DatabaseProps;
    const types = Object.fromEntries(schema.properties.map((p) => [p.name, p.type]));
    expect(types).toMatchObject({
      Tên: 'title',
      'Ưu tiên': 'number',
      Giá: 'number',
      Loại: 'select',
      Nhãn: 'multiSelect',
      'Trạng thái': 'status',
      Hạn: 'date',
      'Đã duyệt': 'checkbox',
      'Trang web': 'url',
      'Mô tả': 'text',
      'Dự án': 'text',
      Email: 'text',
      'Gấp đôi ưu tiên': 'text',
      'Ngân sách dự án': 'text',
    });
    const status = schema.properties.find((p) => p.name === 'Trạng thái')!;
    expect(status.options!.map((o) => [o.name, o.color, o.group])).toEqual([
      ['Đang làm', 'blue', 'inProgress'],
      ['Xong', 'green', 'complete'],
      ['Chưa bắt đầu', 'gray', 'todo'],
    ]);
    const byName = (name: string) => schema.properties.find((p) => p.name === name)!;
    const bug = tasks.children[0]!;
    const values = (bug.props as { values: Record<string, unknown> }).values;
    expect(values[byName('Ưu tiên').id]).toBe(3);
    expect(values[byName('Giá').id]).toBe(49.99);
    expect(values[byName('Hạn').id]).toBe('2026-12-20');
    expect(values[byName('Đã duyệt').id]).toBe(true);
    expect(values[byName('Trang web').id]).toBe('https://example.com/loi/42');
    expect(values[byName('Loại').id]).toBe(
      byName('Loại').options!.find((o) => o.name === 'Lỗi')!.id,
    );
    expect(values[byName('Nhãn').id]).toHaveLength(2);
    expect(values[byName('Dự án').id]).toBe('Ứng dụng ghi chú, Trang tài liệu');
    // The record's creation time comes from its Created time property (local time).
    expect(bug.createdAt).toBe(new Date(2026, 11, 8, 13, 43).getTime());
    expect(bug.children.map((b) => b.type)).toEqual([
      'paragraph',
      'numberedListItem',
      'numberedListItem',
      'numberedListItem',
      'callout',
    ]);
    expect(schema.views).toHaveLength(1);
    expect(schema.views[0]!.columns).toHaveLength(schema.properties.length);
  });

  it('stores the attachments the pages use and reports what it changed', async () => {
    const { plan, stored } = await planFixture('test-page.zip');
    expect(stored).toEqual(['anh-mau.png', 'tep-dinh-kem.txt']);
    const image = all(plan.roots).find((b) => b.type === 'image')!;
    expect(image.props).toEqual({
      assetId: '00000000-0000-4000-8000-000000000001',
      name: 'anh-mau.png',
      caption: 'Chú thích ảnh mẫu',
    });
    const codes = plan.report.issues.map((i) => i.code);
    expect(codes).not.toContain('columns-flattened');
    expect(codes).toContain('property-as-text');
    expect(codes).toContain('value-simplified');
    expect(plan.report.issues.find((i) => i.code === 'file-skipped')!.examples).toEqual([
      'bien-ban.txt',
    ]);
  });

  it('derives the same IDs from the same run, and new ones from another run', async () => {
    const a = await planFixture('test-page.zip', 'run-a');
    const b = await planFixture('test-page.zip', 'run-a');
    const c = await planFixture('test-page.zip', 'run-c');
    const ids = (p: NotionImportPlan) => all(p.roots).map((x) => x.id);
    expect(ids(a.plan)).toEqual(ids(b.plan));
    expect(ids(c.plan).some((id) => ids(a.plan).includes(id))).toBe(false);
    expect(new Set(ids(a.plan)).size).toBe(ids(a.plan).length);
    expect(a.plan.roots[0]!.id).toBe(deriveId('run-a', '4306b585-70bb-811a-ba7c-f924925e25e9'));
    // Every Notion ID that became a block is recorded as an origin.
    expect(a.plan.origins.find((o) => o.localId === a.plan.roots[0]!.id)).toEqual({
      sourceSystem: 'notion',
      sourceId: '4306b585-70bb-811a-ba7c-f924925e25e9',
      localId: a.plan.roots[0]!.id,
    });
  });
});

describe('Notion export: the small page fixture', () => {
  it('points a link to a block at that block, and drops empty text', async () => {
    const { plan } = await planFixture('small-page.zip');
    expect(plan.report.issues).toEqual([]);
    const record = all(plan.roots).find(
      (b) => (b.props as { title?: string }).title === 'Ghi chú mẫu — mở thành page',
    )!;
    expect(record.children[0]).toMatchObject({ type: 'paragraph', content: [] });
    const toggle = record.children.find((b) => b.type === 'toggleHeading')!;
    const table = record.children.find((b) => b.type === 'table')!;
    const cells = (table.content as { rows: { cells: { content: Inline[] }[] }[] }).rows[0]!.cells;
    expect(cells[2]!.content).toContainEqual({ type: 'mention', targetId: toggle.id });
    expectValid(plan.roots);
  });
});

describe('Notion export: shapes beyond the fixtures', () => {
  it('keeps "Wrap code" turned off when the <pre> lacks the code-wrap class', async () => {
    const plan = await planNotionImport(
      memorySource({
        [`Mã ${HEX(1)}.html`]: page(
          ID(1),
          'Mã',
          `<pre id="${ID(2)}" class="code code-wrap" data-notion-code-syntax="Shell"><code>ls</code></pre>` +
            `<pre id="${ID(3)}" class="code"><code>pwd</code></pre>`,
        ),
      }),
      { runId: RUN, storeAsset: () => null },
    );
    expect(plan.roots[0]!.children.map((b) => b.props)).toEqual([
      { language: 'Shell' },
      { wrap: false },
    ]);
    expectValid(plan.roots);
  });

  it('makes columns with their widths, and flattens a layout left with one column', async () => {
    const column = (n: number, ratio: string, body: string) =>
      `<div id="${ID(n)}" style="width:${Number(ratio) * 100}%" class="column" data-notion-column-ratio="${ratio}">${body}</div>`;
    const plan = await planNotionImport(
      memorySource({
        [`Cột ${HEX(1)}.html`]: page(
          ID(1),
          'Cột',
          `<div id="${ID(2)}" class="column-list">` +
            column(3, '0.25', `<p id="${ID(4)}">hẹp</p><p id="${ID(5)}">hẹp 2</p>`) +
            column(
              6,
              '0.75',
              `<figure id="${ID(7)}" class="image"><a href="x.png"><img src="x.png"/></a></figure>`,
            ) +
            `</div>` +
            // The second column holds nothing that imports: the first one's blocks stand alone.
            `<div id="${ID(8)}" class="column-list">` +
            column(9, '0.5', `<p id="${ID(10)}">một mình</p>`) +
            column(11, '0.5', '') +
            `</div>`,
        ),
      }),
      { runId: RUN, storeAsset: () => null },
    );
    const [list, alone] = plan.roots[0]!.children;
    expect(list!.type).toBe('columnList');
    expect(list!.children.map((c) => [c.type, c.props, c.children.length])).toEqual([
      ['column', { width: 0.5 }, 2],
      ['column', { width: 1.5 }, 1],
    ]);
    expect(alone).toMatchObject({ type: 'paragraph' });
    expect(plan.roots[0]!.children).toHaveLength(2);
    expect(plan.report.issues.map((i) => i.code)).toContain('columns-flattened');
    expectValid(plan.roots);
  });

  it('makes callouts with their icon, colour, styled text and blocks inside', async () => {
    const plan = await planNotionImport(
      memorySource({
        [`Ghi chú ${HEX(1)}.html`]: page(
          ID(1),
          'Ghi chú',
          `<aside id="${ID(2)}" class="callout" data-notion-callout-icon="⚠️" data-notion-callout-background="red_background">` +
            `<div class="icon">⚠️</div><div><p id="${ID(3)}"><strong>Cẩn thận</strong> khi xoá</p>` +
            `<ul id="${ID(4)}" class="bulleted-list"><li>sao lưu trước</li></ul></div></aside>` +
            // An image icon and a heading first: no text of its own, the heading stays inside.
            `<aside id="${ID(5)}" class="callout" data-notion-callout-icon="https://example.com/i.png">` +
            `<div class="icon"></div><div><h3 id="${ID(6)}">Tiêu đề</h3></div></aside>`,
        ),
      }),
      { runId: RUN, storeAsset: () => null },
    );
    const [warning, image] = plan.roots[0]!.children;
    expect(warning).toMatchObject({
      type: 'callout',
      props: { icon: '⚠️', backgroundColor: 'red' },
      content: [
        { type: 'text', text: 'Cẩn thận', styles: { bold: true } },
        { type: 'text', text: ' khi xoá', styles: {} },
      ],
    });
    expect(warning!.children.map((b) => b.type)).toEqual(['bulletListItem']);
    expect(image).toMatchObject({ type: 'callout', props: {}, content: [] });
    expect(image!.children.map((b) => b.type)).toEqual(['heading']);
    expectValid(plan.roots);
  });

  it('nests pages by folder when the export has folders', async () => {
    const plan = await planNotionImport(
      memorySource({
        [`Cha ${HEX(1)}.html`]: page(ID(1), 'Cha', '<p>a</p>'),
        [`Cha ${HEX(1)}/Con ${HEX(2)}.html`]: page(ID(2), 'Con', '<p>b</p>'),
      }),
      { runId: RUN, storeAsset: () => null },
    );
    expect(plan.roots.map((r) => (r.props as { title: string }).title)).toEqual(['Cha']);
    expect((plan.roots[0]!.children.at(-1)!.props as { title: string }).title).toBe('Con');
  });

  it('keeps a record whose page is missing by its title, and reports it', async () => {
    const db = `<div id="${ID(9)}" class="collection-content"><h4 class="collection-title">Việc</h4><table class="collection-content"><thead><tr><th>Name</th></tr></thead><tbody><tr id="${ID(3)}"><td class="cell-title"><a href="Viec ${HEX(3)}.html">Việc lẻ</a></td></tr></tbody></table></div>`;
    const plan = await planNotionImport(
      memorySource({ [`Trang ${HEX(1)}.html`]: page(ID(1), 'Trang', db) }),
      {
        runId: RUN,
        storeAsset: () => null,
      },
    );
    const database = plan.roots[0]!.children[0]!;
    expect(database.children.map((r) => r.props)).toEqual([{ title: 'Việc lẻ' }]);
    expect(plan.report.issues.map((i) => i.code)).toContain('missing-page');
    expectValid(plan.roots);
  });

  it('never reads files outside the export, and keeps web images as links', async () => {
    const reads: string[] = [];
    const source = memorySource({
      [`Trang ${HEX(1)}.html`]: page(
        ID(1),
        'Trang',
        `<figure id="${ID(5)}" class="image"><a href="../../secret.png"><img src="../../secret.png"/></a></figure>
         <figure id="${ID(6)}" class="image"><a href="https://example.com/a.png"><img src="https://example.com/a.png"/></a></figure>`,
      ),
      'secret.png': 'x',
    });
    const read = source.read;
    const plan = await planNotionImport(
      { names: source.names, read: (name) => (reads.push(name), read(name)) },
      { runId: RUN, storeAsset: () => 'never' },
    );
    expect(reads).not.toContain('secret.png');
    const blocks = plan.roots[0]!.children;
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
    expect(blocks[1]!.content).toEqual([
      {
        type: 'link',
        href: 'https://example.com/a.png',
        content: [{ type: 'text', text: 'https://example.com/a.png', styles: {} }],
      },
    ]);
    expect(plan.report.issues.find((i) => i.code === 'missing-file')!.count).toBe(2);
  });

  it('keeps links to pages outside the export as their text', async () => {
    const plan = await planNotionImport(
      memorySource({
        [`Trang ${HEX(1)}.html`]: page(
          ID(1),
          'Trang',
          `<p>Xem <a href="Khac ${HEX(7)}.html" data-notion-page-id="${ID(7)}">Trang khác</a></p>`,
        ),
      }),
      { runId: RUN, storeAsset: () => null },
    );
    expect(text(plan.roots[0]!.children[0]!.content)).toBe('Xem Trang khác');
    expect(plan.report.issues.map((i) => i.code)).toEqual(['unresolved-link']);
  });

  it('survives pages that name each other as subpages', async () => {
    const link = (n: number) =>
      `<figure id="${ID(n)}" class="link-to-page"><a href="P ${HEX(n)}.html">P</a></figure>`;
    const plan = await planNotionImport(
      memorySource({
        [`A ${HEX(1)}.html`]: page(ID(1), 'A', link(2)),
        [`B ${HEX(2)}.html`]: page(ID(2), 'B', link(1)),
      }),
      { runId: RUN, storeAsset: () => null },
    );
    expect(all(plan.roots).filter((b) => b.type === 'page')).toHaveLength(2);
    expectValid(plan.roots);
  });

  it('turns unknown blocks into text and skips files that are not pages', async () => {
    const plan = await planNotionImport(
      memorySource({
        [`Trang ${HEX(1)}.html`]: page(
          ID(1),
          'Trang',
          `<section id="${ID(4)}">Lạ</section><video></video>`,
        ),
        'notes.html': '<html><body><p>not Notion</p></body></html>',
      }),
      { runId: RUN, storeAsset: () => null },
    );
    expect(plan.roots.map((r) => (r.props as { title: string }).title)).toEqual(['Trang']);
    expect(plan.roots[0]!.children.map((b) => text(b.content))).toEqual(['Lạ']);
    const codes = plan.report.issues.map((i) => i.code);
    expect(codes).toContain('unsupported-type');
    expect(codes).toContain('page-unreadable');
  });
});

describe('number text', () => {
  it.each([
    ['$1,200.00', 1200],
    ['$300.50', 300.5],
    ['1.200,5', 1200.5],
    ['12 %', 12],
    ['-3', -3],
    ['1,5', 1.5],
    ['1.234.567', 1234567],
    ['', null],
    ['abc', null],
  ])('%j → %j', (input, expected) => {
    expect(parseNumberText(input)).toBe(expected);
  });
});
