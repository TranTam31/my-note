import type { BlockRow, EditorBlock } from '@mynote/model';
import { describe, expect, it } from 'vitest';
import { ChangeTracker } from '../../../apps/desktop/src/renderer/editor/saving/change-tracker';

const ROOT = '00000000-0000-4000-8000-000000000000';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };
const block = (n: number, text: string, children: EditorBlock[] = []): EditorBlock => ({
  id: id(n),
  type: 'paragraph',
  props: { ...props },
  content: [{ type: 'text', text, styles: {} }],
  children,
});
const row = (n: number, sortKey: string): BlockRow => ({
  id: id(n),
  type: 'paragraph',
  parentId: ROOT,
  sortKey,
  content: [],
  props: {},
});

function setup(doc: EditorBlock[], rows: BlockRow[]) {
  const state = { doc };
  const tracker = new ChangeTracker({ rootId: ROOT, rows, getDocument: () => state.doc });
  return { tracker, state };
}

describe('ChangeTracker', () => {
  it('marks an inserted block and its whole subtree', () => {
    const inserted = block(2, 'pasted', [block(3, 'child', [block(4, 'grandchild')])]);
    const { tracker } = setup([block(1, 'kept'), inserted], [row(1, 'a0')]);
    tracker.record([{ type: 'insert', block: inserted }]);
    const batch = tracker.take()!;
    expect(batch.request.changes.map((c) => c.id).sort()).toEqual([id(2), id(3), id(4)]);
    expect(batch.request.rootId).toBe(ROOT);
  });

  it('ignores changes MyNote applies itself', () => {
    const { tracker } = setup([block(1, 'a')], [row(1, 'a0')]);
    tracker.withoutTracking(() => {
      expect(tracker.record([{ type: 'update', block: block(1, 'patched') }])).toBe(false);
    });
    expect(tracker.take()).toBeNull();
  });

  it('puts a batch back on rollback and records keys on commit', () => {
    const { tracker, state } = setup([block(1, 'a')], [row(1, 'a0')]);
    state.doc = [block(1, 'a'), block(2, 'new')];
    tracker.record([{ type: 'insert', block: block(2, 'new') }]);
    const first = tracker.take()!;
    first.rollback();
    expect(tracker.hasChanges).toBe(true);
    const second = tracker.take()!;
    expect(second.request.batchId).not.toBe(first.request.batchId);
    const key = (second.request.changes[0] as { sortKey: string }).sortKey;
    second.commit();

    // Saved now: an edit keeps the committed key.
    state.doc = [block(1, 'a'), block(2, 'new, edited')];
    tracker.record([{ type: 'update', block: block(2, 'new, edited') }]);
    expect(tracker.take()!.request.changes).toMatchObject([{ id: id(2), sortKey: key }]);
  });

  it('adopts rows the store wrote and forgets blocks a patch removed (§8.5)', () => {
    const { tracker, state } = setup([block(1, 'a'), block(2, 'b')], [row(1, 'a0'), row(2, 'a1')]);
    tracker.markDirty(id(2));
    tracker.forget([id(2)]);
    state.doc = [block(1, 'a')];
    expect(tracker.take()).toBeNull();
    expect(tracker.savedKeys.has(id(2))).toBe(false);

    tracker.markDirty(id(3));
    tracker.adopt({ ...row(3, 'a2'), type: 'page', props: { title: 'x' } });
    expect(tracker.hasChanges).toBe(false);
    expect(tracker.savedKeys.get(id(3))).toBe('a2');
  });

  it('sends a delete once, and nothing for a block that never reached the store', () => {
    const { tracker, state } = setup([block(1, 'a'), block(2, 'b')], [row(1, 'a0'), row(2, 'a1')]);
    state.doc = [block(1, 'a')];
    tracker.record([
      { type: 'delete', block: block(2, 'b') },
      { type: 'delete', block: block(9, 'never saved') },
    ]);
    const batch = tracker.take()!;
    expect(batch.request.changes).toEqual([{ op: 'delete', id: id(2) }]);
    batch.commit();
    tracker.record([{ type: 'delete', block: block(2, 'b') }]);
    expect(tracker.take()).toBeNull();
  });
});
