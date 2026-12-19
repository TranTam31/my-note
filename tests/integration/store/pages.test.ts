import { randomUUID } from 'node:crypto';
import { type BlockChange } from '@mynote/model';
import {
  createDatabase,
  createPage,
  DELETED_BLOCK_RETENTION_MS,
  duplicatePage,
  listAllPages,
  listBacklinks,
  listChildPages,
  listTrash,
  loadTree,
  locateBlock,
  moveBlock,
  moveBlocks,
  pagePath,
  purgeBlocks,
  purgeExpired,
  resolveTargets,
  restoreBlock,
  StoreError,
  trashBlock,
  turnIntoPage,
  updatePage,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import {
  countRows,
  getRow,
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

function page(ws: Workspace, parentId: string, title: string, position = {}): string {
  return createPage(ws.db, { parentId, title, position }).page.id;
}

function toggle(
  blockId: string,
  parentId: string,
  text: string,
): Extract<BlockChange, { op: 'upsert' }> {
  return {
    op: 'upsert',
    id: blockId,
    type: 'toggleListItem',
    parentId,
    sortKey: nextKey(),
    content: plain(text),
    props: {},
  };
}

function mentionParagraph(
  blockId: string,
  parentId: string,
  targetId: string,
): Extract<BlockChange, { op: 'upsert' }> {
  return {
    op: 'upsert',
    id: blockId,
    type: 'paragraph',
    parentId,
    sortKey: nextKey(),
    content: [...plain('see '), { type: 'mention', targetId }],
    props: {},
  };
}

function links(ws: Workspace): { source_id: string; target_id: string }[] {
  return ws.sqlite
    .prepare<[], { source_id: string; target_id: string }>(
      'SELECT source_id, target_id FROM block_links ORDER BY source_id, target_id',
    )
    .all();
}

describe('creating and renaming pages', () => {
  it('creates a page at the end, before or after a sibling, as one row', () => {
    const { ws } = openTestWorkspace();
    const before = countRows(ws);
    const a = page(ws, ws.rootId, 'A');
    const c = page(ws, ws.rootId, 'C');
    const b = page(ws, ws.rootId, 'B', { after: a });
    const zero = page(ws, ws.rootId, 'Zero', { before: a });
    expect(countRows(ws)).toBe(before + 4);
    expect(listChildPages(ws.db, ws.rootId).map((p) => p.title)).toEqual([
      'Getting started',
      'Zero',
      'A',
      'B',
      'C',
    ]);
    expect(getRow(ws, b)).toMatchObject({ type: 'page', text: 'B', search_text: 'B' });
    void c;
    void zero;
  });

  it('places pages only where pages may go, and refuses a taken ID', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const p = id();
    const t = id();
    apply([paragraph(p, pageId, 'text'), toggle(t, pageId, 'toggle')]);
    expectStoreError(() => createPage(ws.db, { parentId: p, title: 'x' }), 'invalid-change');
    const inToggle = createPage(ws.db, { parentId: t, title: 'In a toggle' }).page;
    expect(inToggle.parentId).toBe(t);
    expectStoreError(() => createPage(ws.db, { id: p, parentId: pageId }), 'invalid-change');
    expectStoreError(() => createPage(ws.db, { parentId: id() }), 'not-found');
  });

  it('renames a page and sets or removes its icon; the content timestamp moves', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const created = getRow(ws, pageId)!.updated_at;
    expect(
      updatePage(ws.db, { id: pageId, title: 'Đường đến', icon: '🚀' }, { now: created + 5 }),
    ).toEqual({
      id: pageId,
      title: 'Đường đến',
      icon: '🚀',
    });
    expect(getRow(ws, pageId)).toMatchObject({
      text: 'Đường đến',
      search_text: 'Dường dến',
      updated_at: created + 5,
    });
    expect(updatePage(ws.db, { id: pageId, icon: null })).toEqual({
      id: pageId,
      title: 'Đường đến',
    });
    const p = id();
    apply([paragraph(p, pageId, 'not a page')]);
    expectStoreError(() => updatePage(ws.db, { id: p, title: 'x' }), 'invalid-change');
  });

  it('sets a layout and back to the default without moving "edited"', () => {
    const { ws, pageId } = openTestWorkspace();
    updatePage(ws.db, { id: pageId, title: 'Tuần 2', icon: '📅' }, { now: 1_000 });
    const props = () => JSON.parse(getRow(ws, pageId)!.props as string) as Record<string, unknown>;

    updatePage(ws.db, { id: pageId, layout: { width: 80, align: 'left' } }, { now: 9_000 });
    expect(props()).toEqual({ title: 'Tuần 2', icon: '📅', layout: { width: 80, align: 'left' } });
    expect(getRow(ws, pageId)!.updated_at).toBe(1_000);
    expect(resolveTargets(ws.db, [pageId])[0]).toMatchObject({
      icon: '📅',
      layout: { width: 80, align: 'left' },
    });

    // Centred is the default alignment: stored as nothing.
    updatePage(ws.db, { id: pageId, layout: { width: 65, align: 'center' } });
    expect(props().layout).toEqual({ width: 65 });
    updatePage(ws.db, { id: pageId, layout: { align: 'right' } });
    expect(props().layout).toEqual({ align: 'right' });

    // Default: no layout left; an empty layout is the same.
    updatePage(ws.db, { id: pageId, layout: null });
    expect(props()).toEqual({ title: 'Tuần 2', icon: '📅' });
    expect(resolveTargets(ws.db, [pageId])[0]).not.toHaveProperty('layout');
    updatePage(ws.db, { id: pageId, layout: { align: 'center' } });
    expect(props()).toEqual({ title: 'Tuần 2', icon: '📅' });
    expect(getRow(ws, pageId)!.updated_at).toBe(1_000);

    // Out of range: refused, nothing written.
    expectStoreError(
      () => updatePage(ws.db, { id: pageId, layout: { width: 10 } }),
      'invalid-change',
    );
    expect(props()).toEqual({ title: 'Tuần 2', icon: '📅' });
  });

  it('locks and unlocks a page without moving "edited"; only pages lock', () => {
    const { ws, pageId } = openTestWorkspace();
    updatePage(ws.db, { id: pageId, title: 'Khoá' }, { now: 1_000 });
    const props = () => JSON.parse(getRow(ws, pageId)!.props as string) as Record<string, unknown>;

    updatePage(ws.db, { id: pageId, locked: true }, { now: 9_000 });
    expect(props()).toEqual({ title: 'Khoá', locked: true });
    expect(getRow(ws, pageId)!.updated_at).toBe(1_000);
    expect(resolveTargets(ws.db, [pageId])[0]).toMatchObject({ locked: true });
    expect(loadTree(ws.db, pageId).root.props).toMatchObject({ locked: true });

    // A locked page is still renamed and laid out from outside its editor (the sidebar).
    updatePage(ws.db, { id: pageId, title: 'Khoá 2', layout: { width: 80 } });
    expect(props()).toEqual({ title: 'Khoá 2', locked: true, layout: { width: 80 } });

    updatePage(ws.db, { id: pageId, locked: false }, { now: 12_000 });
    expect(props()).toEqual({ title: 'Khoá 2', layout: { width: 80 } });
    expect(resolveTargets(ws.db, [pageId])[0]).not.toHaveProperty('locked');

    const { database } = createDatabase(ws.db, { parentId: pageId, layout: 'table' });
    expectStoreError(() => updatePage(ws.db, { id: database.id, locked: true }), 'invalid-change');
  });

  it('keeps the lock on a duplicate', () => {
    const { ws, pageId } = openTestWorkspace();
    updatePage(ws.db, { id: pageId, locked: true });
    const { page: copy } = duplicatePage(ws.db, { id: pageId });
    expect(copy.props).toMatchObject({ locked: true });
  });

  it('reads Full width from a development build as the whole view, and replaces it', () => {
    const { ws, pageId } = openTestWorkspace();
    ws.sqlite
      .prepare('UPDATE blocks SET props = ? WHERE id = ?')
      .run(JSON.stringify({ title: 'Cũ', fullWidth: true }), pageId);
    expect(resolveTargets(ws.db, [pageId])[0]).toMatchObject({ layout: { width: 100 } });
    updatePage(ws.db, { id: pageId, title: 'Mới' });
    expect(JSON.parse(getRow(ws, pageId)!.props as string)).toEqual({
      title: 'Mới',
      fullWidth: true,
    });
    updatePage(ws.db, { id: pageId, layout: { width: 90 } });
    expect(JSON.parse(getRow(ws, pageId)!.props as string)).toEqual({
      title: 'Mới',
      layout: { width: 90 },
    });
  });
});

