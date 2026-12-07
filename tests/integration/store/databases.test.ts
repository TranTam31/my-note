// Databases and records in the store (PLAN.md P5.1, P5.4, P5.5; ARCHITECTURE.md §6.7, §8.7).
import { randomUUID } from 'node:crypto';
import {
  addOption,
  addProperty,
  addView,
  changePropertyType,
  updateView,
  type BlockChange,
  type DatabaseProps,
} from '@mynote/model';
import {
  addRecord,
  createDatabase,
  createPage,
  duplicatePage,
  getRecord,
  listTrash,
  loadTree,
  moveBlock,
  pagePath,
  purgeExpired,
  queryDatabase,
  restoreBlock,
  StoreError,
  trashBlock,
  updateDatabase,
  updatePage,
  updateRecord,
  type Workspace,
} from '@mynote/store';
import { describe, expect, it } from 'vitest';
import { countRows, getRow, openTestWorkspace, paragraph } from '../../helpers/workspace';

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

function newDatabase(ws: Workspace, parentId: string, layout: 'table' | 'list' = 'table') {
  const { database } = createDatabase(ws.db, { parentId, layout, id: id() });
  const props = database.props as DatabaseProps;
  const status = props.properties.find((p) => p.type === 'status')!;
  return { id: database.id, props, status, options: status.options!.map((o) => o.id) };
}

function titles(ws: Workspace, databaseId: string, viewId?: string): string[] {
  return queryDatabase(ws.db, { id: databaseId, viewId }).records.map((r) => r.title);
}

describe('creating databases and records', () => {
  it('creates a database as one row, and records as one row each', () => {
    const { ws, pageId } = openTestWorkspace();
    const before = countRows(ws);
    const db = newDatabase(ws, pageId, 'list');
    expect(countRows(ws)).toBe(before + 1);
    expect(getRow(ws, db.id)).toMatchObject({ type: 'database', parent_id: pageId });
    expect(db.props.views[0]!.layout).toBe('list');
    addRecord(ws.db, { databaseId: db.id, title: 'One' });
    addRecord(ws.db, {
      databaseId: db.id,
      title: 'Two',
      values: { [db.status.id]: db.options[1] },
    });
    expect(countRows(ws)).toBe(before + 3);
    expect(titles(ws, db.id)).toEqual(['One', 'Two']);
    // Records are not loaded with the page that holds the database (§8.1).
    expect(loadTree(ws.db, pageId).rows.map((r) => r.id)).toContain(db.id);
    expect(loadTree(ws.db, pageId).rows.some((r) => r.parentId === db.id)).toBe(false);
  });

  it('refuses values that do not fit the schema, and records outside databases', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    expectStoreError(
      () => addRecord(ws.db, { databaseId: db.id, values: { [db.status.id]: 'nope' } }),
      'invalid-change',
    );
    expectStoreError(
      () => addRecord(ws.db, { databaseId: db.id, values: { unknown: 'x' } }),
      'invalid-change',
    );
    expectStoreError(() => addRecord(ws.db, { databaseId: pageId }), 'invalid-change');
    const page = createPage(ws.db, { parentId: pageId, title: 'Plain' }).page.id;
    expectStoreError(() => updateRecord(ws.db, { id: page, values: {} }), 'invalid-change');
    expect(getRecord(ws.db, { id: page })).toBeNull();
    // An ordinary block cannot go inside a database; a page can (a record).
    expectStoreError(
      () => createDatabase(ws.db, { parentId: db.id, layout: 'table' }),
      'invalid-change',
    );
  });

  it('nests a page inside a record inside a database inside a page (D5)', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const { record } = addRecord(ws.db, { databaseId: db.id, title: 'Record' });
    const inner = createPage(ws.db, { parentId: record.id, title: 'Inner' }).page.id;
    expect(pagePath(ws.db, inner).ancestors.map((a) => [a.title, a.database ?? false])).toEqual([
      ['Getting started', false],
      ['', true],
      ['Record', false],
    ]);
  });
});

describe('record values', () => {
  it('sets and clears values in one row without touching the body (D3)', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const { record } = addRecord(ws.db, { databaseId: db.id, title: 'Task' });
    const body = id();
    apply([paragraph(body, record.id, 'body text')], { rootId: record.id });
    const bodyBefore = getRow(ws, body);
    const result = updateRecord(
      ws.db,
      { id: record.id, values: { [db.status.id]: db.options[2] } },
      { now: Date.now() + 1_000 },
    );
    expect(result.values).toEqual({ [db.status.id]: db.options[2] });
    expect(getRow(ws, body)).toEqual(bodyBefore);
    expect(getRecord(ws.db, { id: record.id })!.values).toEqual({ [db.status.id]: db.options[2] });
    updateRecord(ws.db, { id: record.id, values: { [db.status.id]: null } });
    expect(JSON.parse(getRow(ws, record.id)!.props)).toEqual({ title: 'Task' });
    // The title is the page title.
    updatePage(ws.db, { id: record.id, title: 'Renamed' });
    updateRecord(ws.db, { id: record.id, values: { [db.status.id]: db.options[0] } });
    expect(JSON.parse(getRow(ws, record.id)!.props)).toEqual({
      title: 'Renamed',
      values: { [db.status.id]: db.options[0] },
    });
  });

  it('moves the record to its new group when Status changes (D3)', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const viewId = db.props.views[0]!.id;
    updateDatabase(ws.db, {
      id: db.id,
      views: updateView(db.props, viewId, { groupBy: db.status.id }).views,
    });
    const { record } = addRecord(ws.db, {
      databaseId: db.id,
      title: 'Task',
      values: { [db.status.id]: db.options[0] },
    });
    const group = () =>
      queryDatabase(ws.db, { id: db.id }).records.find((r) => r.id === record.id)!.group;
    expect(group()).toBe(db.options[0]);
    updateRecord(ws.db, { id: record.id, values: { [db.status.id]: db.options[1] } });
    expect(group()).toBe(db.options[1]);
    expect(queryDatabase(ws.db, { id: db.id }).groups!.map((g) => g.count)).toEqual([0, 1, 0]);
  });
});

