// Database schema, values, view queries and schema editing (PLAN.md P5.1–P5.4, ARCHITECTURE.md §6.7).
import {
  addOption,
  addProperty,
  addView,
  blockTypes,
  changePropertyType,
  checkValueForWrite,
  createDatabaseProps,
  databasePropsSchema,
  deleteOption,
  deleteProperty,
  deleteView,
  foldText,
  isCalendarDate,
  matchesFilter,
  moveColumn,
  queryRecords,
  readValue,
  setColumnVisible,
  setColumnWidth,
  titleProperty,
  updateView,
  valuesForNewRecord,
  viewColumns,
  type DatabaseProperty,
  type DatabaseProps,
  type RecordInput,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

/** A database with Name, Status, Tags, Points, Due and Done, and one table view. */
function sample() {
  const created = createDatabaseProps('table', 'Tasks');
  const status = created.properties[1]!;
  const [todo, doing, done] = status.options!;
  const withTags = addProperty(created, 'multiSelect', 'Tags');
  const tags = withTags.propertyId;
  const withRed = addOption(withTags.db, tags, 'red');
  const withBlue = addOption(withRed.db, tags, 'blue');
  const withPoints = addProperty(withBlue.db, 'number', 'Points');
  const withDue = addProperty(withPoints.db, 'date', 'Due');
  const withDone = addProperty(withDue.db, 'checkbox', 'Done');
  const withNotes = addProperty(withDone.db, 'text', 'Notes');
  const db = withNotes.db;
  return {
    db,
    view: db.views[0]!,
    ids: {
      status: status.id,
      tags,
      points: withPoints.propertyId,
      due: withDue.propertyId,
      checked: withDone.propertyId,
      notes: withNotes.propertyId,
    },
    options: {
      todo: todo!.id,
      doing: doing!.id,
      done: done!.id,
      red: withRed.optionId,
      blue: withBlue.optionId,
    },
  };
}

let key = 0;
function record(title: string, values: RecordInput['values'] = {}): RecordInput {
  key += 1;
  return { id: `r${String(key).padStart(4, '0')}`, title, sortKey: `a${key}`, values };
}

describe('database schema', () => {
  it('creates a database with a title and a Status property, and validates it', () => {
    const db = createDatabaseProps('list', 'Projects');
    expect(db.properties.map((p) => [p.name, p.type])).toEqual([
      ['Name', 'title'],
      ['Status', 'status'],
    ]);
    expect(db.properties[1]!.options!.map((o) => o.group)).toEqual([
      'todo',
      'inProgress',
      'complete',
    ]);
    expect(db.views).toMatchObject([{ layout: 'list', filters: [], sorts: [] }]);
    expect(databasePropsSchema.safeParse(db).success).toBe(true);
    expect(blockTypes.get('database')!.props.safeParse(db).success).toBe(true);
    expect(blockTypes.get('database')!.text({ props: db, content: null })).toBe('Projects');
  });

  it('refuses inconsistent schemas and views', () => {
    const { db, ids } = sample();
    const bad = (next: unknown) => expect(databasePropsSchema.safeParse(next).success).toBe(false);
    bad({ ...db, properties: db.properties.filter((p) => p.type !== 'title') });
    bad({ ...db, properties: [...db.properties, { id: 'x', name: 'T', type: 'title' }] });
    bad({ ...db, properties: [...db.properties, db.properties[1]] });
    bad({ ...db, views: [] });
    bad(updateView(db, db.views[0]!.id, { groupBy: ids.notes }));
    bad(
      updateView(db, db.views[0]!.id, {
        filters: [{ id: 'f', propertyId: ids.points, operator: 'contains', value: 'x' }],
      }),
    );
    bad(updateView(db, db.views[0]!.id, { sorts: [{ propertyId: 'gone', direction: 'asc' }] }));
    bad({
      ...db,
      properties: db.properties.map((p) =>
        p.type === 'status' ? { ...p, options: [{ id: 'o', name: 'x', color: 'red' }] } : p,
      ),
    });
  });
});

describe('record values', () => {
  const { db, ids, options } = sample();
  const prop = (id: string) => db.properties.find((p) => p.id === id)!;

  it('checks written values strictly and clears with null', () => {
    expect(checkValueForWrite(prop(ids.points), 3.5)).toEqual({ ok: true, value: 3.5 });
    expect(checkValueForWrite(prop(ids.points), '3').ok).toBe(false);
    expect(checkValueForWrite(prop(ids.status), options.doing)).toEqual({
      ok: true,
      value: options.doing,
    });
    expect(checkValueForWrite(prop(ids.status), 'nope').ok).toBe(false);
    expect(checkValueForWrite(prop(ids.tags), [options.red, options.red])).toEqual({
      ok: true,
      value: [options.red],
    });
    expect(checkValueForWrite(prop(ids.tags), []).ok && 'cleared').toBe('cleared');
    expect(checkValueForWrite(prop(ids.due), '2026-02-29').ok).toBe(false);
    expect(checkValueForWrite(prop(ids.due), '2028-02-29')).toEqual({
      ok: true,
      value: '2028-02-29',
    });
    expect(checkValueForWrite(prop(ids.checked), false)).toEqual({ ok: true, value: null });
    expect(checkValueForWrite(prop(ids.notes), '')).toEqual({ ok: true, value: null });
    expect(checkValueForWrite(titleProperty(db), 'x').ok).toBe(false);
  });

  it('reads values written under another type leniently', () => {
    const tags = prop(ids.tags);
    const asText: DatabaseProperty = { ...tags, type: 'text' };
    expect(readValue(asText, [options.red, options.blue])).toBe('red, blue');
    expect(readValue({ ...prop(ids.notes), type: 'number' }, ' 42 ')).toBe(42);
    expect(readValue({ ...prop(ids.notes), type: 'number' }, 'many')).toBeNull();
    expect(readValue(prop(ids.status), [options.todo])).toBe(options.todo);
    expect(readValue(prop(ids.checked), undefined)).toBe(false);
    expect(readValue(prop(ids.due), '07/12/2026')).toBeNull();
    expect(isCalendarDate('2026-12-07')).toBe(true);
    expect(foldText('Đường Việt')).toBe('duong viet');
  });
});

describe('view queries (§6.7)', () => {
  const { db, view, ids, options } = sample();
  const records = [
    record('Bảo trì máy', {
      [ids.status]: options.doing,
      [ids.points]: 3,
      [ids.due]: '2026-12-10',
    }),
    record('Alpha', { [ids.status]: options.todo, [ids.tags]: [options.red], [ids.points]: 1 }),
    record('', { [ids.points]: 2, [ids.checked]: true }),
    record('beta', {
      [ids.status]: options.done,
      [ids.tags]: [options.red, options.blue],
      [ids.due]: '2026-12-01',
    }),
  ];
  const titles = (result: ReturnType<typeof queryRecords>) => result.records.map((r) => r.title);

  it('keeps manual order without sorts and returns pages with "more"', () => {
    expect(titles(queryRecords(db, view, records))).toEqual(['Bảo trì máy', 'Alpha', '', 'beta']);
    const first = queryRecords(db, view, records, { limit: 3 });
    expect(first).toMatchObject({ total: 4, hasMore: true });
    expect(titles(queryRecords(db, view, records, { offset: 3, limit: 3 }))).toEqual(['beta']);
  });

  it('matches text ignoring case and Vietnamese accents', () => {
    const filtered = (value: string, operator: 'contains' | 'is' = 'contains') =>
      titles(
        queryRecords(
          db,
          { ...view, filters: [{ id: 'f', propertyId: titleProperty(db).id, operator, value }] },
          records,
        ),
      );
    expect(filtered('bao TRI')).toEqual(['Bảo trì máy']);
    expect(filtered('ALPHA', 'is')).toEqual(['Alpha']);
  });

  it('needs every filter to match, and an unfinished filter hides nothing', () => {
    const result = queryRecords(
      db,
      {
        ...view,
        filters: [
          { id: 'a', propertyId: ids.tags, operator: 'contains', value: options.red },
          { id: 'b', propertyId: ids.points, operator: 'isEmpty' },
          { id: 'c', propertyId: ids.status, operator: 'is' },
        ],
      },
      records,
    );
    expect(titles(result)).toEqual(['beta']);
    const notRed = matchesFilter(
      db.properties.find((p) => p.id === ids.tags)!,
      { id: 'n', propertyId: ids.tags, operator: 'notContains', value: options.red },
      null,
    );
    expect(notRed).toBe(true);
  });

  it('compares dates as days and numbers as numbers', () => {
    const before = queryRecords(
      db,
      {
        ...view,
        filters: [{ id: 'd', propertyId: ids.due, operator: 'onOrBefore', value: '2026-12-01' }],
      },
      records,
    );
    expect(titles(before)).toEqual(['beta']);
    const big = queryRecords(
      db,
      { ...view, filters: [{ id: 'n', propertyId: ids.points, operator: 'gte', value: 2 }] },
      records,
    );
    expect(titles(big)).toEqual(['Bảo trì máy', '']);
  });

  it('sorts empty values last in both directions, options in option order', () => {
    const by = (propertyId: string, direction: 'asc' | 'desc') =>
      titles(queryRecords(db, { ...view, sorts: [{ propertyId, direction }] }, records));
    expect(by(ids.points, 'asc')).toEqual(['Alpha', '', 'Bảo trì máy', 'beta']);
    expect(by(ids.points, 'desc')).toEqual(['Bảo trì máy', '', 'Alpha', 'beta']);
    expect(by(ids.status, 'asc')).toEqual(['Alpha', 'Bảo trì máy', 'beta', '']);
    expect(by(ids.status, 'desc')).toEqual(['beta', 'Bảo trì máy', 'Alpha', '']);
    expect(by(titleProperty(db).id, 'asc')).toEqual(['Alpha', 'Bảo trì máy', 'beta', '']);
    // A checkbox is never empty.
    expect(by(ids.checked, 'desc')[0]).toBe('');
  });

  it('groups in option order with every option listed and the empty group last', () => {
    const result = queryRecords(db, { ...view, groupBy: ids.status }, records);
    expect(result.groups).toEqual([
      { key: options.todo, count: 1 },
      { key: options.doing, count: 1 },
      { key: options.done, count: 1 },
      { key: '', count: 1 },
    ]);
    expect(result.records.map((r) => r.group)).toEqual([
      options.todo,
      options.doing,
      options.done,
      '',
    ]);
    const empty = queryRecords(db, { ...view, groupBy: ids.status }, records.slice(1, 2));
    expect(empty.groups!.map((g) => g.count)).toEqual([1, 0, 0]);
  });

  it('returns values as the current schema reads them', () => {
    const changed = changePropertyType(db, ids.points, 'text');
    const result = queryRecords(changed, changed.views[0]!, records.slice(0, 1));
    expect(result.records[0]!.values[ids.points]).toBe('3');
  });

  it('gives a new record the values of its group and of equality filters', () => {
    const grouped = {
      ...view,
      groupBy: ids.status,
      filters: [
        { id: 'a', propertyId: ids.tags, operator: 'contains' as const, value: options.blue },
        { id: 'b', propertyId: ids.points, operator: 'gt' as const, value: 5 },
        { id: 'c', propertyId: ids.checked, operator: 'is' as const, value: true },
      ],
    };
    expect(valuesForNewRecord(db, grouped, options.done)).toEqual({
      title: '',
      values: { [ids.tags]: [options.blue], [ids.checked]: true, [ids.status]: options.done },
    });
    expect(valuesForNewRecord(db, grouped, '').values[ids.status]).toBeUndefined();
  });
});

describe('schema editing', () => {
  it('adds, renames, retypes and deletes properties, keeping views consistent', () => {
    const { db, ids, options } = sample();
    const viewId = db.views[0]!.id;
    let next: DatabaseProps = updateView(db, viewId, {
      groupBy: ids.status,
      filters: [{ id: 'f', propertyId: ids.status, operator: 'is', value: options.done }],
      sorts: [{ propertyId: ids.status, direction: 'asc' }],
    });
    // Status → text: the grouping and the "is" filter that no longer applies are dropped.
    next = changePropertyType(next, ids.status, 'number');
    expect(next.views[0]!.groupBy).toBeUndefined();
    expect(next.views[0]!.filters).toEqual([]);
    expect(next.properties.find((p) => p.id === ids.status)!.options).toHaveLength(3);
    expect(databasePropsSchema.safeParse(next).success).toBe(true);
    // Back to status: the options (and so the values) come back.
    next = changePropertyType(next, ids.status, 'status');
    expect(next.properties.find((p) => p.id === ids.status)!.options!.map((o) => o.id)).toEqual([
      options.todo,
      options.doing,
      options.done,
    ]);
    next = deleteProperty(next, ids.tags);
    expect(next.views[0]!.columns.map((c) => c.propertyId)).not.toContain(ids.tags);
    expect(() => deleteProperty(next, titleProperty(next).id)).toThrow();
    expect(() => changePropertyType(next, titleProperty(next).id, 'text')).toThrow();
    expect(databasePropsSchema.safeParse(next).success).toBe(true);
  });

  it('deletes an option and the filters that named it', () => {
    const { db, ids, options } = sample();
    const viewId = db.views[0]!.id;
    const filtered = updateView(db, viewId, {
      filters: [{ id: 'f', propertyId: ids.tags, operator: 'contains', value: options.red }],
    });
    const next = deleteOption(filtered, ids.tags, options.red);
    expect(next.views[0]!.filters).toEqual([]);
    expect(next.properties.find((p) => p.id === ids.tags)!.options!.map((o) => o.name)).toEqual([
      'blue',
    ]);
  });

  it('adds, changes and deletes views; columns order, visibility and width per view', () => {
    const { db, ids } = sample();
    let next = addView(db, 'list').db;
    expect(next.views.map((v) => [v.name, v.layout])).toEqual([
      ['Table view', 'table'],
      ['List view', 'list'],
    ]);
    const [table, list] = next.views;
    next = moveColumn(next, list!.id, ids.points, 0);
    next = setColumnVisible(next, list!.id, ids.notes, false);
    next = setColumnWidth(next, table!.id, ids.notes, 999.6);
    const listColumns = viewColumns(next, next.views[1]!);
    expect(listColumns[0]!.propertyId).toBe(ids.points);
    expect(listColumns.find((c) => c.propertyId === ids.notes)!.visible).toBe(false);
    expect(viewColumns(next, next.views[0]!).find((c) => c.propertyId === ids.notes)!.width).toBe(
      1000,
    );
    // The table view's order is its own.
    expect(viewColumns(next, next.views[0]!)[0]!.property.type).toBe('title');
    next = deleteView(next, table!.id);
    expect(() => deleteView(next, list!.id)).toThrow();
    expect(databasePropsSchema.safeParse(next).success).toBe(true);
  });
});
