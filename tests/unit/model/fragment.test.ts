// Fragments (clipboard, duplicate, import), migration IDs, table matching and the fallback block
// (PLAN.md P4.2, P4.5, P4.6, P4.7).
import {
  blockTypes,
  fragmentBlocks,
  fragmentFromEditorBlocks,
  fragmentToEditorBlocks,
  matchSequence,
  migrationId,
  ORDINARY_PASTE,
  pagesAsMentions,
  preparePaste,
  validateFragment,
  type EditorBlock,
  type FragmentBlock,
  type TableGrid,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const text = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function block(
  id: number,
  type: string,
  content: unknown,
  children: EditorBlock[] = [],
  props: Record<string, unknown> = {},
): EditorBlock {
  return { id: uuid(id), type, props: { ...text, ...props }, content, children };
}

const words = (t: string) => [{ type: 'text', text: t, styles: {} }];
const mention = (n: number) => ({ type: 'mention', props: { targetId: uuid(n) } });

describe('fragments', () => {
  // A toggle (with a child and a subpage) and a table whose cell mentions the toggle.
  const toggle = block(1, 'toggleListItem', words('Toggle'), [
    block(2, 'paragraph', [...words('child of '), mention(1)]),
    { id: uuid(3), type: 'page', props: {}, content: undefined, children: [] },
  ]);
  const table = block(4, 'table', {
    type: 'tableContent',
    columnWidths: [undefined],
    rows: [{ cells: [{ type: 'tableCell', props: {}, content: [mention(1), ...words(' see')] }] }],
  });
  table.props = { textColor: 'default' };

  it('encodes editor blocks in stored form, pages by ID only', () => {
    const fragment = fragmentFromEditorBlocks(blockTypes, [toggle, table]);
    expect(fragment.map((b) => b.type)).toEqual(['toggleListItem', 'table']);
    expect(fragment[0]!.children.map((b) => [b.id, b.type])).toEqual([
      [uuid(2), 'paragraph'],
      [uuid(3), 'page'],
    ]);
    expect(fragmentBlocks(fragment)).toHaveLength(4);
    expect(fragmentToEditorBlocks(blockTypes, fragment)[0]!.children[0]).toEqual(
      toggle.children[0],
    );
  });

  it('gives a paste new IDs and points mentions inside it at the copies (A07)', () => {
    const fragment = fragmentFromEditorBlocks(blockTypes, [toggle, table]);
    const { blocks, idMap } = preparePaste(fragment, ORDINARY_PASTE);
    const newToggle = idMap.get(uuid(1))!;
    expect(newToggle).toMatch(UUID);
    expect(newToggle).not.toBe(uuid(1));
    expect(blocks[0]!.id).toBe(newToggle);
    const child = blocks[0]!.children[0]!;
    expect(child.content).toEqual([
      ...words('child of '),
      { type: 'mention', targetId: newToggle },
    ]);
    const grid = blocks[1]!.content as TableGrid;
    expect(grid.rows[0]!.cells[0]!.content[0]).toEqual({ type: 'mention', targetId: newToggle });
    // The source fragment is not changed.
    expect((fragment[1]!.content as TableGrid).rows[0]!.cells[0]!.content[0]).toEqual({
      type: 'mention',
      targetId: uuid(1),
    });
  });

  it('keeps mentions of blocks outside the paste, or turns them into text', () => {
    const fragment = fragmentFromEditorBlocks(blockTypes, [
      block(5, 'paragraph', [mention(9), ...words('!')]),
    ]);
    expect(preparePaste(fragment, ORDINARY_PASTE).blocks[0]!.content).toEqual([
      { type: 'mention', targetId: uuid(9) },
      ...words('!'),
    ]);
    const asText = preparePaste(fragment, {
      idFor: () => uuid(50),
      outside: () => null,
      label: () => 'Elsewhere',
    });
    expect(asText.blocks[0]!.content).toEqual([...words('Elsewhere'), ...words('!')]);
  });

  it('validates a fragment from outside: unknown types, bad data, containment, limits', () => {
    const good = (n: number, children: unknown[] = []) => ({
      id: `src-${n}`,
      type: 'paragraph',
      props: {},
      content: [{ type: 'text', text: `p${n}`, styles: {} }],
      children,
    });
    const value = [
      good(1, [good(2)]),
      { id: 'x', type: 'nonsense', props: {}, content: null, children: [good(3)] },
      { ...good(4), props: { textColor: 'not-a-color' } },
      { id: 'w', type: 'workspace', props: {}, content: null, children: [] },
      // A paragraph cannot hold a page.
      good(5, [{ id: 'p', type: 'page', props: { title: '' }, content: null, children: [] }]),
    ];
    const result = validateFragment(blockTypes, value)!;
    expect(result.blocks.map((b) => b.id)).toEqual(['src-1', 'src-5']);
    expect(result.blocks[0]!.children.map((b) => b.id)).toEqual(['src-2']);
    expect(result.blocks[1]!.children).toEqual([]);
    expect(result.dropped).toBe(5);
    expect(validateFragment(blockTypes, { not: 'a list' })).toBeNull();
    expect(validateFragment(blockTypes, [{ id: 1 }])).toBeNull();

    let deep: unknown = good(0);
    for (let i = 1; i <= 70; i += 1) deep = good(i, [deep]);
    const nested = validateFragment(blockTypes, [deep])!;
    expect(fragmentBlocks(nested.blocks)).toHaveLength(64);
    expect(nested.dropped).toBe(7);
  });

  it('derives stable migration IDs from the source (A08)', async () => {
    const a = await migrationId('notion', 'space-1', 'Block-A');
    expect(a).toMatch(UUID);
    expect(a[14]).toBe('8');
    expect(await migrationId('notion', 'SPACE-1', 'block-a')).toBe(a);
    expect(await migrationId('notion', 'space-2', 'block-a')).not.toBe(a);
    expect(await migrationId('mynote', 'space-1', 'block-a')).not.toBe(a);
    // A migration ID is a valid block ID.
    const fragment: FragmentBlock[] = [
      {
        id: 'x',
        type: 'paragraph',
        props: {},
        content: [{ type: 'mention', targetId: a }],
        children: [],
      },
    ];
    expect(validateFragment(blockTypes, fragment)!.dropped).toBe(0);
  });
});

describe('pages pasted where pages may not go (the Journal, §14.3)', () => {
  it('turns pages and databases into mentions of their sources, nested ones included', () => {
    const paragraph = (id: number, content: unknown[], children: FragmentBlock[] = []) => ({
      id: uuid(id),
      type: 'paragraph',
      props: {},
      content,
      children,
    });
    const blocks: FragmentBlock[] = [
      paragraph(1, [{ type: 'text', text: 'see', styles: {} }]),
      { id: uuid(2), type: 'page', props: {}, content: null, children: [] },
      {
        ...paragraph(3, []),
        type: 'toggleListItem',
        children: [{ id: uuid(4), type: 'database', props: {}, content: null, children: [] }],
      },
      // A mention of a page in the fragment follows the page to its source.
      paragraph(5, [{ type: 'mention', targetId: uuid(2) }]),
    ];
    const sources = new Map([
      [uuid(2), uuid(20)],
      [uuid(4), uuid(40)],
    ]);
    const result = pagesAsMentions(blockTypes, blocks, sources);
    expect(result.pages).toEqual([uuid(20), uuid(40)]);
    const mention = (id: number, target: number) => ({
      id: uuid(id),
      type: 'paragraph',
      props: {},
      content: [{ type: 'mention', targetId: uuid(target) }],
      children: [],
    });
    expect(result.blocks[0]).toEqual(blocks[0]);
    expect(result.blocks[1]).toEqual(mention(2, 20));
    expect(result.blocks[2]!.children).toEqual([mention(4, 40)]);
    expect(result.blocks[3]!.content).toEqual([{ type: 'mention', targetId: uuid(20) }]);
    // What comes out is a fragment the editor accepts.
    expect(validateFragment(blockTypes, result.blocks)?.dropped).toBe(0);
  });
});

describe('sequence matching for table rows and columns', () => {
  const s = (...rows: string[]) => rows.map((r) => r.split(''));

  it('pairs similar items in order, edited ones in place, and leaves new ones unmatched', () => {
    expect(matchSequence(s('abc', 'def'), s('xyz', 'abc', 'def'))).toEqual([null, 0, 1]);
    expect(matchSequence(s('abc', 'def', 'ghi'), s('abc', 'ghi'))).toEqual([0, 2]);
    expect(matchSequence(s('abc', 'def', 'ghi'), s('abc', 'XYZ', 'ghi'))).toEqual([0, 1, 2]);
    expect(matchSequence(s('abc', 'def'), s('dXf', 'abc'))).toEqual([1, 0]);
    expect(matchSequence([], s('a'))).toEqual([null]);
  });
});

describe('fallback block', () => {
  it('keeps the source record through the editor and validates its size', () => {
    const definition = blockTypes.get('fallback')!;
    const stored = {
      props: {
        sourceSystem: 'notion',
        sourceType: 'callout',
        text: 'Remember',
        source: { id: 'n1', format: { page_icon: '💡' } },
      },
      content: null,
    };
    const decoded = definition.editor!.decode(stored);
    expect(decoded.props.source).toBe(JSON.stringify(stored.props.source));
    const encoded = definition.editor!.encode(
      { id: uuid(1), type: 'fallback', props: decoded.props, content: undefined, children: [] },
      null,
    );
    expect(encoded).toEqual(stored);
    expect(definition.text(stored)).toBe('Remember');
    expect(
      definition.props.safeParse({ ...stored.props, source: 'x'.repeat(300_000) }).success,
    ).toBe(false);
  });
});