describe('schema and views', () => {
  it('writes only the database block, moving updated_at for the schema but not views', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const records = [1, 2, 3].map(
      (n) => addRecord(ws.db, { databaseId: db.id, title: `R${n}` }).record.id,
    );
    const recordRows = () => records.map((r) => getRow(ws, r));
    const before = recordRows();
    const created = getRow(ws, db.id)!.updated_at;
    const later = created + 10_000;
    const withView = addView(db.props, 'list').db;
    updateDatabase(ws.db, { id: db.id, views: withView.views }, { now: later });
    expect(getRow(ws, db.id)!.updated_at).toBe(created);
    const { db: withProperty } = addProperty(withView, 'number', 'Points');
    updateDatabase(
      ws.db,
      { id: db.id, properties: withProperty.properties, views: withProperty.views },
      { now: later },
    );
    expect(getRow(ws, db.id)!.updated_at).toBe(later);
    updateDatabase(ws.db, { id: db.id, title: 'Tasks' });
    expect(getRow(ws, db.id)).toMatchObject({ text: 'Tasks' });
    expect(recordRows()).toEqual(before);
  });

  it('refuses a schema or view that does not hold together', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    expectStoreError(
      () => updateDatabase(ws.db, { id: db.id, properties: [db.status] }),
      'invalid-change',
    );
    expectStoreError(
      () =>
        updateDatabase(ws.db, {
          id: db.id,
          views: [{ ...db.props.views[0]!, groupBy: 'missing' }],
        }),
      'invalid-change',
    );
    expectStoreError(() => updateDatabase(ws.db, { id: pageId, title: 'x' }), 'invalid-change');
  });

  it('keeps filters, sorts and grouping when a view changes layout (D2)', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const viewId = db.props.views[0]!.id;
    let props = updateView(db.props, viewId, {
      groupBy: db.status.id,
      sorts: [{ propertyId: db.props.properties[0]!.id, direction: 'desc' }],
      filters: [{ id: 'f1', propertyId: db.status.id, operator: 'isNot', value: db.options[2]! }],
    });
    props = updateView(props, viewId, { layout: 'list' });
    props = updateView(props, viewId, { layout: 'table' });
    const saved = updateDatabase(ws.db, { id: db.id, views: props.views });
    expect(saved.views[0]).toMatchObject({
      layout: 'table',
      groupBy: db.status.id,
      sorts: [{ direction: 'desc' }],
      filters: [{ id: 'f1' }],
    });
  });

  it('hides filtered records without deleting them (D4), reading values under a new type', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const withTag = addProperty(db.props, 'select', 'Tag');
    const tags = withTag.propertyId;
    const withRed = addOption(withTag.db, tags, 'red');
    const red = withRed.optionId;
    const props = withRed.db;
    updateDatabase(ws.db, { id: db.id, properties: props.properties, views: props.views });
    addRecord(ws.db, { databaseId: db.id, title: 'Red', values: { [tags]: red } });
    addRecord(ws.db, { databaseId: db.id, title: 'Plain' });
    const viewId = props.views[0]!.id;
    const filtered = updateView(props, viewId, {
      filters: [{ id: 'f', propertyId: tags, operator: 'is', value: red }],
    });
    updateDatabase(ws.db, { id: db.id, views: filtered.views });
    const before = countRows(ws);
    expect(titles(ws, db.id)).toEqual(['Red']);
    expect(countRows(ws)).toBe(before);
    updateDatabase(ws.db, { id: db.id, views: props.views });
    expect(titles(ws, db.id)).toEqual(['Red', 'Plain']);
    // Select → text: the stored option ID reads as its name; nothing is rewritten.
    const asText = changePropertyType(props, tags, 'text');
    updateDatabase(ws.db, { id: db.id, properties: asText.properties, views: asText.views });
    expect(queryDatabase(ws.db, { id: db.id }).records[0]!.values[tags]).toBe('red');
  });

  it('pages a large view with "Load more"', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    for (let i = 0; i < 120; i += 1) addRecord(ws.db, { databaseId: db.id, title: `R${i}` });
    const first = queryDatabase(ws.db, { id: db.id });
    expect(first).toMatchObject({ total: 120, hasMore: true });
    expect(first.records).toHaveLength(50);
    const rest = queryDatabase(ws.db, { id: db.id, offset: 100, limit: 50 });
    expect(rest.records.map((r) => r.title)).toEqual(
      Array.from({ length: 20 }, (_, i) => `R${i + 100}`),
    );
    expect(rest.hasMore).toBe(false);
  });
});

