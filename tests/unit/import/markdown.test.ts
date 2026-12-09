import { describe, expect, it } from 'vitest';
import { blockTypes, type Inline } from '@mynote/model';
import {
  bufferSource,
  decodeEntities,
  openZip,
  planMarkdownImport,
  splitFrontMatter,
  titleFromFileName,
  zipExportSource,
  type ImportBlock,
  type ImportPlan,
  type MarkdownSource,
} from '@mynote/import/files';
import { buildZip } from '../../helpers/zip-writer';

const RUN = 'run-md';
const encoder = new TextEncoder();

function memorySource(
  files: Record<string, string | Uint8Array>,
  hidden: Record<string, Uint8Array> = {},
): MarkdownSource {
  const all = { ...files, ...hidden };
  return {
    names: Object.keys(files),
    read: (name) => {
      const value = all[name];
      if (value === undefined) return Promise.reject(new Error(`no ${name}`));
      return Promise.resolve(typeof value === 'string' ? encoder.encode(value) : value);
    },
    has: (name) => Promise.resolve(name in all),
  };
}

async function plan(
  files: Record<string, string | Uint8Array>,
  hidden: Record<string, Uint8Array> = {},
): Promise<{ plan: ImportPlan; stored: string[] }> {
  const stored: string[] = [];
  const result = await planMarkdownImport(memorySource(files, hidden), {
    runId: RUN,
    title: 'Notes',
    storeAsset: (_bytes, name) => {
      stored.push(name);
      return `00000000-0000-4000-8000-${String(stored.length).padStart(12, '0')}`;
    },
  });
  return { plan: result, stored };
}

const all = (blocks: readonly ImportBlock[]): ImportBlock[] =>
  blocks.flatMap((b) => [b, ...all(b.children)]);
const titleOf = (b: ImportBlock) => (b.props as { title?: string }).title;
const titled = (blocks: readonly ImportBlock[], title: string) =>
  all(blocks).find((b) => b.type === 'page' && titleOf(b) === title)!;
const text = (content: unknown) =>
  (content as Inline[])
    .map((i) =>
      i.type === 'text' ? i.text : i.type === 'link' ? i.content.map((c) => c.text).join('') : '@',
    )
    .join('');

function expectValid(blocks: readonly ImportBlock[]): void {
  for (const block of all(blocks)) {
    const definition = blockTypes.get(block.type);
    expect(definition, block.type).toBeDefined();
    expect(definition!.props.safeParse(block.props).success, `${block.type} props`).toBe(true);
    if (definition!.content) {
      const parsed = definition!.content.safeParse(block.content);
      expect(parsed.success, `${block.type} content ${JSON.stringify(block.content)}`).toBe(true);
    }
  }
}

const SAMPLE = `# Kế hoạch tuần

Đoạn có **đậm**, *nghiêng*, ~~gạch~~, \`mã\` và [một liên kết](https://example.com/a) &amp; ký tự.
Dòng thứ hai nối vào.

## Việc cần làm

- [x] Xong rồi
- [ ] Chưa xong
  - Mục con

1. Một
2. Hai

5. Bắt đầu từ năm

> Trích dẫn ngắn
>
> - mục trong trích dẫn

> [!NOTE]
> Lưu ý quan trọng

\`\`\`ts
const a = 1;
\`\`\`

---

| Tên | Số |
| --- | -: |
| A | 1 |
| B | 2 |

<div>khối HTML</div>
`;

