// Notion clipboard parser and the fixture sanitizer (PLAN.md P4.7, ARCHITECTURE.md §11.1).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  NOTION_FORMATS,
  normalizeNotionId,
  parseNotionClipboard,
  sanitizeClipboardFormats,
  type ClipboardSample,
} from '@mynote/import';
import {
  blockTypes,
  fragmentBlocks,
  ORDINARY_PASTE,
  preparePaste,
  validateFragment,
  type TableGrid,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const fixturesDir = join(import.meta.dirname, '../../fixtures/notion');
const fixture = (name: string) =>
  JSON.parse(readFileSync(join(fixturesDir, `${name}.json`), 'utf8')) as ClipboardSample;
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** What a paste would insert: new IDs, then the registry's checks. */
function pasted(name: string) {
  const result = parseNotionClipboard(fixture(name).formats);
  const prepared = preparePaste(result.blocks, {
    ...ORDINARY_PASTE,
    outside: () => null,
    label: (t) => result.labels[t] ?? 'Notion page',
  });
  const validated = validateFragment(blockTypes, prepared.blocks)!;
  return { result, prepared, validated };
}

describe('Notion clipboard fixtures', () => {
  const names = readdirSync(fixturesDir).filter((f) => f.endsWith('.json'));

  it('all parse without throwing, and what they give passes the registry', () => {
    expect(names.length).toBeGreaterThanOrEqual(6);
    for (const name of names) {
      const sample = JSON.parse(readFileSync(join(fixturesDir, name), 'utf8')) as ClipboardSample;
      const result = parseNotionClipboard(sample.formats);
      expect(['blocks', 'text'], name).toContain(result.kind);
      if (result.kind === 'blocks') {
        const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
        expect(validateFragment(blockTypes, prepared.blocks)!.dropped, name).toBe(0);
      }
    }
  });

  it('reads a text selection as inline content', () => {
    const result = parseNotionClipboard(fixture('text-selection').formats);
    expect(result.kind).toBe('text');
    expect(result.inline).toEqual([
      { type: 'text', text: 'He', styles: {} },
      { type: 'text', text: 'll', styles: { bold: true } },
      { type: 'text', text: 'o', styles: {} },
    ]);
  });

  it('reads two blocks with styles, colors, a link and a page mention', () => {
    const { result, validated } = pasted('two-blocks');
    expect(result.issues).toEqual([]);
    const [heading, paragraph] = validated.blocks;
    expect(heading).toMatchObject({ type: 'heading', props: { level: 2 } });
    expect(paragraph!.props).toEqual({ backgroundColor: 'yellow' });
    expect(paragraph!.content).toEqual([
      { type: 'text', text: 'See ', styles: {} },
      {
        type: 'link',
        href: 'https://example.com/docs',
        content: [{ type: 'text', text: 'docs', styles: {} }],
      },
      { type: 'text', text: ' and ', styles: {} },
      // The mentioned page is not in the paste: its mention becomes text.
      { type: 'text', text: 'Notion page', styles: {} },
      { type: 'text', text: ' in red', styles: { textColor: 'red', italic: true } },
    ]);
  });

  it('keeps the hidden children of a closed toggle (A06)', () => {
    const { result, validated } = pasted('closed-toggle');
    expect(result.issues).toEqual([]);
    const toggle = validated.blocks[0]!;
    expect(toggle.type).toBe('toggleListItem');
    expect(toggle.children.map((c) => c.type)).toEqual(['paragraph', 'checkListItem']);
    expect(toggle.children[1]!.props).toEqual({ checked: true });
  });

  it('reports children that did not come with the clipboard (A06)', () => {
    const { result, validated } = pasted('toggle-missing-children');
    expect(validated.blocks[0]!.children).toHaveLength(1);
    expect(result.issues).toEqual([
      expect.objectContaining({
        code: 'missing-child',
        message: expect.stringContaining('1 block'),
      }),
    ]);
  });

  it('reads a table with its header row, widths, rich and multi-line cells and a mention', () => {
    const { validated } = pasted('table');
    const table = validated.blocks[0]!;
    expect(table.type).toBe('table');
    const grid = table.content as TableGrid;
    expect(grid.headerRows).toBe(1);
    expect(grid.columns.map((c) => c.width)).toEqual([180, undefined]);
    expect(grid.rows).toHaveLength(3);
    expect(grid.rows[1]!.cells[0]!.content).toEqual([
      { type: 'text', text: 'Alpha', styles: { bold: true } },
    ]);
    expect(grid.rows[2]!.cells[0]!.content).toEqual([
      { type: 'text', text: 'Beta\nsecond line', styles: {} },
    ]);
    // The toggle it mentions was not copied with it.
    expect(grid.rows[1]!.cells[1]!.content).toEqual([
      { type: 'text', text: 'Notion page', styles: {} },
    ]);
  });

  it('keeps a mention between blocks copied together pointing at the copy', () => {
    const toggle = JSON.parse(fixture('closed-toggle').formats[NOTION_FORMATS.blocks]!) as {
      blocks: { blockId: string; blockSubtree: { block: Record<string, unknown> } }[];
    };
    const table = JSON.parse(fixture('table').formats[NOTION_FORMATS.blocks]!) as typeof toggle;
    const both = { ...toggle, blocks: [...toggle.blocks, ...table.blocks] };
    const result = parseNotionClipboard({ [NOTION_FORMATS.blocks]: JSON.stringify(both) });
    const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
    const newToggle = prepared.idMap.get(id(10))!;
    const grid = prepared.blocks[1]!.content as TableGrid;
    expect(grid.rows[1]!.cells[1]!.content).toEqual([{ type: 'mention', targetId: newToggle }]);
  });

  it('turns a YouTube link mention into a web mention with what Notion stored (P11.11)', () => {
    const { validated } = pasted('youtube-mention');
    expect(validated.blocks[0]!.content).toEqual([
      { type: 'text', text: 'Watch ', styles: {} },
      {
        type: 'webMention',
        url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
        title: 'A talk about notes',
        description: 'Channel name',
      },
    ]);
  });

  it('reports a database copied by reference only, never as a success (A11)', () => {
    const { result, validated } = pasted('database-reference');
    expect(result.issues.map((i) => i.code)).toEqual(['reference-only']);
    expect(validated.blocks[0]).toMatchObject({
      type: 'fallback',
      props: {
        sourceSystem: 'notion',
        sourceType: 'collection_view',
        text: 'Database (not imported)',
      },
    });
  });

  it('keeps images as placeholders with an issue and pastes callouts as callouts', () => {
    const { result, validated } = pasted('image-and-callout');
    expect(result.issues.map((i) => i.code)).toEqual(['missing-asset']);
    expect(result.assets).toEqual([{ sourceId: id(60), url: 'https://example.com/picture.png' }]);
    expect(validated.blocks.map((b) => b.type)).toEqual(['fallback', 'callout']);
    expect((validated.blocks[0]!.props as { sourceType: string }).sourceType).toBe('image');
    // The fixture's icon is the default one, so nothing is stored for it.
    expect(validated.blocks[1]).toMatchObject({
      props: {},
      content: [{ type: 'text', text: 'Remember this' }],
    });
  });
});

describe('Notion clipboard block types', () => {
  it('pastes dividers, code with its language and quotes as MyNote blocks (P11.2–P11.4)', () => {
    const records = {
      [id(1)]: { value: { id: id(1), type: 'divider' } },
      [id(2)]: {
        value: {
          id: id(2),
          type: 'code',
          properties: { title: [['const a = 1;\nconst b = 2;']], language: [['TypeScript']] },
          format: { code_wrap: false },
        },
      },
      [id(3)]: {
        value: {
          id: id(3),
          type: 'quote',
          properties: { title: [['Học, '], ['học nữa', [['b']]]] },
          content: [id(4)],
        },
      },
      [id(4)]: { value: { id: id(4), type: 'text', properties: { title: [['bên trong']] } } },
    };
    const result = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [1, 2, 3].map((n) => ({ blockId: id(n), blockSubtree: { block: records } })),
      }),
    });
    expect(result.issues).toEqual([]);
    const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
    const validated = validateFragment(blockTypes, prepared.blocks)!;
    expect(validated.dropped).toBe(0);
    const [divider, code, quote] = validated.blocks;
    expect(divider).toMatchObject({ type: 'divider', props: {}, content: null });
    expect(code).toMatchObject({
      type: 'codeBlock',
      props: { language: 'TypeScript', wrap: false },
      content: [{ type: 'text', text: 'const a = 1;\nconst b = 2;', styles: {} }],
    });
    expect(quote).toMatchObject({
      type: 'quote',
      content: [
        { type: 'text', text: 'Học, ', styles: {} },
        { type: 'text', text: 'học nữa', styles: { bold: true } },
      ],
    });
    expect(quote!.children.map((c) => c.type)).toEqual(['paragraph']);
  });

  it('pastes bookmarks, embeds, Drive files and YouTube videos as link blocks (P11.12)', () => {
    const records = {
      [id(1)]: {
        value: {
          id: id(1),
          type: 'bookmark',
          properties: {
            link: [['https://lessons.example/bai-1']],
            title: [['Bài 1']],
            description: [['Giới thiệu']],
          },
        },
      },
      [id(2)]: {
        value: {
          id: id(2),
          type: 'embed',
          properties: { source: [['https://docs.example/sheet/1']] },
          format: { display_source: 'https://docs.example/sheet/1?embed=1' },
        },
      },
      [id(3)]: {
        value: {
          id: id(3),
          type: 'video',
          properties: { source: [['https://www.youtube.com/watch?v=abcdefghijk']] },
        },
      },
      [id(4)]: {
        value: {
          id: id(4),
          type: 'drive',
          format: { drive_properties: { url: 'https://drive.example/file/1', title: 'Báo cáo' } },
        },
      },
      // A video uploaded to Notion: its address expires, so it stays a placeholder.
      [id(5)]: {
        value: {
          id: id(5),
          type: 'video',
          properties: { source: [['https://files.example/upload/clip.mp4']] },
        },
      },
    };
    const result = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [1, 2, 3, 4, 5].map((n) => ({ blockId: id(n), blockSubtree: { block: records } })),
      }),
    });
    const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
    const validated = validateFragment(blockTypes, prepared.blocks)!;
    expect(validated.dropped).toBe(0);
    expect(validated.blocks.map((b) => [b.type, b.props])).toEqual([
      [
        'bookmark',
        { url: 'https://lessons.example/bai-1', title: 'Bài 1', description: 'Giới thiệu' },
      ],
      ['bookmark', { url: 'https://docs.example/sheet/1' }],
      ['embed', { url: 'https://www.youtube.com/watch?v=abcdefghijk' }],
      ['bookmark', { url: 'https://drive.example/file/1', title: 'Báo cáo' }],
      ['fallback', expect.objectContaining({ sourceType: 'video' })],
    ]);
    expect(result.issues.map((i) => i.code)).toEqual(['missing-asset']);
  });

  it('pastes callouts with their icon, colour and blocks inside (P11.4)', () => {
    const records = {
      [id(1)]: {
        value: {
          id: id(1),
          type: 'callout',
          properties: { title: [['Cẩn thận', [['b']]]] },
          format: { page_icon: '⚠️', block_color: 'yellow_background' },
          content: [id(2)],
        },
      },
      [id(2)]: { value: { id: id(2), type: 'text', properties: { title: [['bên trong']] } } },
      // An uploaded image as the icon: MyNote shows the default one instead.
      [id(3)]: {
        value: {
          id: id(3),
          type: 'callout',
          properties: { title: [['Ảnh']] },
          format: { page_icon: 'https://example.com/icon.png', block_color: 'red' },
        },
      },
    };
    const result = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [1, 3].map((n) => ({ blockId: id(n), blockSubtree: { block: records } })),
      }),
    });
    expect(result.issues).toEqual([]);
    const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
    const validated = validateFragment(blockTypes, prepared.blocks)!;
    expect(validated.dropped).toBe(0);
    const [warning, image] = validated.blocks;
    expect(warning).toMatchObject({
      type: 'callout',
      props: { icon: '⚠️', backgroundColor: 'yellow' },
      content: [{ type: 'text', text: 'Cẩn thận', styles: { bold: true } }],
    });
    expect(warning!.children.map((c) => c.type)).toEqual(['paragraph']);
    expect(image).toMatchObject({ type: 'callout', props: { textColor: 'red' } });
    expect(image!.props).not.toHaveProperty('icon');
  });
});

