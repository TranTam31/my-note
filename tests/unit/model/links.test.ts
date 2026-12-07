import {
  blockTypes,
  buildBatch,
  documentViewFromBlocks,
  duplicateTitle,
  findBlockLinkArgument,
  formatBlockLink,
  parseBlockLink,
  remapMentions,
  rowToEditorBlock,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const WS = '0b6c3c64-8f0e-4b8a-9d55-1f6c1c3e9a10';
const BLOCK = '5d2f0a4e-3b1c-4f7e-8a6d-2c9b7e1f4a33';

describe('block links', () => {
  it('formats and parses a link, lowercasing the IDs', () => {
    const link = formatBlockLink(WS, BLOCK);
    expect(link).toBe(`mynote://workspace/${WS}/block/${BLOCK}`);
    expect(parseBlockLink(link)).toEqual({ workspaceId: WS, blockId: BLOCK });
    const upper = `mynote://workspace/${WS.toUpperCase()}/block/${BLOCK.toUpperCase()}`;
    expect(parseBlockLink(upper)).toEqual({ workspaceId: WS, blockId: BLOCK });
  });

  it('refuses anything that is not exactly a link (§9.1)', () => {
    const good = formatBlockLink(WS, BLOCK);
    for (const bad of [
      `${good}?x=1`,
      `${good}#a`,
      `${good}/`,
      ` ${good}`,
      `see ${good}`,
      `mynote://workspace/${WS}/block/../../etc`,
      `mynote://workspace/${WS}/page/${BLOCK}`,
      `mynote://workspace/not-a-uuid/block/${BLOCK}`,
      `https://workspace/${WS}/block/${BLOCK}`,
      `mynote:workspace/${WS}/block/${BLOCK}`,
      'x'.repeat(300),
      42,
      null,
    ]) {
      expect(parseBlockLink(bad)).toBeNull();
    }
  });

  it('finds the link among launch arguments', () => {
    const link = formatBlockLink(WS, BLOCK);
    expect(findBlockLinkArgument(['app.exe', '--user-data-dir=C:\\x', link])).toEqual({
      workspaceId: WS,
      blockId: BLOCK,
    });
    expect(findBlockLinkArgument(['app.exe', 'mynote://evil'])).toBeNull();
    expect(findBlockLinkArgument(['app.exe'])).toBeNull();
  });
});

describe('remapping mentions', () => {
  it('remaps mentions in rich text and table cells, leaving the rest as it is', () => {
    const ids = new Map([['old', 'new']]);
    const content = [
      { type: 'text', text: 'a', styles: {} },
      { type: 'mention', targetId: 'old' },
      { type: 'mention', targetId: 'other' },
    ];
    expect(remapMentions(content, ids)).toEqual([
      { type: 'text', text: 'a', styles: {} },
      { type: 'mention', targetId: 'new' },
      { type: 'mention', targetId: 'other' },
    ]);
    const grid = {
      rows: [{ id: 'r', cells: [{ id: 'c', content: [{ type: 'mention', targetId: 'old' }] }] }],
    };
    expect(remapMentions(grid, ids).rows[0]!.cells[0]!.content[0]).toEqual({
      type: 'mention',
      targetId: 'new',
    });
    const untouched = [{ type: 'text', text: 'x', styles: {} }];
    expect(remapMentions(untouched, ids)).toBe(untouched);
    expect(remapMentions(null, ids)).toBeNull();
  });
});

describe('duplicate titles', () => {
  it('numbers from the base title with the first free number', () => {
    expect(duplicateTitle('Notes', ['Notes'])).toBe('Notes (1)');
    expect(duplicateTitle('Notes', ['Notes', 'Notes (1)', 'Notes (3)'])).toBe('Notes (2)');
    expect(duplicateTitle('Notes (1)', ['Notes', 'Notes (1)'])).toBe('Notes (2)');
    expect(duplicateTitle('', [])).toBe(' (1)');
  });
});

describe('the page block in an editor', () => {
  it('decodes to a block with no props and is saved as placement only (§7.3, §8.3)', () => {
    const page = {
      id: BLOCK,
      type: 'page',
      parentId: WS,
      sortKey: 'a0',
      content: null,
      props: { title: 'Secret title' },
    };
    const block = rowToEditorBlock(blockTypes, { row: page, children: [] });
    expect(block).toEqual({ id: BLOCK, type: 'page', props: {}, content: undefined, children: [] });
    const built = buildBatch({
      registry: blockTypes,
      rootId: WS,
      view: documentViewFromBlocks(WS, [block]),
      state: { sortKeys: new Map(), contents: new Map() },
      dirty: new Set([BLOCK]),
      deleted: new Set(),
    });
    expect(built.changes).toEqual([
      { op: 'place', id: BLOCK, parentId: WS, sortKey: expect.any(String) },
    ]);
  });

  it('lets toggles hold pages; other text blocks do not', () => {
    const page = blockTypes.get('page')!;
    expect(blockTypes.get('toggleListItem')!.canContain).toBe('pages-and-blocks');
    expect(blockTypes.get('toggleHeading')!.canContain).toBe('pages-and-blocks');
    expect(blockTypes.get('paragraph')!.canContain).toBe('blocks');
    expect(page.canContain).toBe('pages-and-blocks');
  });
});