describe('moving', () => {
  it('moves a page with its subtree: one row, timestamps kept, links keep working', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const other = page(ws, ws.rootId, 'Other');
    const child = page(ws, pageId, 'Child');
    const inChild = id();
    apply([paragraph(inChild, child, 'body')], { rootId: child });
    const linker = id();
    apply([mentionParagraph(linker, other, child)], { rootId: other });
    const before = getRow(ws, child)!;

    const { previous, change } = moveBlock(ws.db, { id: child, parentId: other });
    expect(previous).toMatchObject({ id: child, parentId: pageId, sortKey: before.sort_key });
    expect(change.rows).toEqual([expect.objectContaining({ id: child, parentId: other })]);
    expect(getRow(ws, child)).toMatchObject({ parent_id: other, updated_at: before.updated_at });
    expect(loadTree(ws.db, child).rows.map((r) => r.id)).toEqual([inChild]);
    expect(resolveTargets(ws.db, [child])).toEqual([
      { id: child, state: 'live', type: 'page', title: 'Child', pageId: child },
    ]);
    expect(pagePath(ws.db, child).ancestors.map((p) => p.title)).toEqual(['Other']);

    // Undo puts it back with its old key.
    moveBlock(ws.db, { id: child, parentId: previous.parentId!, sortKey: previous.sortKey });
    expect(getRow(ws, child)).toMatchObject({ parent_id: pageId, sort_key: before.sort_key });
  });

  it('moves several selected blocks to another page in order, or none of them (P11.8)', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const [a, b, c] = [id(), id(), id()];
    apply([paragraph(a, pageId, 'A'), paragraph(b, pageId, 'B'), paragraph(c, pageId, 'C')]);
    const child = page(ws, pageId, 'Child');
    const target = page(ws, ws.rootId, 'Target');
    const kept = id();
    apply([paragraph(kept, target, 'already there')], { rootId: target });

    const change = moveBlocks(ws.db, { ids: [c, child, a], parentId: target });
    expect(change.rows.map((r) => r.id)).toEqual([c, child, a]);
    expect(loadTree(ws.db, target).rows.map((r) => r.id)).toEqual([kept, c, child, a]);
    expect(loadTree(ws.db, pageId).rows.map((r) => r.id)).toEqual([b]);

    // A move that is refused (a page into itself) leaves every block where it was.
    expectStoreError(
      () => moveBlocks(ws.db, { ids: [b, pageId], parentId: pageId }),
      'invalid-change',
    );
    expect(getRow(ws, b)!.parent_id).toBe(pageId);
  });

  it('refuses dropping a page inside itself or inside one of its subpages (A15)', () => {
    const { ws, pageId } = openTestWorkspace();
    const child = page(ws, pageId, 'Child');
    const grandchild = page(ws, child, 'Grandchild');
    expectStoreError(() => moveBlock(ws.db, { id: pageId, parentId: pageId }), 'invalid-change');
    expectStoreError(
      () => moveBlock(ws.db, { id: pageId, parentId: grandchild }),
      'invalid-change',
    );
    expectStoreError(() => moveBlock(ws.db, { id: ws.rootId, parentId: pageId }), 'invalid-change');
    expect(getRow(ws, pageId)!.parent_id).toBe(ws.rootId);
  });

  it('refuses places that may not hold the block', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const p = id();
    apply([paragraph(p, pageId, 'text')]);
    const child = page(ws, pageId, 'Child');
    expectStoreError(() => moveBlock(ws.db, { id: child, parentId: p }), 'invalid-change');
    expectStoreError(() => moveBlock(ws.db, { id: p, parentId: ws.rootId }), 'invalid-change');
  });

  it('moves a linked toggle to another page, and restores it from the trash with links intact', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const t = id();
    const inside = id();
    apply([toggle(t, pageId, 'Linked toggle'), paragraph(inside, t, 'hidden child')]);
    const elsewhere = page(ws, ws.rootId, 'Elsewhere');
    const target = page(ws, ws.rootId, 'Target');
    const linker = id();
    apply([mentionParagraph(linker, elsewhere, t)], { rootId: elsewhere });
    expect(listBacklinks(ws.db, pageId).map((b) => b.sourceId)).toEqual([linker]);

    moveBlock(ws.db, { id: t, parentId: target });
    expect(locateBlock(ws.db, t)).toEqual({ state: 'live', pageId: target, path: [] });
    expect(locateBlock(ws.db, inside)).toEqual({ state: 'live', pageId: target, path: [t] });
    expect(listBacklinks(ws.db, pageId)).toEqual([]);
    expect(listBacklinks(ws.db, target)).toEqual([
      { sourceId: linker, text: 'see ', pageId: elsewhere, pageTitle: 'Elsewhere' },
    ]);

    // The page holding it goes to the trash: the link shows "in trash", then works again.
    trashBlock(ws.db, { id: target });
    expect(resolveTargets(ws.db, [t])[0]).toMatchObject({ state: 'trash', pageId: target });
    expect(listTrash(ws.db).map((e) => e.id)).toEqual([target]);
    restoreBlock(ws.db, { id: target });
    expect(resolveTargets(ws.db, [t])[0]).toMatchObject({ state: 'live', title: 'Linked toggle' });
    expect(listBacklinks(ws.db, target).map((b) => b.sourceId)).toEqual([linker]);

    // Deleted in the editor, then brought back by undo: same ID, same links.
    apply([{ op: 'delete', id: t }], { rootId: target });
    expect(resolveTargets(ws.db, [t])[0]!.state).toBe('trash');
    apply([toggle(t, target, 'Linked toggle')], { rootId: target });
    expect(resolveTargets(ws.db, [t])[0]!.state).toBe('live');
    expect(links(ws)).toEqual([{ source_id: linker, target_id: t }]);
  });
});