describe('Notion clipboard columns (P11.6)', () => {
  const text = (n: number, title: string) => ({
    value: { id: id(n), type: 'text', properties: { title: [[title]] } },
  });

  it('pastes a column list as columns with their widths and blocks', () => {
    const records = {
      [id(1)]: { value: { id: id(1), type: 'column_list', content: [id(2), id(3), id(9)] } },
      [id(2)]: {
        value: {
          id: id(2),
          type: 'column',
          format: { column_ratio: 0.25 },
          content: [id(4), id(5)],
        },
      },
      [id(3)]: {
        value: { id: id(3), type: 'column', format: { column_ratio: 0.75 }, content: [id(6)] },
      },
      // A column with no blocks is left out.
      [id(9)]: { value: { id: id(9), type: 'column', content: [] } },
      [id(4)]: text(4, 'trái 1'),
      [id(5)]: text(5, 'trái 2'),
      [id(6)]: text(6, 'phải'),
    };
    const result = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [{ blockId: id(1), blockSubtree: { block: records } }],
      }),
    });
    expect(result.issues).toEqual([]);
    const prepared = preparePaste(result.blocks, { ...ORDINARY_PASTE, outside: () => null });
    const validated = validateFragment(blockTypes, prepared.blocks)!;
    expect(validated.dropped).toBe(0);
    const [list] = validated.blocks;
    expect(list!.type).toBe('columnList');
    expect(list!.children.map((c) => [c.type, c.props])).toEqual([
      ['column', { width: 0.5 }],
      ['column', { width: 1.5 }],
    ]);
    expect(list!.children.map((c) => c.children.length)).toEqual([2, 1]);
  });

  it('pastes the blocks of a lone column, or of a list left with one column, one after another', () => {
    const records = {
      [id(1)]: { value: { id: id(1), type: 'column_list', content: [id(2), id(3)] } },
      [id(2)]: { value: { id: id(2), type: 'column', content: [id(4)] } },
      [id(3)]: { value: { id: id(3), type: 'column', content: [] } },
      [id(4)]: text(4, 'một'),
      [id(5)]: { value: { id: id(5), type: 'column', content: [id(6)] } },
      [id(6)]: text(6, 'hai'),
    };
    const result = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [1, 5].map((n) => ({ blockId: id(n), blockSubtree: { block: records } })),
      }),
    });
    expect(result.blocks.map((b) => b.type)).toEqual(['paragraph', 'paragraph']);
  });
});