describe('the page that holds a database', () => {
  it('saving a paragraph on it writes no database or record rows', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const records = [1, 2].map(
      (n) => addRecord(ws.db, { databaseId: db.id, title: `R${n}` }).record.id,
    );
    const p = id();
    expect(apply([paragraph(p, pageId, 'first')])).toBe(1);
    const watched = () => [db.id, ...records].map((r) => getRow(ws, r));
    const before = watched();
    const edit: BlockChange = {
      ...paragraph(p, pageId, 'edited'),
      sortKey: getRow(ws, p)!.sort_key,
    };
    expect(apply([edit])).toBe(1);
    expect(watched()).toEqual(before);
  });

  it('a hosting editor saves the database block as placement only', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    expectStoreError(
      () =>
        apply([
          {
            op: 'upsert',
            id: db.id,
            type: 'database',
            parentId: pageId,
            sortKey: 'a5',
            content: null,
            props: db.props,
          },
        ]),
      'invalid-change',
    );
    const t = id();
    apply([{ ...paragraph(t, pageId, 'toggle'), type: 'toggleListItem' }]);
    expect(apply([{ op: 'place', id: db.id, parentId: t, sortKey: 'a0' }])).toBe(1);
    expect(getRow(ws, db.id)!.parent_id).toBe(t);
    // Deleted in the editor, then undone: the same database with its records comes back.
    addRecord(ws.db, { databaseId: db.id, title: 'Kept' });
    apply([{ op: 'delete', id: db.id }]);
    expect(getRow(ws, db.id)!.deleted_at).not.toBeNull();
    apply([{ op: 'place', id: db.id, parentId: t, sortKey: 'a0' }]);
    expect(titles(ws, db.id)).toEqual(['Kept']);
  });
});

describe('records in the trash and copies (P5.5)', () => {
  it('trashes and restores a record into its database', () => {
    const { ws, pageId } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const { record } = addRecord(ws.db, { databaseId: db.id, title: 'Gone soon' });
    addRecord(ws.db, { databaseId: db.id, title: 'Stays' });
    trashBlock(ws.db, { id: record.id });
    expect(titles(ws, db.id)).toEqual(['Stays']);
    expect(listTrash(ws.db).map((t) => t.title)).toEqual(['Gone soon']);
    restoreBlock(ws.db, { id: record.id });
    expect(titles(ws, db.id)).toEqual(['Gone soon', 'Stays']);
    trashBlock(ws.db, { id: record.id });
    expectStoreError(() => getRecord(ws.db, { id: record.id }), 'not-found');
  });

  it('duplicates a database with its records and their bodies', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    updateDatabase(ws.db, { id: db.id, title: 'Tasks' });
    const { record } = addRecord(ws.db, {
      databaseId: db.id,
      title: 'Task',
      values: { [db.status.id]: db.options[1] },
    });
    apply([paragraph(id(), record.id, 'notes')], { rootId: record.id });
    const before = countRows(ws);
    const { page: copy } = duplicatePage(ws.db, { id: db.id });
    expect(countRows(ws)).toBe(before + 3);
    expect(copy).toMatchObject({ type: 'database', parentId: pageId });
    expect((copy.props as DatabaseProps).title).toBe('Tasks (1)');
    const copied = queryDatabase(ws.db, { id: copy.id }).records;
    expect(copied.map((r) => [r.title, r.values[db.status.id]])).toEqual([['Task', db.options[1]]]);
    expect(copied[0]!.id).not.toBe(record.id);
  });

  it('a cut database comes back with its ID when pasted on another page', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    apply([{ op: 'delete', id: db.id }]);
    const other = createPage(ws.db, { parentId: ws.rootId, title: 'Other' }).page.id;
    moveBlock(ws.db, { id: db.id, parentId: other, revive: true });
    expect(getRow(ws, db.id)).toMatchObject({ parent_id: other, deleted_at: null });
  });

  it('records of a long-deleted database are rescued to the trash, not purged', () => {
    const { ws, pageId, apply } = openTestWorkspace();
    const db = newDatabase(ws, pageId);
    const { record } = addRecord(ws.db, { databaseId: db.id, title: 'Rescued' });
    const deletedAt = Date.now();
    apply([{ op: 'delete', id: db.id }], { now: deletedAt });
    purgeExpired(ws.db, { now: deletedAt + 31 * 24 * 60 * 60 * 1000 });
    expect(getRow(ws, db.id)).toBeUndefined();
    expect(getRow(ws, record.id)).toMatchObject({ parent_id: pageId });
    expect(listTrash(ws.db).map((t) => t.title)).toEqual(['Rescued']);
  });
});