describe('duplicating', () => {
  it('copies a page and its subtree with new IDs and remaps mentions inside the copy', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    updatePage(ws.db, { id: pageId, title: 'Notes', icon: '📝' });
    const t = id();
    const inside = id();
    const linker = id();
    const outsideLink = id();
    const gone = id();
    const outsider = page(ws, ws.rootId, 'Outsider');
    apply([
      toggle(t, pageId, 'Toggle'),
      paragraph(inside, t, 'inside'),
      mentionParagraph(linker, pageId, t),
      mentionParagraph(outsideLink, pageId, outsider),
      paragraph(gone, pageId, 'deleted'),
    ]);
    apply([{ op: 'delete', id: gone }]);
    const sub = page(ws, pageId, 'Sub');
    const inSub = id();
    apply([mentionParagraph(inSub, sub, inside)], { rootId: sub });
    const before = countRows(ws);

    const { page: copy, idMap, change } = duplicatePage(ws.db, { id: pageId });
    expect(change.rows).toEqual([copy]);
    expect(copy).toMatchObject({ parentId: ws.rootId, props: { title: 'Notes (1)', icon: '📝' } });
    // Live blocks only: page, toggle, child, two linkers, subpage and its paragraph.
    expect(countRows(ws) - before).toBe(7);
    expect(Object.keys(idMap)).not.toContain(gone);
    expect(new Set(Object.values(idMap)).size).toBe(7);
    // Right after the original.
    expect(listChildPages(ws.db, ws.rootId).map((p) => p.title)).toEqual([
      'Notes',
      'Notes (1)',
      'Outsider',
    ]);
    const copiedLinker = JSON.parse(getRow(ws, idMap[linker]!)!.content!) as unknown[];
    expect(copiedLinker[1]).toEqual({ type: 'mention', targetId: idMap[t] });
    const copiedOutside = JSON.parse(getRow(ws, idMap[outsideLink]!)!.content!) as unknown[];
    expect(copiedOutside[1]).toEqual({ type: 'mention', targetId: outsider });
    const copiedInSub = JSON.parse(getRow(ws, idMap[inSub]!)!.content!) as unknown[];
    expect(copiedInSub[1]).toEqual({ type: 'mention', targetId: idMap[inside] });
    expect(getRow(ws, idMap[sub]!)).toMatchObject({ parent_id: copy.id, text: 'Sub' });

    expect(duplicatePage(ws.db, { id: pageId }).page.props).toMatchObject({ title: 'Notes (2)' });
    expect(duplicatePage(ws.db, { id: copy.id }).page.props).toMatchObject({ title: 'Notes (3)' });
  });

  it('puts a pasted copy at a given place with the same title, also inside the original', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const source = page(ws, pageId, 'Source');
    const inSource = id();
    apply([paragraph(inSource, source, 'body')], { rootId: source });
    const t = id();
    const anchor = id();
    apply([toggle(t, pageId, 'Holder'), paragraph(anchor, t, 'first')]);

    const { page: copy } = duplicatePage(ws.db, {
      id: source,
      parentId: t,
      position: { after: anchor },
    });
    expect(copy).toMatchObject({ parentId: t, props: { title: 'Source' } });
    expect(
      loadTree(ws.db, pageId)
        .rows.filter((r) => r.parentId === t)
        .map((r) => r.id),
    ).toEqual([anchor, copy.id]);
    expect(loadTree(ws.db, copy.id).rows.map((r) => r.content)).toEqual([plain('body')]);

    // Into the page itself: the copy holds the body as it was before the copy.
    const { page: inner } = duplicatePage(ws.db, { id: source, parentId: source });
    expect(inner.parentId).toBe(source);
    expect(loadTree(ws.db, inner.id).rows).toHaveLength(1);
    // Places that may not hold a page are refused.
    expectStoreError(
      () => duplicatePage(ws.db, { id: source, parentId: anchor }),
      'invalid-change',
    );
  });
});