describe('Notion clipboard parser limits and bad input', () => {
  it('never throws, and reports what it could not read', () => {
    for (const raw of [
      '',
      'not json',
      '[]',
      '{"blocks": 5}',
      '{"blocks": [null, 1, {"blockId": "x"}]}',
      'null',
    ]) {
      const result = parseNotionClipboard({ [NOTION_FORMATS.blocks]: raw });
      expect(result.kind).toBe('none');
      expect(result.blocks).toEqual([]);
    }
    expect(parseNotionClipboard({ [NOTION_FORMATS.blocks]: 'not json' }).issues[0]!.code).toBe(
      'invalid-payload',
    );
    expect(parseNotionClipboard({}).kind).toBe('none');
  });

  it('refuses payloads over 8 MiB without parsing them', () => {
    const huge = `{"blocks":[],"pad":"${'x'.repeat(8 * 1024 * 1024)}"}`;
    const result = parseNotionClipboard({ [NOTION_FORMATS.blocks]: huge });
    expect(result.kind).toBe('none');
    expect(result.issues[0]).toMatchObject({
      code: 'invalid-payload',
      message: expect.stringContaining('8 MiB'),
    });
  });

  it('stops at 64 levels and at 2,000 roots', () => {
    const records: Record<string, unknown> = {};
    for (let i = 0; i < 70; i += 1) {
      records[id(i + 1)] = {
        value: {
          id: id(i + 1),
          type: 'toggle',
          properties: { title: [[`level ${i}`]] },
          content: i < 69 ? [id(i + 2)] : [],
        },
      };
    }
    const deep = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [{ blockId: id(1), blockSubtree: { block: records } }],
      }),
    });
    expect(fragmentBlocks(deep.blocks)).toHaveLength(64);
    expect(deep.issues.map((i) => i.code)).toContain('invalid-payload');

    const block = { value: { id: id(1), type: 'text', properties: { title: [['x']] } } };
    const roots = Array.from({ length: 2_100 }, () => ({
      blockId: id(1),
      blockSubtree: { block: { [id(1)]: block } },
    }));
    const wide = parseNotionClipboard({
      [NOTION_FORMATS.blocks]: JSON.stringify({ blocks: roots }),
    });
    expect(wide.blocks).toHaveLength(2_000);
    expect(wide.issues[0]!.message).toContain('2000');
  });

  it('normalizes Notion IDs and rejects anything else', () => {
    expect(normalizeNotionId('ABCDEF0123456789ABCDEF0123456789')).toBe(
      'abcdef01-2345-6789-abcd-ef0123456789',
    );
    expect(normalizeNotionId(id(5))).toBe(id(5));
    expect(normalizeNotionId('../etc')).toBeNull();
    expect(normalizeNotionId(42)).toBeNull();
  });
});

