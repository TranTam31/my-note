import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildTree, keyBetween, type BlockChange } from '@mynote/model';
import {
  applyChanges,
  APPLIED_BATCH_RETENTION_MS,
  checkWorkspace,
  DATABASE_FILE,
  listChildPages,
  loadTree,
  openWorkspace,
  STARTER_PAGE_TITLE,
  StoreError,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';
import {
  countRows,
  getRow,
  insertPage,
  nextKey,
  openTestWorkspace,
  paragraph,
  plain,
} from '../../helpers/workspace';

const id = () => randomUUID();

function expectStoreError(fn: () => unknown, code: string): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(StoreError);
  expect((caught as StoreError).code).toBe(code);
}

describe('workspace content', () => {
  it('creates one root and a starter page, once', () => {
    const { ws, dir, pageId } = openTestWorkspace({ check: false });
    expect(checkWorkspace(ws.db, ws.sqlite)).toEqual([]);
    const pages = listChildPages(ws.db, ws.rootId);
    expect(pages).toEqual([{ id: pageId, title: STARTER_PAGE_TITLE, hasChildren: false }]);
    expect(getRow(ws, ws.rootId)).toMatchObject({ type: 'workspace', parent_id: null });
    ws.close();

    const again = openWorkspace({ dir, migrationsFolder: STORE_MIGRATIONS });
    try {
      expect(again.rootId).toBe(ws.rootId);
      expect(listChildPages(again.db, again.rootId)).toHaveLength(1);
      expect(checkWorkspace(again.db, again.sqlite)).toEqual([]);
    } finally {
      again.close();
    }
  });
});

describe('loadTree', () => {
  it('loads the live subtree of a page, stopping below child pages', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [a, b, a1, gone] = [id(), id(), id(), id()];
    apply([
      paragraph(a, pageId, 'A', 'a1'),
      paragraph(b, pageId, 'B', 'a0'),
      paragraph(a1, a, 'A.1'),
      paragraph(gone, pageId, 'gone'),
    ]);
    apply([{ op: 'delete', id: gone }]);
    const child = insertPage(ws, pageId, 'Child');
    const hidden = id();
    apply([paragraph(hidden, child, 'inside the child page')], { rootId: child });

    const { root, rows } = loadTree(ws.db, pageId);
    expect(root.id).toBe(pageId);
    expect(rows.map((r) => r.id).sort()).toEqual([a, b, a1, child].sort());
    const tree = buildTree(pageId, rows);
    expect(tree.map((n) => n.row.id)).toEqual([b, a, child]);
    expect(tree[1]!.children.map((n) => n.row.id)).toEqual([a1]);
    expect(tree[0]!.row.content).toEqual(plain('B'));
  });

  it('loads any block as a root, for example a toggle', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [toggle, inside, outside] = [id(), id(), id()];
    apply([
      {
        op: 'upsert',
        id: toggle,
        type: 'toggleListItem',
        parentId: pageId,
        sortKey: nextKey(),
        content: plain('T'),
        props: {},
      },
      paragraph(inside, toggle, 'in'),
      paragraph(outside, pageId, 'out'),
    ]);
    const { root, rows } = loadTree(ws.db, toggle);
    expect(root.type).toBe('toggleListItem');
    expect(rows.map((r) => r.id)).toEqual([inside]);
  });

  it('breaks sort key ties by ID', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const ids = [id(), id(), id()];
    apply(ids.map((x) => paragraph(x, pageId, x, 'a0')));
    const tree = buildTree(pageId, loadTree(ws.db, pageId).rows);
    expect(tree.map((n) => n.row.id)).toEqual([...ids].sort());
  });

  it('reports when the page was created and when its own content last changed', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const before = loadTree(ws.db, pageId);
    expect(before.editedAt).toBeGreaterThanOrEqual(before.createdAt);
    const later = before.editedAt + 60_000;
    const [a, a1] = [id(), id()];
    apply([paragraph(a, pageId, 'A')], { now: later });
    apply([paragraph(a1, a, 'A.1')], { now: later + 1_000 });
    expect(loadTree(ws.db, pageId)).toMatchObject({
      createdAt: before.createdAt,
      editedAt: later + 1_000,
    });

    // A page inside has its own times; its content does not count for its parent.
    const child = insertPage(ws, pageId, 'Child');
    apply([paragraph(id(), child, 'inside')], { rootId: child, now: later + 900_000 });
    expect(loadTree(ws.db, pageId).editedAt).toBe(later + 1_000);
    expect(loadTree(ws.db, child).editedAt).toBe(later + 900_000);
  });

  it('refuses a deleted or missing root', () => {
    const { ws } = openTestWorkspace();
    expectStoreError(() => loadTree(ws.db, id()), 'not-found');
  });
});