describe('cut and paste of a page', () => {
  it('brings a page deleted in one editor back at a place in another, with its ID and body', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const sub = page(ws, pageId, 'Cut me');
    const body = id();
    apply([paragraph(body, sub, 'body')], { rootId: sub });
    const other = page(ws, ws.rootId, 'Other');
    // Cut: the page block is deleted in its parent's editor (it goes to the trash).
    apply([{ op: 'delete', id: sub }]);
    expect(listTrash(ws.db).map((e) => e.id)).toEqual([sub]);

    // Without `revive`, a page in the trash cannot be moved.
    expectStoreError(() => moveBlock(ws.db, { id: sub, parentId: other }), 'not-found');
    const { change } = moveBlock(ws.db, { id: sub, parentId: other, revive: true });
    expect(change.rows).toEqual([expect.objectContaining({ id: sub, parentId: other })]);
    expect(getRow(ws, sub)).toMatchObject({ parent_id: other, deleted_at: null });
    expect(listTrash(ws.db)).toEqual([]);
    expect(loadTree(ws.db, sub).rows.map((r) => r.id)).toEqual([body]);

    // A page under a deleted toggle comes back too; ordinary blocks never do.
    const t = id();
    apply([toggle(t, pageId, 'Holder')]);
    const inToggle = page(ws, t, 'In toggle');
    apply([{ op: 'delete', id: t }]);
    moveBlock(ws.db, { id: inToggle, parentId: other, revive: true });
    expect(resolveTargets(ws.db, [inToggle])[0]!.state).toBe('live');
    expectStoreError(
      () => moveBlock(ws.db, { id: t, parentId: other, revive: true }),
      'invalid-change',
    );
    expectStoreError(
      () => moveBlock(ws.db, { id: id(), parentId: other, revive: true }),
      'not-found',
    );
  });
});

