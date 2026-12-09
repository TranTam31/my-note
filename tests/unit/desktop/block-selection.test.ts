// Block selection moves (PLAN.md P4.1, ARCHITECTURE.md §3.2 S2, S4), sets of blocks selected with
// the mouse (P11.8) and table range paste (P4.5).
import { describe, expect, it } from 'vitest';
import {
  afterDelete,
  documentOrder,
  extend,
  flipBlocks,
  isRun,
  normalize,
  rangeBetween,
  selectAll,
  selectedIds,
  single,
  step,
  toggleBlock,
  visibleOrder,
  type SelectionDoc,
} from '../../../apps/desktop/src/renderer/editor/selection/block-selection';
import {
  isGrid,
  parseTsv,
  pasteIntoTable,
  type TableContentLike,
} from '../../../apps/desktop/src/renderer/editor/clipboard/table-paste';

/**
 * root
 * ├ a
 * ├ t (toggle, open)
 * │ ├ t1
 * │ └ t2
 * ├ c (toggle, closed)
 * │ └ c1
 * ├ table
 * └ z
 */
function makeDoc(): SelectionDoc {
  const children: Record<string, string[]> = {
    root: ['a', 't', 'c', 'table', 'z'],
    t: ['t1', 't2'],
    c: ['c1'],
  };
  const parents = new Map<string, string>();
  for (const [parent, ids] of Object.entries(children))
    for (const id of ids) parents.set(id, parent);
  return {
    childIds: (id) => children[id] ?? [],
    parentId: (id) => parents.get(id),
    isCollapsed: (id) => id === 'c',
  };
}

/**
 * root
 * ├ a
 * ├ list (column list)
 * │ ├ col1 (column) ─ l1, l2
 * │ └ col2 (column) ─ r1
 * └ z
 */
function columnsDoc(): SelectionDoc {
  const children: Record<string, string[]> = {
    root: ['a', 'list', 'z'],
    list: ['col1', 'col2'],
    col1: ['l1', 'l2'],
    col2: ['r1'],
  };
  const parents = new Map<string, string>();
  for (const [parent, ids] of Object.entries(children))
    for (const id of ids) parents.set(id, parent);
  return {
    childIds: (id) => children[id] ?? [],
    parentId: (id) => parents.get(id),
    isCollapsed: () => false,
    isLayout: (id) => id.startsWith('col'),
  };
}

describe('block selection in columns (P11.6)', () => {
  it('arrows pass through columns to their blocks', () => {
    const doc = columnsDoc();
    expect(visibleOrder(doc, 'root')).toEqual(['a', 'list', 'l1', 'l2', 'r1', 'z']);
    expect(step(doc, 'root', single('l2'), 1)).toEqual(single('r1'));
    expect(step(doc, 'root', single('list'), 1)).toEqual(single('z'));
    expect(step(doc, 'root', single('l1'), -1)).toEqual(single('list'));
  });

  it('Shift+↑ past the first block of a column selects the column list', () => {
    const doc = columnsDoc();
    expect(extend(doc, 'root', single('l2'), -1)).toEqual({ anchor: 'l2', head: 'l1' });
    expect(extend(doc, 'root', single('l1'), -1)).toEqual(single('list'));
    expect(extend(doc, 'root', single('r1'), -1)).toEqual(single('list'));
  });
});

describe('sets of blocks selected with the mouse (P11.8)', () => {
  const doc = makeDoc();

  it('keeps a set canonical: present blocks, outer blocks only, in document order', () => {
    expect(documentOrder(doc, 'root')).toEqual(['a', 't', 't1', 't2', 'c', 'c1', 'table', 'z']);
    expect(normalize(doc, 'root', ['z', 't1', 'a', 'missing'])).toEqual(['a', 't1', 'z']);
    // A selected toggle carries its children.
    expect(normalize(doc, 'root', ['t2', 't', 'c1'])).toEqual(['t', 'c1']);
    // A column stands for its blocks.
    expect(normalize(columnsDoc(), 'root', ['col1', 'z'])).toEqual(['l1', 'l2', 'z']);
  });

  it('Shift+click selects from the anchor to the block, at any level', () => {
    expect(rangeBetween(doc, 'root', 'z', 't')).toEqual(['t', 'c', 'table', 'z']);
    expect(rangeBetween(doc, 'root', 't2', 't1')).toEqual(['t1', 't2']);
    // From a toggle's child to a top-level block: the blocks between, the toggle not included.
    expect(rangeBetween(doc, 'root', 't2', 'table')).toEqual(['t2', 'c', 'table']);
    expect(rangeBetween(doc, 'root', 'a', 't1')).toEqual(['a', 't']);
  });

  it('Alt+Shift+click adds or removes one block', () => {
    expect(toggleBlock(doc, 'root', ['a'], 'table')).toEqual(['a', 'table']);
    expect(toggleBlock(doc, 'root', ['a', 'table'], 'a')).toEqual(['table']);
    // Inside a selected block: already carried by it.
    expect(toggleBlock(doc, 'root', ['t'], 't1')).toEqual(['t']);
    // Around selected blocks: the outer block takes their place.
    expect(toggleBlock(doc, 'root', ['t1', 'z'], 't')).toEqual(['t', 'z']);
  });

  it('a box with Shift flips what it covers against the selection it started from', () => {
    expect(flipBlocks(doc, 'root', ['a', 't', 'z'], ['t', 'c'])).toEqual(['a', 'c', 'z']);
    expect(flipBlocks(doc, 'root', ['a'], [])).toEqual(['a']);
    expect(flipBlocks(doc, 'root', [], ['table'])).toEqual(['table']);
  });

  it('tells a run of siblings from a set that skips blocks', () => {
    expect(isRun(doc, ['a', 't', 'c'])).toBe(true);
    expect(isRun(doc, ['a', 'c'])).toBe(false);
    expect(isRun(doc, ['t1', 'z'])).toBe(false);
    expect(isRun(doc, [])).toBe(false);
    expect(afterDelete(doc, 'root', ['a', 'c'])).toBe('t');
  });
});