describe('clipboard sample sanitizer', () => {
  it('replaces IDs consistently and drops people, emails and signed URLs', () => {
    const a = '1a2b3c4d-1111-4222-8333-123456789abc';
    const formats = {
      [NOTION_FORMATS.blocks]: JSON.stringify({
        blocks: [
          {
            blockId: a,
            blockSubtree: {
              block: {
                [a]: {
                  value: {
                    id: a,
                    type: 'text',
                    created_by_id: 'u1',
                    parent_id: a.replace(/-/g, ''),
                  },
                },
              },
            },
          },
        ],
        notion_user: { u1: { email: 'person@example.org', name: 'Real Name' } },
      }),
      'text/html': `<a href="https://file.notion.so/f/x.png?signature=secret&expires=1">x</a> person@example.org ${a}`,
    };
    const out = sanitizeClipboardFormats(formats);
    const json = out[NOTION_FORMATS.blocks]!;
    expect(json).not.toContain(a);
    expect(json).not.toContain('Real Name');
    expect(json).not.toContain('person@');
    expect(json).not.toContain('created_by_id');
    const parsed = JSON.parse(json) as {
      blocks: {
        blockId: string;
        blockSubtree: { block: Record<string, { value: { parent_id: string } }> };
      }[];
    };
    const replaced = parsed.blocks[0]!.blockId;
    expect(replaced).toBe('00000000-0000-4000-8000-000000000001');
    expect(parsed.blocks[0]!.blockSubtree.block[replaced]!.value.parent_id).toBe(
      '00000000000040008000000000000001',
    );
    expect(out['text/html']).toBe(
      '<a href="https://file.notion.so/f/x.png">x</a> someone@example.com 00000000-0000-4000-8000-000000000001',
    );
  });
});