describe('trash, restore and purge', () => {
  it('lists the page the user deleted, not its subpages, and restores it in place', () => {
    const { ws, pageId } = openTestWorkspace();
    const child = page(ws, pageId, 'Child');
    page(ws, child, 'Grandchild');
    const key = getRow(ws, child)!.sort_key;
    expect(trashBlock(ws.db, { id: child }, { now: 1_000 })).toEqual({
      rows: [],
      removed: [child],
    });
    expect(listTrash(ws.db)).toEqual([
      { id: child, title: 'Child', deletedAt: 1_000, parentTitle: 'Getting started' },
    ]);
    expect(listChildPages(ws.db, pageId)).toEqual([]);
    expect(pagePath(ws.db, child).state).toBe('trash');
    expectStoreError(() => loadTree(ws.db, child), 'not-found');

    const change = restoreBlock(ws.db, { id: child });
    expect(change.rows).toEqual([
      expect.objectContaining({ id: child, parentId: pageId, sortKey: key }),
    ]);
    expect(listTrash(ws.db)).toEqual([]);
    expect(listChildPages(ws.db, pageId)).toEqual([
      { id: child, title: 'Child', hasChildren: true },
    ]);
  });

  it('restores to the end of the nearest live page when its old place is gone', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const middle = page(ws, pageId, 'Middle');
    const leaf = page(ws, middle, 'Leaf');
    const last = page(ws, pageId, 'Last');
    trashBlock(ws.db, { id: leaf });
    trashBlock(ws.db, { id: middle });
    restoreBlock(ws.db, { id: leaf });
    expect(listChildPages(ws.db, pageId).map((p) => p.title)).toEqual(['Last', 'Leaf']);
    void last;

    // Inside a deleted toggle: back to the page that held the toggle.
    const t = id();
    apply([toggle(t, pageId, 'toggle')]);
    const inToggle = page(ws, t, 'In toggle');
    trashBlock(ws.db, { id: inToggle });
    apply([{ op: 'delete', id: t }]);
    restoreBlock(ws.db, { id: inToggle });
    expect(getRow(ws, inToggle)).toMatchObject({ parent_id: pageId, deleted_at: null });

    // The top level, when every page above is gone.
    trashBlock(ws.db, { id: leaf });
    trashBlock(ws.db, { id: pageId });
    restoreBlock(ws.db, { id: leaf });
    expect(getRow(ws, leaf)).toMatchObject({ parent_id: ws.rootId, deleted_at: null });
  });

  it('purges a trashed page and its subtree; links to it show as missing', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const doomed = page(ws, pageId, 'Doomed');
    const inside = id();
    apply([paragraph(inside, doomed, 'inside'), mentionParagraph(id(), doomed, pageId)], {
      rootId: doomed,
    });
    page(ws, doomed, 'Sub');
    const linker = id();
    apply([mentionParagraph(linker, pageId, inside)]);
    const before = countRows(ws);

    expectStoreError(() => purgeBlocks(ws.db, { ids: [doomed] }), 'invalid-change');
    trashBlock(ws.db, { id: doomed });
    expect(purgeBlocks(ws.db, { ids: [doomed] })).toEqual({ purged: 4 });
    expect(countRows(ws)).toBe(before - 4);
    expect(resolveTargets(ws.db, [inside, doomed])).toEqual([
      { id: inside, state: 'missing' },
      { id: doomed, state: 'missing' },
    ]);
    expect(links(ws)).toEqual([{ source_id: linker, target_id: inside }]);
    expect(pagePath(ws.db, doomed)).toEqual({ state: 'missing', ancestors: [] });
    expect(locateBlock(ws.db, inside)).toEqual({ state: 'missing', path: [] });
  });

  it('empties the trash', () => {
    const { ws, pageId } = openTestWorkspace();
    const a = page(ws, ws.rootId, 'A');
    const b = page(ws, pageId, 'B');
    trashBlock(ws.db, { id: a });
    trashBlock(ws.db, { id: b });
    expect(purgeBlocks(ws.db, {})).toEqual({ purged: 2 });
    expect(listTrash(ws.db)).toEqual([]);
    expect(getRow(ws, a)).toBeUndefined();
  });

  it('purges ordinary blocks deleted over 30 days ago, rescuing pages inside them', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const now = Date.now();
    const old = id();
    const oldChild = id();
    const recent = id();
    const t = id();
    apply([
      paragraph(old, pageId, 'old'),
      paragraph(oldChild, old, 'old child'),
      paragraph(recent, pageId, 'recent'),
      toggle(t, pageId, 'toggle with a page'),
    ]);
    const rescued = page(ws, t, 'Rescued');
    page(ws, rescued, 'Rescued child');
    apply(
      [
        { op: 'delete', id: old },
        { op: 'delete', id: t },
      ],
      { now: now - DELETED_BLOCK_RETENTION_MS - 1 },
    );
    apply([{ op: 'delete', id: recent }], { now: now - DELETED_BLOCK_RETENTION_MS + 60_000 });

    expect(purgeExpired(ws.db, { now })).toEqual({ purged: 3, rescued: 1 });
    expect(getRow(ws, old)).toBeUndefined();
    expect(getRow(ws, oldChild)).toBeUndefined();
    expect(getRow(ws, recent)).toBeDefined();
    expect(getRow(ws, rescued)).toMatchObject({ parent_id: pageId, deleted_at: now });
    expect(listTrash(ws.db).map((e) => e.title)).toEqual(['Rescued']);
    expect(restoreBlock(ws.db, { id: rescued }).rows[0]!.parentId).toBe(pageId);
    expect(listChildPages(ws.db, rescued).map((p) => p.title)).toEqual(['Rescued child']);
  });
});