describe('applyChanges', () => {
  it('returns the first result for a resent batch and applies it once', () => {
    const { ws, pageId } = openTestWorkspace();
    const batchId = id();
    const request = { batchId, rootId: pageId, changes: [paragraph(id(), pageId, 'once')] };
    const first = applyChanges(ws.db, request, { now: 1_000 });
    const rows = countRows(ws);
    const second = applyChanges(ws.db, request, { now: 2_000 });
    expect(second).toEqual(first);
    expect(first.rowsWritten).toBe(1);
    expect(countRows(ws)).toBe(rows);
    expect(getRow(ws, request.changes[0]!.id)!.updated_at).toBe(1_000);
  });

  it('refuses a resent batch ID with different changes', () => {
    const { ws, pageId } = openTestWorkspace();
    const batchId = id();
    const block = id();
    applyChanges(ws.db, { batchId, rootId: pageId, changes: [paragraph(block, pageId, 'one')] });
    expectStoreError(
      () =>
        applyChanges(ws.db, {
          batchId,
          rootId: pageId,
          changes: [paragraph(block, pageId, 'two')],
        }),
      'batch-conflict',
    );
    expect(JSON.parse(getRow(ws, block)!.content!)).toEqual(plain('one'));
  });

  it('saves a batch that lists new children before their new parent (paste, Tab under a new block)', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [parent, child, grandchild, existing] = [id(), id(), id(), id()];
    apply([paragraph(existing, pageId, 'existing')]);
    // Tab moves an existing block under a block that is new in the same batch.
    apply([
      { ...paragraph(existing, parent, 'existing'), sortKey: 'a0' },
      paragraph(grandchild, child, 'grandchild'),
      { ...paragraph(child, parent, 'child'), sortKey: 'a1' },
      paragraph(parent, pageId, 'parent'),
    ]);
    const tree = buildTree(pageId, loadTree(ws.db, pageId).rows);
    expect(tree.map((n) => n.row.id)).toEqual([parent]);
    expect(tree[0]!.children.map((n) => n.row.id)).toEqual([existing, child]);
    expect(tree[0]!.children[1]!.children.map((n) => n.row.id)).toEqual([grandchild]);
  });

  it('refuses invalid props, invalid content and unknown types, writing nothing', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const before = countRows(ws);
    const good = paragraph(id(), pageId, 'good');
    expectStoreError(
      () => apply([good, { ...paragraph(id(), pageId, 'x'), props: { textColor: 'chartreuse' } }]),
      'invalid-change',
    );
    expectStoreError(
      () =>
        apply([good, { ...paragraph(id(), pageId, 'x'), content: [{ type: 'text', text: 1 }] }]),
      'invalid-change',
    );
    expectStoreError(
      () => apply([good, { ...paragraph(id(), pageId, 'x'), type: 'video' }]),
      'invalid-change',
    );
    expectStoreError(
      () => apply([{ ...paragraph(id(), pageId, 'x'), type: 'heading', props: { level: 4 } }]),
      'invalid-change',
    );
    expect(countRows(ws)).toBe(before);
  });

  it('refuses containment the registry does not allow', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const table = id();
    const para = id();
    apply([
      {
        op: 'upsert',
        id: table,
        type: 'table',
        parentId: pageId,
        sortKey: nextKey(),
        props: {},
        content: {
          columns: [{ id: id() }],
          rows: [{ id: id(), cells: [{ id: id(), content: plain('c') }] }],
        },
      },
      paragraph(para, pageId, 'p'),
    ]);
    // Nothing goes inside a simple table.
    expectStoreError(() => apply([paragraph(id(), table, 'inside a table')]), 'invalid-change');
    // A page may not sit inside a paragraph.
    const child = insertPage(ws, pageId, 'Child');
    expectStoreError(
      () => apply([{ op: 'place', id: child, parentId: para, sortKey: nextKey() }]),
      'invalid-change',
    );
    // A block with children cannot turn into a table.
    const holder = id();
    apply([paragraph(holder, pageId, 'holder'), paragraph(id(), holder, 'kid')]);
    expectStoreError(
      () =>
        apply([
          {
            op: 'upsert',
            id: holder,
            type: 'table',
            parentId: pageId,
            sortKey: getRow(ws, holder)!.sort_key,
            props: {},
            content: { columns: [], rows: [] },
          },
        ]),
      'invalid-change',
    );
    // Pages are created and renamed by their own operations, never upserted from an editor.
    expectStoreError(
      () =>
        apply([
          {
            op: 'upsert',
            id: id(),
            type: 'page',
            parentId: pageId,
            sortKey: nextKey(),
            props: { title: 'x' },
            content: null,
          },
        ]),
      'invalid-change',
    );
  });

  it('saves columns side by side, and refuses columns outside a column list (P11.6)', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [list, left, right, a, b] = [id(), id(), id(), id(), id()];
    const block = (bid: string, type: string, parentId: string, props = {}) => ({
      op: 'upsert' as const,
      id: bid,
      type,
      parentId,
      sortKey: nextKey(),
      props,
      content: null,
    });
    apply([
      block(list, 'columnList', pageId),
      block(left, 'column', list, { width: 0.6 }),
      block(right, 'column', list, { width: 1.4 }),
      paragraph(a, left, 'trái'),
      paragraph(b, right, 'phải'),
    ]);
    const tree = buildTree(pageId, loadTree(ws.db, pageId).rows);
    const shown = tree.find((n) => n.row.id === list)!;
    expect(shown.children.map((c) => [c.row.type, c.row.props])).toEqual([
      ['column', { width: 0.6 }],
      ['column', { width: 1.4 }],
    ]);
    // A page may sit in a column, as in Notion.
    const child = insertPage(ws, pageId, 'Trong cột');
    apply([{ op: 'place', id: child, parentId: right, sortKey: nextKey() }]);
    // A column outside a column list, a block directly in a list, a list in a column: refused.
    expectStoreError(() => apply([block(id(), 'column', pageId)]), 'invalid-change');
    expectStoreError(() => apply([paragraph(id(), list, 'lạc chỗ')]), 'invalid-change');
    expectStoreError(() => apply([block(id(), 'columnList', left)]), 'invalid-change');
    expectStoreError(() => apply([block(id(), 'column', list, { width: 1 })]), 'invalid-change');
  });

  it('refuses cycles, in the store and within one batch', () => {
    const { pageId, apply } = openTestWorkspace();
    const [a, b, c] = [id(), id(), id()];
    apply([paragraph(a, pageId, 'a'), paragraph(b, a, 'b'), paragraph(c, b, 'c')]);
    expectStoreError(() => apply([paragraph(a, c, 'a')]), 'invalid-change');
    expectStoreError(() => apply([paragraph(a, a, 'a')]), 'invalid-change');
    const [x, y] = [id(), id()];
    expectStoreError(() => apply([paragraph(x, y, 'x'), paragraph(y, x, 'y')]), 'invalid-change');
  });

  it('refuses changes outside the page being saved', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const other = insertPage(ws, ws.rootId, 'Other');
    const foreign = id();
    apply([paragraph(foreign, other, 'foreign')], { rootId: other });
    expectStoreError(
      () => apply([paragraph(foreign, other, 'edited from another page')]),
      'invalid-change',
    );
    expectStoreError(() => apply([paragraph(foreign, pageId, 'stolen')]), 'invalid-change');
    expectStoreError(() => apply([{ op: 'delete', id: foreign }]), 'invalid-change');
    expectStoreError(() => apply([{ op: 'delete', id: pageId }]), 'invalid-change');
  });

  it('soft deletes and restores the same ID on re-insert', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [block, child] = [id(), id()];
    apply([paragraph(block, pageId, 'keep me'), paragraph(child, block, 'child')], { now: 1_000 });
    apply([{ op: 'delete', id: block }], { now: 2_000 });
    expect(getRow(ws, block)!.deleted_at).toBe(2_000);
    expect(loadTree(ws.db, pageId).rows.map((r) => r.id)).toEqual([]);

    const sortKey = getRow(ws, block)!.sort_key;
    apply([paragraph(block, pageId, 'keep me', sortKey)], { now: 3_000 });
    const row = getRow(ws, block)!;
    expect(row.deleted_at).toBeNull();
    expect(row.created_at).toBe(1_000);
    expect(row.updated_at).toBe(1_000);
    expect(
      loadTree(ws.db, pageId)
        .rows.map((r) => r.id)
        .sort(),
    ).toEqual([block, child].sort());
  });

  it('keeps updated_at for moves and UI-state props, bumps it for content and content props', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [toggle, todo, other] = [id(), id(), id()];
    const toggleChange = (props: object, sortKey = 'a0', parentId = pageId): BlockChange => ({
      op: 'upsert',
      id: toggle,
      type: 'toggleListItem',
      parentId,
      sortKey,
      content: plain('T'),
      props,
    });
    const todoChange = (checked: boolean, text = 'todo'): BlockChange => ({
      op: 'upsert',
      id: todo,
      type: 'checkListItem',
      parentId: pageId,
      sortKey: 'a1',
      content: plain(text),
      props: { checked },
    });
    apply([toggleChange({}), todoChange(false), paragraph(other, pageId, 'other', 'a2')], {
      now: 1_000,
    });

    expect(apply([toggleChange({ open: true })], { now: 2_000 })).toBe(1);
    expect(apply([toggleChange({ open: true }, 'a3')], { now: 3_000 })).toBe(1);
    expect(apply([toggleChange({ open: true }, 'a0', other)], { now: 4_000 })).toBe(1);
    expect(getRow(ws, toggle)).toMatchObject({ updated_at: 1_000, parent_id: other });
    expect(JSON.parse(getRow(ws, toggle)!.props)).toEqual({ open: true });

    apply([todoChange(true)], { now: 5_000 });
    expect(getRow(ws, todo)!.updated_at).toBe(5_000);
    apply([todoChange(true, 'todo, edited')], { now: 6_000 });
    expect(getRow(ws, todo)!.updated_at).toBe(6_000);
    // A child's change does not touch its parent.
    apply([paragraph(id(), other, 'new child')], { now: 7_000 });
    expect(getRow(ws, other)!.updated_at).toBe(1_000);
  });

  it('writes one row for one changed block and none for unchanged ones', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const blocks = Array.from({ length: 5 }, (_, i) =>
      paragraph(id(), pageId, `block ${i}`, `a${i}`),
    );
    apply(blocks);
    ws.sqlite.exec(`
      CREATE TEMP TABLE writes (n INTEGER);
      CREATE TEMP TRIGGER count_updates AFTER UPDATE ON blocks BEGIN INSERT INTO writes VALUES (1); END;
      CREATE TEMP TRIGGER count_inserts AFTER INSERT ON blocks BEGIN INSERT INTO writes VALUES (1); END;`);
    const changed = { ...blocks[2]!, content: plain('block 2, edited') };
    expect(apply([changed])).toBe(1);
    expect(apply([...blocks.slice(0, 2), changed])).toBe(0);
    expect(ws.sqlite.prepare<[], { n: number }>('SELECT count(*) AS n FROM writes').get()!.n).toBe(
      1,
    );
  });

  it('rebuilds links for the changed block only', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [a, b, target] = [id(), id(), id()];
    const mention = (block: string, text: string) => ({
      ...paragraph(block, pageId, text),
      content: [...plain(text), { type: 'mention', targetId: target }],
    });
    apply([paragraph(target, pageId, 'target'), mention(a, 'a'), mention(b, 'b')]);
    const links = () =>
      ws.sqlite
        .prepare<[], { source_id: string; target_id: string }>(
          'SELECT source_id, target_id FROM block_links ORDER BY source_id',
        )
        .all();
    expect(links()).toEqual(
      [
        { source_id: a, target_id: target },
        { source_id: b, target_id: target },
      ].sort((x, y) => (x.source_id < y.source_id ? -1 : 1)),
    );
    apply([paragraph(a, pageId, 'a without mention', getRow(ws, a)!.sort_key)]);
    expect(links()).toEqual([{ source_id: b, target_id: target }]);
  });

  it('indexes text for search, folding Vietnamese accents and đ', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const block = id();
    apply([paragraph(block, pageId, 'Đường đến trường')]);
    expect(getRow(ws, block)).toMatchObject({
      text: 'Đường đến trường',
      search_text: 'Dường dến trường',
    });
    const hits = ws.sqlite
      .prepare<[], { id: string }>(
        "SELECT b.id FROM blocks_fts f JOIN blocks b ON b.seq = f.rowid WHERE blocks_fts MATCH 'duong den'",
      )
      .all();
    expect(hits.map((h) => h.id)).toEqual([block]);
  });

  it('prunes applied batches older than seven days', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    apply([paragraph(id(), pageId, 'old')], { now: 1_000 });
    apply([paragraph(id(), pageId, 'new')], { now: 1_000 + APPLIED_BATCH_RETENTION_MS + 1 });
    expect(
      ws.sqlite.prepare<[], { n: number }>('SELECT count(*) AS n FROM applied_batches').get()!.n,
    ).toBe(1);
  });

  it('keeps an acknowledged batch when the process dies right after', () => {
    const { ws, dir, pageId, apply } = openTestWorkspace();
    const block = id();
    apply([paragraph(block, pageId, 'durable')]);
    // Copy the files as they are on disk now, without closing the connection: what a crash leaves.
    const { dir: crashDir, cleanup } = makeTempDir();
    try {
      for (const suffix of ['', '-wal']) {
        const file = join(dir, DATABASE_FILE + suffix);
        if (existsSync(file)) copyFileSync(file, join(crashDir, DATABASE_FILE + suffix));
      }
      mkdirSync(crashDir, { recursive: true });
      const reopened = openWorkspace({ dir: crashDir, migrationsFolder: STORE_MIGRATIONS });
      try {
        expect(getRow(reopened, block)?.text).toBe('durable');
        expect(checkWorkspace(reopened.db, reopened.sqlite)).toEqual([]);
      } finally {
        reopened.close();
      }
    } finally {
      cleanup();
    }
    expect(ws.workspaceId).toBeTruthy();
  });

  it('accepts sort keys generated between neighbors', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [first, last, middle] = [id(), id(), id()];
    const k1 = keyBetween(null, null);
    const k2 = keyBetween(k1, null);
    apply([paragraph(first, pageId, '1', k1), paragraph(last, pageId, '3', k2)]);
    apply([paragraph(middle, pageId, '2', keyBetween(k1, k2))]);
    expect(buildTree(pageId, loadTree(ws.db, pageId).rows).map((n) => n.row.id)).toEqual([
      first,
      middle,
      last,
    ]);
  });
});