describe('Markdown: blocks', () => {
  it('maps every common block and keeps the page valid', async () => {
    const { plan: result } = await plan({ 'Kế hoạch.md': SAMPLE });
    expectValid(result.roots);
    expect(result.roots).toHaveLength(1);
    const page = result.roots[0]!;
    // The leading "# …" is the title, not a block.
    expect(titleOf(page)).toBe('Kế hoạch tuần');
    const types = page.children.map((b) => b.type);
    expect(types).toEqual([
      'paragraph',
      'heading',
      'checkListItem',
      'checkListItem',
      'numberedListItem',
      'numberedListItem',
      'numberedListItem',
      'quote',
      'callout',
      'codeBlock',
      'divider',
      'table',
      'paragraph',
    ]);
    const [paragraph, heading, done, todo, one, , five, quote, note, code, divider, table, html] =
      page.children as [ImportBlock, ...ImportBlock[]];
    expect(text(paragraph.content)).toBe(
      'Đoạn có đậm, nghiêng, gạch, mã và một liên kết & ký tự. Dòng thứ hai nối vào.',
    );
    const content = paragraph.content as Inline[];
    expect(content.find((i) => i.type === 'text' && i.text === 'đậm')).toMatchObject({
      styles: { bold: true },
    });
    expect(content.find((i) => i.type === 'text' && i.text === 'mã')).toMatchObject({
      styles: { code: true },
    });
    expect(content.find((i) => i.type === 'link')).toMatchObject({
      href: 'https://example.com/a',
    });
    expect(heading!.props).toEqual({ level: 2 });
    expect(done!.props).toEqual({ checked: true });
    expect(todo!.props).toEqual({ checked: false });
    expect(todo!.children.map((c) => [c.type, text(c.content)])).toEqual([
      ['bulletListItem', 'Mục con'],
    ]);
    expect(one!.props).toEqual({});
    expect(five!.props).toEqual({});
    expect(text(quote!.content)).toBe('Trích dẫn ngắn');
    expect(quote!.children.map((c) => c.type)).toEqual(['bulletListItem']);
    // A GitHub alert: the marker goes, its kind picks the icon and the colour.
    expect(text(note!.content)).toBe('Lưu ý quan trọng');
    expect(note!.props).toEqual({ icon: 'ℹ️', backgroundColor: 'blue' });
    expect(code!.props).toEqual({ language: 'ts' });
    expect(code!.content).toEqual([{ type: 'text', text: 'const a = 1;', styles: {} }]);
    expect(divider!.props).toEqual({});
    expect(divider!.content).toBeNull();
    const grid = table!.content as {
      rows: { cells: { content: Inline[] }[] }[];
      headerRows: number;
    };
    expect(grid.headerRows).toBe(1);
    expect(grid.rows.map((r) => r.cells.map((c) => text(c.content)))).toEqual([
      ['Tên', 'Số'],
      ['A', '1'],
      ['B', '2'],
    ]);
    expect(text(html!.content)).toBe('khối HTML');
    expect(result.report.issues.map((i) => i.code)).toEqual(['unsupported-type']);
  });

  it('starts a numbered list at its first number when nothing numbered comes before it', async () => {
    const { plan: result } = await plan({ 'a.md': 'Text\n\n3. three\n4. four\n' });
    expect(result.roots[0]!.children[1]!.props).toEqual({ start: 3 });
  });

  it('takes the title from front matter, else the first heading, else the file name', async () => {
    const { plan: result } = await plan({
      'one.md': '---\ntitle: "From front matter"\ntags: [a]\n---\n# Heading stays\n\nBody',
      'two.md': 'No heading here',
      'Plans 0123456789abcdef0123456789abcdef.md': '## Not a title',
    });
    const top = result.roots[0]!;
    expect(titleOf(top)).toBe('Notes');
    expect(top.children.map(titleOf)).toEqual(['From front matter', 'Plans', 'two']);
    expect(titled(result.roots, 'From front matter').children[0]!.type).toBe('heading');
  });
});

