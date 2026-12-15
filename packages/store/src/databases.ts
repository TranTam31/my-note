// Databases and records (ARCHITECTURE.md §6.7, §8.7): create a database, change its schema or
// views (one row: the database block), add a record (one row), set record values (one row), and
// query a view in the worker.
import { randomUUID } from 'node:crypto';
import {
  blockTypes,
  checkValueForWrite,
  createDatabaseProps,
  queryRecords,
  type BlockRow,
  type DatabaseProps,
  type QueryResult,
  type RecordInput,
  type RecordValues,
  type ViewLayout,
} from '@mynote/model';
import { and, eq, isNull } from 'drizzle-orm';
import { canonicalJson, derivedText } from './blocks';
import { StoreError } from './errors';
import { recorderFor } from './history';
import { blocks } from './schema';
import {
  checkNewParent,
  definitionOf,
  getRow,
  immediate,
  invalid,
  keyAt,
  parseProps,
  requireLive,
  type Db,
  type OperationOptions,
  type Position,
  type Row,
  type TreeChange,
} from './tree';
import type { WorkspaceDb } from './workspace';

export interface DatabaseDetails extends DatabaseProps {
  id: string;
}

interface RecordProps {
  title: string;
  icon?: string;
  values?: RecordValues;
}

function details(id: string, props: unknown): DatabaseDetails {
  return { id, ...(props as DatabaseProps) };
}

function requireDatabase(db: Db, id: string): Row {
  const row = requireLive(db, id, 'database');
  if (row.type !== 'database') throw invalid('This block is not a database.');
  return row;
}

/** A live record and its database. */
function requireRecord(db: Db, id: string): { row: Row; database: Row } {
  const row = requireLive(db, id, 'record');
  const database = row.parentId === null ? undefined : getRow(db, row.parentId);
  if (row.type !== 'page' || database?.type !== 'database') {
    throw invalid('This page is not a database record.');
  }
  return { row, database };
}

/**
 * Checks values written by the user against the database's schema: unknown properties and the
 * title are refused; null clears a value. Returns the stored values after applying them.
 */
function applyValues(
  schema: DatabaseProps,
  current: RecordValues,
  patch: Readonly<Record<string, unknown>>,
): RecordValues {
  const properties = new Map(schema.properties.map((p) => [p.id, p]));
  const next: RecordValues = { ...current };
  for (const [propertyId, value] of Object.entries(patch)) {
    const property = properties.get(propertyId);
    if (!property) throw invalid('The database has no such property.');
    const checked = checkValueForWrite(property, value);
    if (!checked.ok) throw invalid(checked.message);
    if (checked.value === null) delete next[propertyId];
    else next[propertyId] = checked.value;
  }
  return next;
}

// ---------------------------------------------------------------------------------------------
// Writes

export interface CreateDatabaseInput {
  /** Chosen by the caller (the editor inserts the block with this ID), or generated. */
  id?: string | undefined;
  parentId: string;
  position?: Position | undefined;
  layout: ViewLayout;
  title?: string | undefined;
}

