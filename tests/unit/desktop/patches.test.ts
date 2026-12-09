import { blockTypes, documentViewFromBlocks, type BlockRow, type EditorBlock } from '@mynote/model';
import { describe, expect, it } from 'vitest';
import {
  alreadyPlaced,
  planPatch,
  showsOtherData,
} from '../../../apps/desktop/src/renderer/editor/saving/patches';

const ROOT = 'root';
const props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };
const para = (id: string, children: EditorBlock[] = []): EditorBlock => ({
  id,
  type: 'paragraph',
  props: { ...props },
  content: [],
  children,
});
const pageBlock = (id: string): EditorBlock => ({
  id,
  type: 'page',
  props: {},
  content: undefined,
  children: [],
});
const pageRow = (id: string, parentId: string, sortKey: string): BlockRow => ({
  id,
  type: 'page',
  parentId,
  sortKey,
  content: null,
  props: { title: id },
});

function plan(
  doc: EditorBlock[],
  keys: Record<string, string>,
  rows: BlockRow[],
  removed: string[] = [],
) {
  return planPatch({
    rootId: ROOT,
    view: documentViewFromBlocks(ROOT, doc),
    sortKeys: new Map(Object.entries(keys)),
    registry: blockTypes,
    change: { rows, removed },
  });
}

describe('store patches for open editors (§8.5)', () => {
  it('inserts a new page among its siblings by key', () => {
    const doc = [para('a'), para('c')];
    const keys = { a: 'a0', c: 'a2' };
    expect(plan(doc, keys, [pageRow('b', ROOT, 'a1')])).toEqual([
      {
        kind: 'place',
        row: pageRow('b', ROOT, 'a1'),
        anchor: { before: 'c' },
        present: false,
        replace: false,
      },
    ]);
    expect(plan(doc, keys, [pageRow('z', ROOT, 'a9')])[0]).toMatchObject({
      anchor: { after: 'c' },
    });
    expect(plan(doc, keys, [pageRow('0', ROOT, 'Zz')])[0]).toMatchObject({
      anchor: { before: 'a' },
    });
  });

  it('keeps unsaved blocks attached to the block before them', () => {
    const doc = [para('a'), para('new'), para('c')];
    expect(plan(doc, { a: 'a0', c: 'a2' }, [pageRow('b', ROOT, 'a1')])[0]).toMatchObject({
      anchor: { before: 'c' },
    });
  });

  it('becomes the only child of a block in the editor, and ignores parents it does not show', () => {
    const doc = [para('toggle')];
    expect(plan(doc, { toggle: 'a0' }, [pageRow('p', 'toggle', 'a0')])[0]).toMatchObject({
      anchor: { parentId: 'toggle' },
    });
    expect(plan(doc, { toggle: 'a0' }, [pageRow('p', 'elsewhere', 'a0')])).toEqual([]);
  });

  it('removes blocks that left or were deleted, and moves blocks already shown', () => {
    const doc = [para('a'), pageBlock('p'), para('c')];
    const keys = { a: 'a0', p: 'a1', c: 'a2' };
    expect(plan(doc, keys, [], ['p'])).toEqual([{ kind: 'remove', id: 'p' }]);
    expect(plan(doc, keys, [pageRow('p', 'other-page', 'a0')])).toEqual([
      { kind: 'remove', id: 'p' },
    ]);
    const moved = plan(doc, keys, [pageRow('p', ROOT, 'a3')]);
    expect(moved).toEqual([
      expect.objectContaining({
        kind: 'place',
        anchor: { after: 'c' },
        present: true,
        replace: false,
      }),
    ]);
    const view = documentViewFromBlocks(ROOT, doc);
    expect(alreadyPlaced(view, ROOT, 'p', moved[0] as never)).toBe(false);
    const same = plan(doc, keys, [pageRow('p', ROOT, 'a1')]);
    expect(alreadyPlaced(view, ROOT, 'p', same[0] as never)).toBe(true);
  });

  it('replaces a block whose stored type changed (Turn into → Page)', () => {
    const doc = [para('a', [para('child')])];
    expect(plan(doc, { a: 'a0', child: 'a0' }, [pageRow('a', ROOT, 'a0')])[0]).toMatchObject({
      kind: 'place',
      present: true,
      replace: true,
    });
  });
});

describe('showsOtherData (P11.10)', () => {
  const row = (content: unknown): BlockRow => ({
    id: 'p',
    type: 'paragraph',
    parentId: ROOT,
    sortKey: 'a0',
    content,
    props: {},
  });
  const shown: EditorBlock = {
    ...para('p'),
    content: [{ type: 'text', text: 'x^2', styles: { code: true } }],
  };

  it('is true when a block changed in place, such as code that became an equation', () => {
    expect(showsOtherData(blockTypes, shown, row([{ type: 'equation', expression: 'x^2' }]))).toBe(
      true,
    );
  });

  it('is false when the editor already shows what is stored, and for page blocks', () => {
    expect(
      showsOtherData(
        blockTypes,
        shown,
        row([{ type: 'text', text: 'x^2', styles: { code: true } }]),
      ),
    ).toBe(false);
    expect(showsOtherData(blockTypes, pageBlock('q'), pageRow('q', ROOT, 'a0'))).toBe(false);
  });
});
