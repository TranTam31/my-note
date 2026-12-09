import {
  blockTypes,
  buildTree,
  encodeEditorBlock,
  rowToEditorBlock,
  UnsupportedBlockError,
  type BlockRow,
  type EditorBlock,
  type TableGrid,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const text = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Every style, a link with styled text inside, and the empty defaults BlockNote reports. */
const richContent = [
  { type: 'text', text: 'plain ', styles: {} },
  {
    type: 'text',
    text: 'all styles',
    styles: {
      bold: true,
      italic: true,
      underline: true,
      strike: true,
      textColor: 'red',
      backgroundColor: 'yellow',
    },
  },
  // Inline code takes no other style in the editor.
  { type: 'text', text: 'code', styles: { code: true } },
  {
    type: 'link',
    href: 'https://example.com/a?b=c',
    content: [
      { type: 'text', text: 'link ', styles: {} },
      { type: 'text', text: 'bold', styles: { bold: true } },
    ],
  },
  { type: 'text', text: ' Tiếng Việt có dấu', styles: { italic: true } },
];

function editorBlock(
  type: string,
  props: Record<string, unknown>,
  content: unknown = richContent,
): EditorBlock {
  return { id: uuid(1), type, props, content, children: [] };
}

/** Encodes, validates against the type's schemas, decodes, and compares with the input. */
function roundTrip(block: EditorBlock, storedType: string, previous: unknown = null) {
  const encoded = encodeEditorBlock(blockTypes, block, previous);
  expect(encoded.type).toBe(storedType);
  const definition = blockTypes.get(storedType)!;
  expect(definition.props.safeParse(encoded.props).success).toBe(true);
  if (definition.content) expect(definition.content.safeParse(encoded.content).success).toBe(true);
  const row: BlockRow = {
    id: block.id,
    type: encoded.type,
    parentId: uuid(0),
    sortKey: 'a0',
    content: encoded.content,
    props: encoded.props,
  };
  const decoded = rowToEditorBlock(blockTypes, { row, children: [] });
  return { encoded, decoded };
}

describe('text block codecs', () => {
  const cases: [string, string, Record<string, unknown>][] = [
    ['paragraph', 'paragraph', { ...text }],
    [
      'paragraph',
      'paragraph',
      { textColor: 'blue', backgroundColor: 'gray', textAlignment: 'center' },
    ],
    ['heading', 'heading', { ...text, level: 2, isToggleable: false }],
    ['heading', 'toggleHeading', { ...text, level: 3, isToggleable: true }],
    ['bulletListItem', 'bulletListItem', { ...text }],
    ['numberedListItem', 'numberedListItem', { ...text, start: 5 }],
    ['checkListItem', 'checkListItem', { ...text, checked: true }],
    ['checkListItem', 'checkListItem', { ...text, checked: false }],
    ['toggleListItem', 'toggleListItem', { ...text }],
    ['quote', 'quote', { ...text }],
  ];
  it.each(cases)('%s → %s round-trips with rich text', (editorType, storedType, props) => {
    const block = editorBlock(editorType, props);
    const { decoded } = roundTrip(block, storedType);
    expect(decoded).toEqual(block);
  });

  it('stores only what differs from the defaults', () => {
    const { encoded } = roundTrip(editorBlock('paragraph', { ...text }), 'paragraph');
    expect(encoded.props).toEqual({});
    const styles = (encoded.content as { styles: object }[])[0]!.styles;
    expect(styles).toEqual({});
  });

  it('keeps soft line breaks inside one block', () => {
    const block = editorBlock('paragraph', { ...text }, [
      { type: 'text', text: 'line 1\nline 2', styles: {} },
    ]);
    const { encoded, decoded } = roundTrip(block, 'paragraph');
    expect(
      blockTypes.get('paragraph')!.text({ props: encoded.props, content: encoded.content }),
    ).toBe('line 1\nline 2');
    expect(decoded).toEqual(block);
  });

  it('saves the open state of toggles as UI state, outside the editor props', () => {
    const block = editorBlock('toggleListItem', { ...text, open: true });
    const { encoded, decoded } = roundTrip(block, 'toggleListItem');
    expect(encoded.props).toEqual({ open: true });
    expect(decoded.props).toEqual(text);
    expect(blockTypes.get('toggleListItem')!.contentProps).not.toContain('open');
    expect(blockTypes.get('toggleHeading')!.contentProps).not.toContain('open');
  });

  it('extracts text, links and Markdown', () => {
    const definition = blockTypes.get('paragraph')!;
    const content = [
      { type: 'text', text: 'see ', styles: {} },
      { type: 'mention', targetId: uuid(9) },
      { type: 'text', text: ' and ', styles: { bold: true } },
      { type: 'link', href: 'https://x.test', content: [{ type: 'text', text: 'x', styles: {} }] },
    ];
    expect(definition.text({ props: {}, content })).toBe('see  and x');
    expect(definition.links({ props: {}, content })).toEqual([uuid(9)]);
    expect(definition.markdown({ props: {}, content }, '')).toBe(
      `see [[${uuid(9)}]] **and** [x](https://x.test)`,
    );
    expect(
      blockTypes.get('checkListItem')!.markdown({ props: { checked: true }, content: [] }, ''),
    ).toBe('- [x] ');
  });

  it('drops styles the editor cannot combine with inline code', () => {
    // Notion and Markdown allow bold or coloured code, and links around code; the editor's
    // code mark excludes every other mark, and such text made the page fail to open.
    const row: BlockRow = {
      id: uuid(1),
      type: 'paragraph',
      parentId: uuid(0),
      sortKey: 'a0',
      props: {},
      content: [
        { type: 'text', text: 'npm i', styles: { bold: true, code: true, textColor: 'red' } },
        {
          type: 'link',
          href: 'https://x.test',
          content: [{ type: 'text', text: 'docs', styles: { code: true, italic: true } }],
        },
      ],
    };
    const decoded = rowToEditorBlock(blockTypes, { row, children: [] });
    expect(decoded.content).toEqual([
      { type: 'text', text: 'npm i', styles: { code: true } },
      {
        type: 'link',
        href: 'https://x.test',
        content: [{ type: 'text', text: 'docs', styles: { italic: true } }],
      },
    ]);
  });

  it('refuses editor types MyNote does not store', () => {
    expect(() => encodeEditorBlock(blockTypes, editorBlock('video', {}), null)).toThrow(
      UnsupportedBlockError,
    );
  });
});

describe('table codec', () => {
  const editorTable = {
    type: 'tableContent',
    columnWidths: [120, undefined, 80],
    headerRows: 1,
    headerCols: 1,
    rows: [0, 1].map((r) => ({
      cells: [0, 1, 2].map((c) => ({
        type: 'tableCell',
        props: {
          backgroundColor: r === 1 && c === 2 ? 'green' : 'default',
          textColor: 'default',
          textAlignment: c === 1 ? 'right' : 'left',
        },
        content:
          r === 0 && c === 0 ? richContent : [{ type: 'text', text: `r${r}c${c}`, styles: {} }],
      })),
    })),
  };

  it('round-trips widths, header flags, cell props and rich cells, and assigns IDs', () => {
    const block = editorBlock('table', { textColor: 'default' }, editorTable);
    const { encoded, decoded } = roundTrip(block, 'table');
    const grid = encoded.content as TableGrid;
    expect(grid.columns.map((c) => c.width)).toEqual([120, undefined, 80]);
    expect(grid.headerRows).toBe(1);
    expect(grid.headerCols).toBe(1);
    const ids = [
      ...grid.columns.map((c) => c.id),
      ...grid.rows.flatMap((r) => [r.id, ...r.cells.map((c) => c.id)]),
    ];
    expect(new Set(ids).size).toBe(3 + 2 + 6);
    expect(decoded).toEqual(block);
  });

  it('keeps row, column and cell IDs across saves', () => {
    const block = editorBlock('table', { textColor: 'default' }, editorTable);
    const first = encodeEditorBlock(blockTypes, block, null).content as TableGrid;
    const edited = structuredClone(editorTable);
    edited.rows[1]!.cells[1]!.content = [{ type: 'text', text: 'changed', styles: {} }];
    edited.rows.push({ cells: edited.rows[1]!.cells });
    const second = encodeEditorBlock(blockTypes, { ...block, content: edited }, first)
      .content as TableGrid;
    expect(second.columns.map((c) => c.id)).toEqual(first.columns.map((c) => c.id));
    expect(second.rows.slice(0, 2).map((r) => r.id)).toEqual(first.rows.map((r) => r.id));
    expect(second.rows[1]!.cells.map((c) => c.id)).toEqual(first.rows[1]!.cells.map((c) => c.id));
    expect(first.rows.map((r) => r.id)).not.toContain(second.rows[2]!.id);
  });

  it('keeps the IDs of other rows and columns when one is inserted, deleted or moved', () => {
    const cellsOf = (rows: string[][]) => ({
      type: 'tableContent',
      columnWidths: rows[0]!.map(() => undefined),
      rows: rows.map((cells) => ({
        cells: cells.map((t) => ({
          type: 'tableCell',
          props: {},
          content: [{ type: 'text', text: t, styles: {} }],
        })),
      })),
    });
    const block = (rows: string[][]) =>
      editorBlock('table', { textColor: 'default' }, cellsOf(rows));
    const encode = (rows: string[][], previous: TableGrid | null) =>
      encodeEditorBlock(blockTypes, block(rows), previous).content as TableGrid;
    const first = encode(
      [
        ['a1', 'b1', 'c1'],
        ['a2', 'b2', 'c2'],
      ],
      null,
    );
    // A column inserted in the middle and a row inserted at the top.
    const second = encode(
      [
        ['', '', '', ''],
        ['a1', 'new', 'b1', 'c1'],
        ['a2', '', 'b2', 'c2'],
      ],
      first,
    );
    expect(second.rows.slice(1).map((r) => r.id)).toEqual(first.rows.map((r) => r.id));
    expect(first.rows.map((r) => r.id)).not.toContain(second.rows[0]!.id);
    const columns = second.columns.map((c) => c.id);
    expect([columns[0], columns[2], columns[3]]).toEqual(first.columns.map((c) => c.id));
    expect(first.columns.map((c) => c.id)).not.toContain(columns[1]);
    expect(second.rows[1]!.cells[3]!.id).toBe(first.rows[0]!.cells[2]!.id);
    expect(second.rows[2]!.cells[0]!.id).toBe(first.rows[1]!.cells[0]!.id);
    // Rows swapped and a cell edited: each row keeps its own ID.
    const third = encode(
      [
        ['a2', 'b2', 'edited'],
        ['a1', 'b1', 'c1'],
      ],
      first,
    );
    expect(third.rows.map((r) => r.id)).toEqual([first.rows[1]!.id, first.rows[0]!.id]);
    expect(blockTypes.get('table')!.content!.safeParse(second).success).toBe(true);
  });

  it('refuses duplicate IDs in a stored grid', () => {
    const cell = { id: uuid(3), content: [] };
    const grid = { columns: [{ id: uuid(1) }], rows: [{ id: uuid(2), cells: [cell, cell] }] };
    expect(blockTypes.get('table')!.content!.safeParse(grid).success).toBe(false);
  });
});

describe('tree', () => {
  it('rebuilds nested children from rows in sibling order', () => {
    const root = uuid(0);
    const row = (n: number, parent: number, sortKey: string): BlockRow => ({
      id: uuid(n),
      type: 'paragraph',
      parentId: uuid(parent),
      sortKey,
      content: [{ type: 'text', text: `b${n}`, styles: {} }],
      props: {},
    });
    const rows = [
      row(3, 1, 'a1'),
      row(1, 0, 'a1'),
      row(2, 0, 'a0'),
      row(4, 1, 'a0'),
      row(5, 4, 'a0'),
    ];
    const blocks = buildTree(root, rows).map((node) => rowToEditorBlock(blockTypes, node));
    expect(blocks.map((b) => b.id)).toEqual([uuid(2), uuid(1)]);
    expect(blocks[1]!.children.map((b) => b.id)).toEqual([uuid(4), uuid(3)]);
    expect(blocks[1]!.children[0]!.children.map((b) => b.id)).toEqual([uuid(5)]);
  });
});

describe('divider and code block codecs (P11.2, P11.3)', () => {
  it('round-trips a divider, which holds nothing', () => {
    const block = { id: uuid(1), type: 'divider', props: {}, content: undefined, children: [] };
    const { encoded, decoded } = roundTrip(block, 'divider');
    expect(encoded).toMatchObject({ props: {}, content: null });
    expect(decoded).toEqual(block);
    expect(blockTypes.get('divider')!.markdown({ props: {}, content: null }, '')).toBe('---');
    expect(blockTypes.get('divider')!.canContain).toBe('none');
  });

  it('keeps code as one plain run with its language, and fences it in Markdown', () => {
    const block = {
      id: uuid(1),
      type: 'codeBlock',
      props: { language: 'typescript' },
      // The editor may report several runs; styles never apply to code.
      content: [
        { type: 'text', text: 'const a = ', styles: {} },
        { type: 'text', text: '`x`;\n\tb', styles: {} },
      ],
      children: [],
    };
    const { encoded, decoded } = roundTrip(block, 'codeBlock');
    expect(encoded.props).toEqual({ language: 'typescript' });
    expect(encoded.content).toEqual([{ type: 'text', text: 'const a = `x`;\n\tb', styles: {} }]);
    expect(decoded.content).toEqual(encoded.content);
    const definition = blockTypes.get('codeBlock')!;
    expect(definition.text({ props: {}, content: encoded.content })).toBe('const a = `x`;\n\tb');
    expect(definition.markdown({ props: encoded.props, content: encoded.content }, '')).toBe(
      '```typescript\nconst a = `x`;\n\tb\n```',
    );
    // A fence longer than any run of backticks inside.
    const fenced = definition.markdown(
      { props: {}, content: [{ type: 'text', text: 'a ``` b', styles: {} }] },
      '',
    );
    expect(fenced).toBe('````\na ``` b\n````');
  });

  it('stores "Wrap code" only when it is turned off (on is the default)', () => {
    const block = {
      id: uuid(1),
      type: 'codeBlock',
      props: { language: 'shellscript', wrap: false },
      content: [{ type: 'text', text: 'ls -la', styles: {} }],
      children: [],
    };
    const { encoded, decoded } = roundTrip(block, 'codeBlock');
    expect(encoded.props).toEqual({ language: 'shellscript', wrap: false });
    expect(decoded.props).toEqual({ language: 'shellscript', wrap: false });
    const definition = blockTypes.get('codeBlock')!;
    expect(definition.props.safeParse({ wrap: true }).success).toBe(false);
  });

  it('stores an empty plain-text code block as nothing', () => {
    const block = {
      id: uuid(1),
      type: 'codeBlock',
      props: { language: 'text', wrap: true },
      content: [],
      children: [],
    };
    const { encoded, decoded } = roundTrip(block, 'codeBlock');
    expect(encoded).toMatchObject({ props: {}, content: [] });
    expect(decoded).toEqual(block);
    expect(
      blockTypes
        .get('codeBlock')!
        .content!.safeParse([{ type: 'text', text: 'x', styles: { bold: true } }]).success,
    ).toBe(false);
  });
});

describe('code languages (P11.3)', () => {
  it('opens a language under the id the editor knows, and an unknown one as plain text', () => {
    const decode = (language: string) => ({
      language: (
        blockTypes.get('codeBlock')!.editor!.decode({ props: { language }, content: [] }).props as {
          language: string;
        }
      ).language,
    });
    expect(decode('TypeScript')).toEqual({ language: 'typescript' });
    expect(decode('Plain Text')).toEqual({ language: 'text' });
    expect(decode('C++')).toEqual({ language: 'cpp' });
    expect(decode('C#')).toEqual({ language: 'csharp' });
    expect(decode('Shell')).toEqual({ language: 'shellscript' });
    expect(decode('ts')).toEqual({ language: 'typescript' });
    // Notion's names beyond the first list, as its export writes them.
    expect(decode('Docker')).toEqual({ language: 'docker' });
    expect(decode('powershell')).toEqual({ language: 'powershell' });
    expect(decode('nasm')).toEqual({ language: 'asm' });
    expect(decode('makefile')).toEqual({ language: 'make' });
    expect(decode('lisp')).toEqual({ language: 'common-lisp' });
    // The editor throws on a language its picker lacks: an unknown name opens as plain text.
    expect(decode('Agda')).toEqual({ language: 'text' });
  });
});

describe('callouts (P11.4)', () => {
  const callout = (props: Record<string, unknown>) => ({
    id: uuid(1),
    type: 'callout',
    props: { ...text, icon: '💡', ...props },
    content: [{ type: 'text', text: 'Nhớ nhé', styles: {} }],
    children: [],
  });

  it('stores the icon only when it is not the light bulb, and "" for none', () => {
    expect(roundTrip(callout({}), 'callout').encoded.props).toEqual({});
    const warning = roundTrip(callout({ icon: '⚠️', backgroundColor: 'yellow' }), 'callout');
    expect(warning.encoded.props).toEqual({ icon: '⚠️', backgroundColor: 'yellow' });
    expect(warning.decoded.props).toEqual({ ...text, icon: '⚠️', backgroundColor: 'yellow' });
    const none = roundTrip(callout({ icon: '' }), 'callout');
    expect(none.encoded.props).toEqual({ icon: '' });
    expect(none.decoded.props).toMatchObject({ icon: '' });
    // Something that is not an emoji is never stored: the callout keeps the light bulb.
    expect(roundTrip(callout({ icon: 'https://x/i.png' }), 'callout').encoded.props).toEqual({});
  });

  it('accepts emoji sequences and refuses words, addresses and long text', () => {
    const props = blockTypes.get('callout')!.props;
    for (const icon of ['🧑‍💻', '🇻🇳', '#️⃣', '❤️', '']) {
      expect(props.safeParse({ icon }).success, icon).toBe(true);
    }
    for (const icon of ['abc', 'https://example.com/i.png', '💡 x', '💡'.repeat(20), '1']) {
      expect(props.safeParse({ icon }).success, icon).toBe(false);
    }
  });

  it('reads as its text, holds blocks and writes Markdown as a quote with its icon', () => {
    const definition = blockTypes.get('callout')!;
    const content = [{ type: 'text', text: 'Nhớ nhé', styles: {} }];
    expect(definition.canContain).toBe('blocks');
    expect(definition.text({ props: {}, content })).toBe('Nhớ nhé');
    expect(definition.markdown({ props: {}, content }, '- bên trong')).toBe(
      '> 💡 Nhớ nhé\n\n- bên trong',
    );
    expect(definition.markdown({ props: { icon: '' }, content }, '')).toBe('> Nhớ nhé');
  });
});