/** Creates a database with a Name and a Status property and one view: one row (§8.7). */
export function createDatabase(
  db: WorkspaceDb,
  input: CreateDatabaseInput,
  options: OperationOptions = {},
): { database: BlockRow; change: TreeChange } {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const definition = definitionOf(registry, 'database');
  return immediate(db, (tx) => {
    const id = input.id ?? randomUUID();
    if (getRow(tx, id)) throw invalid('A block with this ID already exists.');
    checkNewParent(tx, registry, definition, input.parentId);
    const props = parseProps(definition, createDatabaseProps(input.layout, input.title ?? ''));
    const sortKey = keyAt(tx, input.parentId, input.position ?? {});
    tx.insert(blocks)
      .values({
        id,
        type: 'database',
        parentId: input.parentId,
        sortKey,
        content: null,
        props,
        ...derivedText(definition, props, null),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    recorderFor(tx, options, now).create(id, 'database', input.parentId);
    const database: BlockRow = {
      id,
      type: 'database',
      parentId: input.parentId,
      sortKey,
      content: null,
      props,
    };
    return { database, change: { rows: [database], removed: [] } };
  });
}

export interface UpdateDatabaseInput {
  id: string;
  title?: string | undefined;
  properties?: DatabaseProps['properties'] | undefined;
  views?: DatabaseProps['views'] | undefined;
}

/**
 * Changes a database's title, schema or views: one row (§8.7). Record values are not rewritten;
 * they are read under the new schema. `updated_at` moves only for the title and the schema.
 */
export function updateDatabase(
  db: WorkspaceDb,
  input: UpdateDatabaseInput,
  options: OperationOptions = {},
): DatabaseDetails {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const definition = definitionOf(registry, 'database');
  return immediate(db, (tx) => {
    const row = requireDatabase(tx, input.id);
    const current = row.props as DatabaseProps;
    const props = parseProps(definition, {
      title: input.title ?? current.title,
      properties: input.properties ?? current.properties,
      views: input.views ?? current.views,
    }) as DatabaseProps;
    if (canonicalJson(props) === canonicalJson(current)) return details(input.id, props);
    const contentChanged =
      props.title !== current.title ||
      canonicalJson(props.properties) !== canonicalJson(current.properties);
    recorderFor(tx, options, now).change(row);
    tx.update(blocks)
      .set({
        props,
        ...derivedText(definition, props, null),
        ...(contentChanged ? { updatedAt: now } : {}),
      })
      .where(eq(blocks.id, input.id))
      .run();
    return details(input.id, props);
  });
}

export interface AddRecordInput {
  id?: string | undefined;
  databaseId: string;
  /** Among the database's records (manual order); at the end by default. */
  position?: Position | undefined;
  title?: string | undefined;
  /** By property ID; checked against the schema. */
  values?: Readonly<Record<string, unknown>> | undefined;
}

/** Adds a record (a page under the database): one row (§8.7). */
export function addRecord(
  db: WorkspaceDb,
  input: AddRecordInput,
  options: OperationOptions = {},
): { record: BlockRow } {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const definition = definitionOf(registry, 'page');
  return immediate(db, (tx) => {
    const database = requireDatabase(tx, input.databaseId);
    const id = input.id ?? randomUUID();
    if (getRow(tx, id)) throw invalid('A block with this ID already exists.');
    checkNewParent(tx, registry, definition, input.databaseId);
    const values = applyValues(database.props as DatabaseProps, {}, input.values ?? {});
    const props = parseProps(definition, {
      title: input.title ?? '',
      ...(Object.keys(values).length > 0 ? { values } : {}),
    });
    const sortKey = keyAt(tx, input.databaseId, input.position ?? {});
    tx.insert(blocks)
      .values({
        id,
        type: 'page',
        parentId: input.databaseId,
        sortKey,
        content: null,
        props,
        ...derivedText(definition, props, null),
        createdAt: now,
        updatedAt: now,
      })
      .run();
    recorderFor(tx, options, now).create(id, 'page', input.databaseId);
    return {
      record: { id, type: 'page', parentId: input.databaseId, sortKey, content: null, props },
    };
  });
}

export interface UpdateRecordInput {
  id: string;
  /** By property ID; null clears a value. Properties not named keep their values. */
  values: Readonly<Record<string, unknown>>;
}

/** Sets record values: one row, the record's own (its body is never touched, D3). */
export function updateRecord(
  db: WorkspaceDb,
  input: UpdateRecordInput,
  options: OperationOptions = {},
): { id: string; values: RecordValues } {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  const definition = definitionOf(registry, 'page');
  return immediate(db, (tx) => {
    const { row, database } = requireRecord(tx, input.id);
    const current = row.props as RecordProps;
    const values = applyValues(database.props as DatabaseProps, current.values ?? {}, input.values);
    if (canonicalJson(values) === canonicalJson(current.values ?? {})) {
      return { id: input.id, values };
    }
    const { values: _old, ...rest } = current;
    const props = parseProps(definition, {
      ...rest,
      ...(Object.keys(values).length > 0 ? { values } : {}),
    });
    recorderFor(tx, options, now).change(row);
    tx.update(blocks)
      .set({ props, ...derivedText(definition, props, null), updatedAt: now })
      .where(eq(blocks.id, input.id))
      .run();
    return { id: input.id, values };
  });
}

// ---------------------------------------------------------------------------------------------
// Reads

export interface QueryDatabaseInput {
  id: string;
  /** The first view when missing or unknown. */
  viewId?: string | undefined;
  offset?: number | undefined;
  limit?: number | undefined;
}

export interface DatabaseQueryResult extends QueryResult {
  database: DatabaseDetails;
  viewId: string;
}

/** Live records of a database as the query reads them, in manual order. */
function loadRecords(db: Db, databaseId: string): RecordInput[] {
  return db
    .select({ id: blocks.id, props: blocks.props, sortKey: blocks.sortKey })
    .from(blocks)
    .where(and(eq(blocks.parentId, databaseId), eq(blocks.type, 'page'), isNull(blocks.deletedAt)))
    .all()
    .map((row) => {
      const props = row.props as RecordProps;
      return {
        id: row.id,
        title: props.title,
        icon: props.icon,
        sortKey: row.sortKey,
        values: props.values ?? {},
      };
    });
}

/** Runs a view's filters, sorts and grouping over the live records and returns one page (§6.7). */
export function queryDatabase(db: Db, input: QueryDatabaseInput): DatabaseQueryResult {
  const row = requireDatabase(db, input.id);
  const database = details(input.id, row.props);
  const view = database.views.find((v) => v.id === input.viewId) ?? database.views[0]!;
  const result = queryRecords(database, view, loadRecords(db, input.id), {
    ...(input.offset !== undefined ? { offset: input.offset } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
  return { ...result, database, viewId: view.id };
}

export interface RecordDetails {
  id: string;
  database: DatabaseDetails;
  values: RecordValues;
}

/** A record's database and stored values, or null when the page is not a record. */
export function getRecord(db: Db, input: { id: string }): RecordDetails | null {
  const row = getRow(db, input.id);
  if (!row || row.type !== 'page' || row.parentId === null) return null;
  const parent = getRow(db, row.parentId);
  if (!parent || parent.type !== 'database') return null;
  if (row.deletedAt !== null) throw new StoreError('not-found', 'This record is in the trash.');
  return {
    id: input.id,
    database: details(parent.id, parent.props),
    values: (row.props as RecordProps).values ?? {},
  };
}