describe('Markdown: pages, links and files', () => {
  it('nests pages by folder, with a page owning the folder of the same name', async () => {
    const { plan: result } = await plan({
      'Projects.md': '# Projects\n\nOverview',
      'Projects/Alpha.md': '# Alpha',
      'Projects/Beta/Deep.md': '# Deep',
      'Journal/2026-12-01.md': 'Day one',
      'README.md': 'Top',
    });
    expectValid(result.roots);
    const top = result.roots[0]!;
    expect(top.children.map(titleOf)).toEqual(['Journal', 'Projects', 'README']);
    const projects = titled(result.roots, 'Projects');
    expect(projects.children.map((c) => [c.type, titleOf(c) ?? text(c.content)])).toEqual([
      ['paragraph', 'Overview'],
      ['page', 'Alpha'],
      ['page', 'Beta'],
    ]);
    expect(titled(result.roots, 'Beta').children.map(titleOf)).toEqual(['Deep']);
    expect(titled(result.roots, 'Journal').children.map(titleOf)).toEqual(['2026-12-01']);
    // Notes, Journal, 2026-12-01, Projects, Alpha, Beta, Deep, README.
    expect(result.report.pages).toBe(8);
  });

  it('makes links between files mentions, by path or [[wiki link]]', async () => {
    const { plan: result } = await plan({
      'a.md':
        '# A\n\nSee [B](sub/b%20page.md#part) and [[C]] and [[sub/b page|the b]] and [x](missing.md) and [[Nope]].',
      'sub/b page.md': '# B\n\nBack to [A](../a.md).',
      'c.md': '# C',
    });
    const a = titled(result.roots, 'A');
    const b = titled(result.roots, 'B');
    const c = titled(result.roots, 'C');
    const mentions = (a.children[0]!.content as Inline[]).filter((i) => i.type === 'mention');
    expect(mentions.map((m) => (m as { targetId: string }).targetId)).toEqual([b.id, c.id, b.id]);
    expect(text(a.children[0]!.content)).toBe('See @ and @ and @ and x and Nope.');
    expect((b.children[0]!.content as Inline[]).find((i) => i.type === 'mention')).toEqual({
      type: 'mention',
      targetId: a.id,
    });
    const unresolved = result.report.issues.find((i) => i.code === 'unresolved-link')!;
    expect(unresolved.count).toBe(2);
    // IDs come from the run and the path: the same import planned again gives the same IDs.
    const again = await plan({
      'a.md': '# A',
      'sub/b page.md': '# B',
      'c.md': '# C',
    });
    expect(titled(again.plan.roots, 'B').id).toBe(b.id);
    expect(result.origins).toContainEqual({
      sourceSystem: 'markdown',
      sourceId: 'sub/b page.md',
      localId: b.id,
    });
  });

  it('stores images and attachments next to the files, once each, and reports the rest', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const { plan: result, stored } = await plan({
      'page.md':
        '# Page\n\nBefore ![A cat](img/cat.png) after\n\n![again](img/cat.png)\n\n[report.pdf](files/report.pdf)\n\n![web](https://example.com/x.png)\n\n![gone](img/none.png)\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n\n[](https://youtu.be/dQw4w9WgXcQ)',
      'img/cat.png': png,
      'files/report.pdf': new Uint8Array([1, 2, 3]),
      'unused.bin': new Uint8Array([9]),
      'table.csv': 'a,b',
    });
    expectValid(result.roots);
    const blocks = titled(result.roots, 'Page').children;
    expect(blocks.map((b) => b.type)).toEqual([
      'paragraph',
      'image',
      'paragraph',
      'image',
      'file',
      'paragraph',
      'paragraph',
      'embed',
      'embed',
    ]);
    expect(text(blocks[0]!.content)).toBe('Before');
    expect(blocks[1]!.props).toMatchObject({ name: 'cat.png', caption: 'A cat' });
    expect(text(blocks[2]!.content)).toBe('after');
    expect((blocks[3]!.props as { assetId: string }).assetId).toBe(
      (blocks[1]!.props as { assetId: string }).assetId,
    );
    expect(blocks[4]!.props).toMatchObject({ name: 'report.pdf' });
    expect((blocks[5]!.content as Inline[])[0]).toMatchObject({
      type: 'link',
      href: 'https://example.com/x.png',
    });
    expect(text(blocks[6]!.content)).toBe('gone');
    expect(stored).toEqual(['cat.png', 'report.pdf']);
    expect(result.report.files).toBe(2);
    const codes = result.report.issues.map((i) => [i.code, i.examples]);
    expect(codes).toContainEqual(['file-skipped', ['unused.bin']]);
    expect(codes).toContainEqual(['file-skipped', ['table.csv']]);
    expect(result.report.issues.filter((i) => i.code === 'missing-file')).toHaveLength(2);
  });

  it('finds images next to loose files that the source does not list', async () => {
    const { plan: result, stored } = await plan(
      { 'note.md': '![p](pic.png)' },
      { 'pic.png': new Uint8Array([1]) },
    );
    expect(result.roots[0]!.children[0]!.type).toBe('image');
    expect(stored).toEqual(['pic.png']);
  });

  it('never reads outside the import', async () => {
    const { plan: result, stored } = await plan(
      { 'dir/note.md': '![x](../../secret.png) [y](/etc/passwd) [z](C:/Windows/win.ini)' },
      { '../secret.png': new Uint8Array([1]), 'secret.png': new Uint8Array([1]) },
    );
    expect(stored).toEqual([]);
    // One folder at the top: it becomes the page that holds the import.
    const note = titled(result.roots, 'note');
    expect(note.children.every((b) => b.type === 'paragraph')).toBe(true);
  });

  it('reads a ZIP of Markdown files', async () => {
    const zip = buildZip([
      { name: 'Export/Home.md', data: encoder.encode('# Home\n\n[Child](Home/Child.md)') },
      { name: 'Export/Home/Child.md', data: encoder.encode('# Child') },
    ]);
    const archive = await openZip(bufferSource(zip));
    const result = await planMarkdownImport(zipExportSource(archive), {
      runId: RUN,
      title: 'Export',
      storeAsset: () => null,
    });
    expect(titleOf(result.roots[0]!)).toBe('Export');
    const home = titled(result.roots, 'Home');
    expect(home.children.map((c) => c.type)).toEqual(['paragraph', 'page']);
    expect((home.children[0]!.content as Inline[])[0]).toEqual({
      type: 'mention',
      targetId: home.children[1]!.id,
    });
  });

  it('reports files it cannot read or that are too deep to parse, and goes on', async () => {
    const deep = `${'>'.repeat(20_000)} deep`;
    const { plan: result } = await plan({ 'ok.md': '# OK', 'deep.md': deep });
    expect(all(result.roots).some((b) => titleOf(b) === 'OK')).toBe(true);
    expectValid(result.roots);
  });
});

describe('Markdown helpers', () => {
  it('decodes entities, front matter and Notion file names', () => {
    expect(decodeEntities('a &amp; b &lt;c&gt; &#39;d&#x27; &nbsp;&bogus; &#0;')).toBe(
      "a & b <c> 'd' \u00a0&bogus; &#0;",
    );
    expect(splitFrontMatter('---\ntitle: Hi\n---\nBody')).toEqual({ body: 'Body', title: 'Hi' });
    expect(splitFrontMatter('Body\n---\n')).toEqual({ body: 'Body\n---\n', title: null });
    expect(titleFromFileName('dir/Plans 0123456789abcdef0123456789abcdef.md')).toBe('Plans');
    expect(titleFromFileName('v1.2 notes.md')).toBe('v1.2 notes');
  });
});
