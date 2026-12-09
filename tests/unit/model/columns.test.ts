// Column layouts in the model (PLAN.md P11.6): containment, widths, codecs, Markdown and fragments.
import {
  allowsChild,
  blockTypes,
  columnWidth,
  columnWidthsFromShares,
  validateFragment,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const def = (type: string) => blockTypes.get(type)!;

describe('column containment', () => {
  it('a column list holds only columns, and a column sits only in a column list', () => {
    expect(allowsChild(def('columnList'), def('column'))).toBe(true);
    expect(allowsChild(def('columnList'), def('paragraph'))).toBe(false);
    expect(allowsChild(def('columnList'), def('page'))).toBe(false);
    for (const parent of ['page', 'paragraph', 'toggleListItem', 'callout', 'column'])
      expect(allowsChild(def(parent), def('column')), parent).toBe(false);
    expect(allowsChild(def('page'), def('columnList'))).toBe(true);
    expect(allowsChild(def('toggleListItem'), def('columnList'))).toBe(true);
  });

  it('a column holds blocks and pages, but no column list', () => {
    expect(allowsChild(def('column'), def('paragraph'))).toBe(true);
    expect(allowsChild(def('column'), def('image'))).toBe(true);
    expect(allowsChild(def('column'), def('page'))).toBe(true);
    expect(allowsChild(def('column'), def('columnList'))).toBe(false);
  });
});

describe('column widths', () => {
  it('stores a width rounded and clamped, and nothing for 1 or invalid values', () => {
    expect(columnWidth(1)).toBeUndefined();
    expect(columnWidth(1.00001)).toBeUndefined();
    expect(columnWidth(0.5)).toBe(0.5);
    expect(columnWidth(1.234567)).toBe(1.2346);
    expect(columnWidth(1_000)).toBe(20);
    expect(columnWidth(0.0001)).toBe(0.05);
    for (const bad of [0, -1, NaN, Infinity, '2', null]) expect(columnWidth(bad)).toBeUndefined();
  });

  it('turns shares of a row into widths that average 1', () => {
    expect(columnWidthsFromShares([0.5, 0.5])).toEqual([undefined, undefined]);
    expect(columnWidthsFromShares([1, 1, 1])).toEqual([undefined, undefined, undefined]);
    expect(columnWidthsFromShares([0.25, 0.75])).toEqual([0.5, 1.5]);
    expect(columnWidthsFromShares([30, 70])).toEqual([0.6, 1.4]);
    expect(columnWidthsFromShares([undefined, undefined])).toEqual([undefined, undefined]);
  });

  it('validates the stored width', () => {
    const props = def('column').props;
    expect(props.safeParse({}).success).toBe(true);
    expect(props.safeParse({ width: 1.5 }).success).toBe(true);
    expect(props.safeParse({ width: 1 }).success).toBe(false);
    expect(props.safeParse({ width: 0 }).success).toBe(false);
    expect(props.safeParse({ width: 50 }).success).toBe(false);
    expect(def('columnList').props.safeParse({ width: 2 }).success).toBe(false);
  });
});

describe('column codecs and Markdown', () => {
  it('encodes the editor width, leaving out the default', () => {
    const codec = def('column').editor!;
    const block = (width: unknown) => ({
      id: 'c',
      type: 'column',
      props: { width },
      content: undefined,
      children: [],
    });
    expect(codec.encode(block(1), null)).toEqual({ props: {}, content: null });
    expect(codec.encode(block(0.4), null)).toEqual({ props: { width: 0.4 }, content: null });
    expect(codec.decode({ props: {}, content: null })).toEqual({
      props: { width: 1 },
      content: undefined,
    });
    expect(codec.decode({ props: { width: 2 }, content: null }).props).toEqual({ width: 2 });
    expect(def('columnList').editor!.encode(block(1), null)).toEqual({ props: {}, content: null });
  });

  it('has no text of its own, and Markdown flattens columns into their blocks', () => {
    expect(def('column').text({ props: {}, content: null })).toBe('');
    expect(def('columnList').markdown({ props: {}, content: null }, 'a\n\nb')).toBe('a\n\nb');
    expect(def('column').markdown({ props: { width: 2 }, content: null }, 'a')).toBe('a');
  });
});

describe('column fragments', () => {
  const paragraph = (id: string, text: string) => ({
    id,
    type: 'paragraph',
    props: {},
    content: [{ type: 'text', text, styles: {} }],
    children: [],
  });

  it('keeps a whole column list', () => {
    const list = {
      id: 'l',
      type: 'columnList',
      props: {},
      content: null,
      children: [
        {
          id: 'c1',
          type: 'column',
          props: { width: 0.5 },
          content: null,
          children: [paragraph('a', 'A')],
        },
        { id: 'c2', type: 'column', props: {}, content: null, children: [paragraph('b', 'B')] },
      ],
    };
    const validated = validateFragment(blockTypes, [list])!;
    expect(validated.dropped).toBe(0);
    expect(validated.blocks[0]!.children.map((c) => c.id)).toEqual(['c1', 'c2']);
  });

  it('gives the blocks of a column copied on its own, and drops blocks misplaced in a list', () => {
    const column = {
      id: 'c',
      type: 'column',
      props: {},
      content: null,
      children: [paragraph('a', 'A'), paragraph('b', 'B')],
    };
    const validated = validateFragment(blockTypes, [column])!;
    expect(validated.blocks.map((b) => b.id)).toEqual(['a', 'b']);
    const misplaced = validateFragment(blockTypes, [
      { id: 'l', type: 'columnList', props: {}, content: null, children: [paragraph('x', 'X')] },
    ])!;
    expect(misplaced.blocks[0]!.children).toEqual([]);
    expect(misplaced.dropped).toBe(1);
  });
});