describe('block selection', () => {
  const doc = makeDoc();

  it('lists visible blocks, skipping the children of closed toggles', () => {
    expect(visibleOrder(doc, 'root')).toEqual(['a', 't', 't1', 't2', 'c', 'table', 'z']);
  });

  it('arrows move a single selection through visible blocks, onto a whole table (S4)', () => {
    expect(step(doc, 'root', single('a'), 1)).toEqual(single('t'));
    // A selected toggle holds its children: Down goes past them; Up from below goes into them.
    expect(step(doc, 'root', single('t'), 1)).toEqual(single('c'));
    expect(step(doc, 'root', single('t1'), 1)).toEqual(single('t2'));
    expect(step(doc, 'root', single('c'), -1)).toEqual(single('t2'));
    expect(step(doc, 'root', single('t2'), 1)).toEqual(single('c'));
    expect(step(doc, 'root', single('c'), 1)).toEqual(single('table'));
    expect(step(doc, 'root', single('z'), 1)).toEqual(single('z'));
    expect(step(doc, 'root', single('t1'), -1)).toEqual(single('t'));
    expect(step(doc, 'root', single('a'), -1)).toEqual(single('a'));
    // Down from a selected toggle with its children goes past them.
    expect(step(doc, 'root', { anchor: 'a', head: 't' }, 1)).toEqual(single('c'));
  });

  it('Shift+arrows extend among siblings, and up past the first selects the parent (S2)', () => {
    const two = extend(doc, 'root', single('t'), -1);
    expect(selectedIds(doc, two)).toEqual(['a', 't']);
    expect(selectedIds(doc, extend(doc, 'root', single('t2'), -1))).toEqual(['t1', 't2']);
    expect(extend(doc, 'root', single('t1'), -1)).toEqual(single('t'));
    expect(extend(doc, 'root', single('z'), 1)).toEqual(single('z'));
    expect(selectedIds(doc, extend(doc, 'root', { anchor: 'c', head: 'a' }, 1))).toEqual([
      't',
      'c',
    ]);
  });

  it('selects all top-level blocks, and finds the block to select after a delete', () => {
    expect(selectedIds(doc, selectAll(doc, 'root')!)).toEqual(['a', 't', 'c', 'table', 'z']);
    expect(afterDelete(doc, 'root', ['t'])).toBe('c');
    expect(afterDelete(doc, 'root', ['z'])).toBe('table');
    expect(afterDelete(doc, 'root', ['a', 't', 'c', 'table', 'z'])).toBeNull();
  });

  it('gives nothing for a range whose blocks are gone or no longer siblings', () => {
    expect(selectedIds(doc, { anchor: 'a', head: 't1' })).toEqual([]);
    expect(selectedIds(doc, single('missing'))).toEqual([]);
  });
});

describe('table range paste', () => {
  it('reads tab-separated text with quoted cells, as spreadsheets write it', () => {
    expect(parseTsv('a\tb\nc\td\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(parseTsv('"two\nlines"\t"say ""hi"""\r\nx\t')).toEqual([
      ['two\nlines', 'say "hi"'],
      ['x', ''],
    ]);
    expect(isGrid(parseTsv('a\tb'))).toBe(true);
    expect(isGrid(parseTsv('just\nlines'))).toBe(false);
  });

  const cell = (text: string) => ({
    type: 'tableCell' as const,
    props: { backgroundColor: 'red', textColor: 'default', textAlignment: 'left' },
    content: [{ type: 'text', text, styles: {} }],
  });
  const table: TableContentLike = {
    type: 'tableContent',
    columnWidths: [100, undefined],
    rows: [{ cells: [cell('a'), cell('b')] }, { cells: [cell('c'), cell('d')] }],
  };
  const text = (t: TableContentLike) =>
    t.rows.map((r) =>
      r.cells.map((c) => {
        const content = (Array.isArray(c) ? c : c.content) as { text: string }[];
        return content.map((i) => i.text).join('');
      }),
    );

  it('fills from the caret cell and grows the table, keeping cell colors', () => {
    const { content, clipped } = pasteIntoTable(table, { row: 1, column: 1 }, [
      ['1', '2'],
      ['3', '4'],
    ]);
    expect(clipped).toBeNull();
    expect(text(content)).toEqual([
      ['a', 'b', ''],
      ['c', '1', '2'],
      ['', '3', '4'],
    ]);
    expect(content.columnWidths).toEqual([100, undefined, undefined]);
    expect(
      (content.rows[1]!.cells[1] as unknown as { props: { backgroundColor: string } }).props
        .backgroundColor,
    ).toBe('red');
    // The original is not changed.
    expect(text(table)).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('stays within the limits and says what was left out', () => {
    const grid = Array.from({ length: 5 }, (_, r) =>
      Array.from({ length: 5 }, (_, c) => `${r}${c}`),
    );
    const { content, clipped } = pasteIntoTable(table, { row: 0, column: 0 }, grid, {
      maxRows: 3,
      maxColumns: 4,
      maxCells: 100,
    });
    expect(content.rows).toHaveLength(3);
    expect(content.rows[0]!.cells).toHaveLength(4);
    expect(clipped).toEqual({ rows: 2, columns: 1 });
    const byCells = pasteIntoTable(table, { row: 0, column: 0 }, grid, {
      maxRows: 10,
      maxColumns: 10,
      maxCells: 10,
    });
    expect(byCells.clipped).toEqual({ rows: 3, columns: 0 });
  });
});