describe('turn into page', () => {
  it('keeps the ID and place; the text becomes the title and the children the body', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const t = id();
    const child = id();
    const grandchild = id();
    apply([
      toggle(t, pageId, 'Becomes a page'),
      paragraph(child, t, 'child'),
      paragraph(grandchild, child, 'grandchild'),
    ]);
    const key = getRow(ws, t)!.sort_key;
    const change = turnIntoPage(ws.db, { id: t, rootId: pageId });
    expect(change.rows).toEqual([
      {
        id: t,
        type: 'page',
        parentId: pageId,
        sortKey: key,
        content: null,
        props: { title: 'Becomes a page' },
      },
    ]);
    expect(loadTree(ws.db, pageId).rows.map((r) => r.id)).toEqual([t]);
    expect(
      loadTree(ws.db, t)
        .rows.map((r) => r.id)
        .sort(),
    ).toEqual([child, grandchild].sort());
    expect(listChildPages(ws.db, pageId)).toEqual([
      { id: t, title: 'Becomes a page', hasChildren: false },
    ]);
  });

  it('refuses blocks outside the editor, tables, and places that cannot hold pages', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const bullet = id();
    const nested = id();
    apply([
      { ...paragraph(bullet, pageId, 'bullet'), type: 'bulletListItem' },
      paragraph(nested, bullet, 'nested in a bullet'),
    ]);
    expectStoreError(() => turnIntoPage(ws.db, { id: nested, rootId: pageId }), 'invalid-change');
    const other = page(ws, ws.rootId, 'Other');
    expectStoreError(() => turnIntoPage(ws.db, { id: bullet, rootId: other }), 'invalid-change');
  });
});

