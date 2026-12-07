import {
  blockTypes,
  buildBatch,
  documentViewFromBlocks,
  keysBetween,
  type EditorBlock,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const ROOT = '00000000-0000-4000-8000-000000000000';
const props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };

function block(
  id: string,
  text: string,
  children: EditorBlock[] = [],
  type = 'paragraph',
): EditorBlock {
  return { id, type, props: { ...props }, content: [{ type: 'text', text, styles: {} }], children };
}

const view = (blocks: EditorBlock[]) => documentViewFromBlocks(ROOT, blocks);

const [k0, k1, k2] = keysBetween(null, null, 3) as [string, string, string];

describe('buildBatch', () => {
  it('sends one upsert for one edited block', () => {
    const doc = [block('a', 'A'), block('b', 'B edited'), block('c', 'C')];
    const state = {
      sortKeys: new Map([
        ['a', k0],
        ['b', k1],
        ['c', k2],
      ]),
      contents: new Map(),
    };
    const batch = buildBatch({
      registry: blockTypes,
      rootId: ROOT,
      view: view(doc),
      state,
      dirty: new Set(['b']),
      deleted: new Set(),
    });
    expect(batch.changes).toEqual([
      {
        op: 'upsert',
        id: 'b',
        type: 'paragraph',
        parentId: ROOT,
        sortKey: k1,
        props: {},
        content: [{ type: 'text', text: 'B edited', styles: {} }],
      },
    ]);
  });

  it('splits a block: the first keeps its key, the new one goes between its neighbors (B1)', () => {
    const doc = [block('a', 'Alpha'), block('new', 'Beta'), block('c', 'C')];
    const state = {
      sortKeys: new Map([
        ['a', k0],
        ['c', k1],
      ]),
      contents: new Map(),
    };
    const batch = buildBatch({
      registry: blockTypes,
      rootId: ROOT,
      view: view(doc),
      state,
      dirty: new Set(['a', 'new']),
      deleted: new Set(),
    });
    const byId = Object.fromEntries(batch.changes.map((c) => [c.id, c]));
    expect(byId.a).toMatchObject({ sortKey: k0 });
    const newKey = (byId.new as { sortKey: string }).sortKey;
    expect(newKey > k0 && newKey < k1).toBe(true);
    expect(batch.sortKeys.get('new')).toBe(newKey);
  });

  it('places an indented block under its new parent (B8)', () => {
    const doc = [block('a', 'A', [block('b', 'B')])];
    const state = {
      sortKeys: new Map([
        ['a', k0],
        ['b', k1],
      ]),
      contents: new Map(),
    };
    const batch = buildBatch({
      registry: blockTypes,
      rootId: ROOT,
      view: view(doc),
      state,
      dirty: new Set(['b']),
      deleted: new Set(),
    });
    expect(batch.changes).toMatchObject([{ op: 'upsert', id: 'b', parentId: 'a', sortKey: k1 }]);
  });

  it('sends deletes for saved blocks only, and treats a block that came back as a change', () => {
    const doc = [block('a', 'A'), block('back', 'restored by undo')];
    const state = {
      sortKeys: new Map([
        ['a', k0],
        ['gone', k1],
        ['back', k2],
      ]),
      contents: new Map(),
    };
    const batch = buildBatch({
      registry: blockTypes,
      rootId: ROOT,
      view: view(doc),
      state,
      dirty: new Set(),
      deleted: new Set(['gone', 'never-saved', 'back']),
    });
    expect(batch.changes).toEqual([
      expect.objectContaining({ op: 'upsert', id: 'back', sortKey: k2 }),
      { op: 'delete', id: 'gone' },
    ]);
    expect(batch.removed).toEqual(['gone']);
  });

  it('adds UI state that BlockNote keeps outside the block', () => {
    const doc = [block('t', 'Toggle', [], 'toggleListItem')];
    const state = { sortKeys: new Map([['t', k0]]), contents: new Map() };
    const batch = buildBatch({
      registry: blockTypes,
      rootId: ROOT,
      view: view(doc),
      state,
      dirty: new Set(['t']),
      deleted: new Set(),
      uiState: (b) => (b.type === 'toggleListItem' ? { open: true } : {}),
    });
    expect(batch.changes[0]).toMatchObject({ type: 'toggleListItem', props: { open: true } });
  });

  it('rewrites a clean sibling only when its key no longer fits', () => {
    // "a" and "b" both have the same key (a restore left a tie) and "b" is now before "a".
    const doc = [block('b', 'B'), block('a', 'A'), block('n', 'new')];
    const state = {
      sortKeys: new Map([
        ['a', k1],
        ['b', k1],
      ]),
      contents: new Map(),
    };
    const batch = buildBatch({
      registry: blockTypes,
      rootId: ROOT,
      view: view(doc),
      state,
      dirty: new Set(['n']),
      deleted: new Set(),
    });
    const keys = doc.map((b) => batch.sortKeys.get(b.id) ?? state.sortKeys.get(b.id)!);
    expect(keys[0]! < keys[1]! && keys[1]! < keys[2]!).toBe(true);
    expect(batch.changes.map((c) => c.id).sort()).toEqual(['a', 'n']);
  });
});