describe('reads', () => {
  it('lists child pages with expanders, every page with its path, and breadcrumbs', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const a = page(ws, pageId, 'A');
    const b = page(ws, a, 'B');
    const t = id();
    apply([toggle(t, pageId, 'toggle')]);
    page(ws, t, 'In toggle');
    expect(listChildPages(ws.db, pageId)).toEqual([{ id: a, title: 'A', hasChildren: true }]);
    expect(listAllPages(ws.db, ws.rootId).map((p) => [p.title, p.path])).toEqual(
      expect.arrayContaining([
        ['Getting started', []],
        ['A', ['Getting started']],
        ['B', ['Getting started', 'A']],
        ['In toggle', ['Getting started']],
      ]),
    );
    expect(pagePath(ws.db, b)).toEqual({
      state: 'live',
      ancestors: [
        { id: pageId, title: 'Getting started' },
        { id: a, title: 'A' },
      ],
    });
    trashBlock(ws.db, { id: a });
    expect(listAllPages(ws.db, ws.rootId).map((p) => p.title)).not.toContain('B');
  });

  it('backlinks come from live blocks on other pages, including subpages', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const target = id();
    apply([
      paragraph(target, pageId, 'a block on the page'),
      mentionParagraph(id(), pageId, target),
    ]);
    const sub = page(ws, pageId, 'Sub');
    const fromSub = id();
    apply([mentionParagraph(fromSub, sub, pageId)], { rootId: sub });
    const other = page(ws, ws.rootId, 'Other');
    const fromOther = id();
    const deletedLinker = id();
    apply(
      [mentionParagraph(fromOther, other, target), mentionParagraph(deletedLinker, other, pageId)],
      {
        rootId: other,
      },
    );
    apply([{ op: 'delete', id: deletedLinker }], { rootId: other });
    expect(listBacklinks(ws.db, pageId).map((b) => [b.pageTitle, b.sourceId])).toEqual([
      ['Other', fromOther],
      ['Sub', fromSub],
    ]);
    // The subpage's own backlinks do not include links into its parent.
    expect(listBacklinks(ws.db, sub)).toEqual([]);
  });
});
