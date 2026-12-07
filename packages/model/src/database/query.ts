// Querying a database view (ARCHITECTURE.md §6.7): filters (all must match), then sorts, then
// grouping, then the requested page. Runs in the worker over the database's live records.
import {
  OPERATORS_BY_TYPE,
  operatorNeedsValue,
  type DatabaseProperty,
  type DatabaseProps,
  type DatabaseView,
  type RecordValue,
  type RecordValues,
  type ViewFilter,
} from './schema';
import { foldText, isEmptyValue, readValue } from './values';

/** A record as the query reads it. */
export interface RecordInput {
  id: string;
  title: string;
  icon?: string | undefined;
  sortKey: string;
  values: RecordValues;
}

export interface QueriedRecord {
  id: string;
  title: string;
  icon?: string;
  /** Values of the database's properties as their current types read them; empty ones left out. */
  values: RecordValues;
  /** The record's group key when the view is grouped. */
  group?: string;
}

/** A group of a grouped view: an option ID, `true`/`false` for a checkbox, or `''` for empty. */
export interface QueryGroup {
  key: string;
  count: number;
}

export interface QueryResult {
  /** Records that match the filters. */
  total: number;
  /** The requested page, in view order. */
  records: QueriedRecord[];
  /** Every group in order (options with no records included; the empty group only if used). */
  groups: QueryGroup[] | null;
  hasMore: boolean;
}

export interface QueryOptions {
  offset?: number;
  limit?: number;
}

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 10_000;

/** The group key used for records with no value. */
export const EMPTY_GROUP = '';

const collator = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

function valueOf(property: DatabaseProperty, record: RecordInput): RecordValue | null {
  if (property.type === 'title') return record.title === '' ? null : record.title;
  return readValue(property, record.values[property.id]);
}

/** Whether one value passes one filter. A filter without the value it needs hides nothing. */
export function matchesFilter(
  property: DatabaseProperty,
  filter: ViewFilter,
  value: RecordValue | null,
): boolean {
  const { operator } = filter;
  if (!OPERATORS_BY_TYPE[property.type].includes(operator)) return true;
  if (operator === 'isEmpty') return isEmptyValue(value);
  if (operator === 'isNotEmpty') return !isEmptyValue(value);
  const wanted = filter.value;
  if (operatorNeedsValue(operator) && (wanted === undefined || wanted === '')) return true;
  switch (property.type) {
    case 'title':
    case 'text':
    case 'url': {
      const text = foldText(typeof value === 'string' ? value : '');
      const query = foldText(String(wanted));
      if (operator === 'contains') return text.includes(query);
      if (operator === 'notContains') return !text.includes(query);
      if (operator === 'is') return text === query;
      if (operator === 'isNot') return text !== query;
      return true;
    }
    case 'number': {
      const target = typeof wanted === 'number' ? wanted : Number(wanted);
      if (!Number.isFinite(target)) return true;
      if (typeof value !== 'number') return operator === 'neq';
      if (operator === 'eq') return value === target;
      if (operator === 'neq') return value !== target;
      if (operator === 'gt') return value > target;
      if (operator === 'gte') return value >= target;
      if (operator === 'lt') return value < target;
      return value <= target;
    }
    case 'select':
    case 'status':
      if (operator === 'is') return value === wanted;
      return value !== wanted;
    case 'multiSelect': {
      const list = Array.isArray(value) ? value : [];
      const has = list.includes(String(wanted));
      return operator === 'contains' ? has : !has;
    }
    case 'date': {
      if (typeof value !== 'string' || typeof wanted !== 'string') return false;
      if (operator === 'is') return value === wanted;
      if (operator === 'before') return value < wanted;
      if (operator === 'after') return value > wanted;
      if (operator === 'onOrBefore') return value <= wanted;
      return value >= wanted;
    }
    case 'checkbox':
      return (value === true) === (wanted === true);
  }
}

/** Compares two non-empty values of one property, ascending. */
function compareValues(property: DatabaseProperty, a: RecordValue, b: RecordValue): number {
  switch (property.type) {
    case 'number':
      return (a as number) - (b as number);
    case 'checkbox':
      return Number(a === true) - Number(b === true);
    case 'select':
    case 'status':
    case 'multiSelect': {
      const order = new Map((property.options ?? []).map((o, i) => [o.id, i]));
      const ia = (Array.isArray(a) ? a : [a as string]).map((id) => order.get(id) ?? -1);
      const ib = (Array.isArray(b) ? b : [b as string]).map((id) => order.get(id) ?? -1);
      for (let i = 0; i < Math.min(ia.length, ib.length); i += 1) {
        if (ia[i] !== ib[i]) return ia[i]! - ib[i]!;
      }
      return ia.length - ib.length;
    }
    case 'date':
      return a < b ? -1 : a > b ? 1 : 0;
    default:
      return collator.compare(String(a), String(b));
  }
}

function groupKey(property: DatabaseProperty, value: RecordValue | null): string {
  if (property.type === 'checkbox') return value === true ? 'true' : 'false';
  return value === null ? EMPTY_GROUP : String(value);
}

/** Every group key of a grouped property, in display order (the empty group last). */
export function groupKeys(property: DatabaseProperty): string[] {
  if (property.type === 'checkbox') return ['false', 'true'];
  return [...(property.options ?? []).map((o) => o.id), EMPTY_GROUP];
}

export function queryRecords(
  database: DatabaseProps,
  view: DatabaseView,
  records: readonly RecordInput[],
  options: QueryOptions = {},
): QueryResult {
  const properties = new Map(database.properties.map((p) => [p.id, p]));
  const filters = view.filters
    .map((filter) => ({ filter, property: properties.get(filter.propertyId) }))
    .filter((f): f is { filter: ViewFilter; property: DatabaseProperty } => !!f.property);
  const sorts = view.sorts
    .map((sort) => ({ sort, property: properties.get(sort.propertyId) }))
    .filter((s) => s.property !== undefined) as {
    sort: DatabaseView['sorts'][number];
    property: DatabaseProperty;
  }[];
  const grouping = view.groupBy !== undefined ? properties.get(view.groupBy) : undefined;
  const groupOrder = grouping ? new Map(groupKeys(grouping).map((k, i) => [k, i])) : null;

  // Read each record's values once.
  type Row = { record: RecordInput; values: Map<string, RecordValue | null>; group?: string };
  const rows: Row[] = [];
  for (const record of records) {
    const values = new Map<string, RecordValue | null>();
    const read = (property: DatabaseProperty) => {
      if (!values.has(property.id)) values.set(property.id, valueOf(property, record));
      return values.get(property.id)!;
    };
    if (!filters.every(({ filter, property }) => matchesFilter(property, filter, read(property)))) {
      continue;
    }
    for (const { property } of sorts) read(property);
    const row: Row = { record, values };
    if (grouping) row.group = groupKey(grouping, read(grouping));
    rows.push(row);
  }

  rows.sort((a, b) => {
    if (groupOrder) {
      const diff = (groupOrder.get(a.group!) ?? 0) - (groupOrder.get(b.group!) ?? 0);
      if (diff !== 0) return diff;
    }
    for (const { sort, property } of sorts) {
      const va = a.values.get(property.id) ?? null;
      const vb = b.values.get(property.id) ?? null;
      // Empty values sort last in both directions; a checkbox is never empty (§6.7).
      const ea = isEmptyValue(va);
      const eb = isEmptyValue(vb);
      if (ea || eb) {
        if (ea && eb) continue;
        return ea ? 1 : -1;
      }
      const diff = compareValues(property, va!, vb!);
      if (diff !== 0) return sort.direction === 'asc' ? diff : -diff;
    }
    // Manual order, then ID (ties after a restore, §6.2).
    if (a.record.sortKey !== b.record.sortKey) return a.record.sortKey < b.record.sortKey ? -1 : 1;
    return a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0;
  });

  const offset = Math.max(0, Math.floor(options.offset ?? 0));
  const limit = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, Math.floor(options.limit ?? DEFAULT_PAGE_SIZE)),
  );
  const page = rows.slice(offset, offset + limit).map((row) => toQueried(database, row));

  let groups: QueryGroup[] | null = null;
  if (grouping) {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.group!, (counts.get(row.group!) ?? 0) + 1);
    groups = groupKeys(grouping)
      .filter((k) => k !== EMPTY_GROUP || counts.has(k))
      .map((k) => ({ key: k, count: counts.get(k) ?? 0 }));
  }
  return { total: rows.length, records: page, groups, hasMore: offset + limit < rows.length };

  function toQueried(
    db: DatabaseProps,
    row: { record: RecordInput; group?: string },
  ): QueriedRecord {
    const values: RecordValues = {};
    for (const property of db.properties) {
      if (property.type === 'title') continue;
      const value = readValue(property, row.record.values[property.id]);
      if (value !== null && !isEmptyValue(value) && value !== false) values[property.id] = value;
    }
    return {
      id: row.record.id,
      title: row.record.title,
      ...(row.record.icon ? { icon: row.record.icon } : {}),
      values,
      ...(row.group !== undefined ? { group: row.group } : {}),
    };
  }
}

/**
 * Values a record created in a view starts with (§6.7): the group it was added to, and what the
 * view's filters ask for when one value satisfies them. Returns the title separately.
 */
export function valuesForNewRecord(
  database: DatabaseProps,
  view: DatabaseView,
  group?: string,
): { title: string; values: RecordValues } {
  const properties = new Map(database.properties.map((p) => [p.id, p]));
  const values: RecordValues = {};
  let title = '';
  for (const filter of view.filters) {
    const property = properties.get(filter.propertyId);
    const wanted = filter.value;
    if (!property || wanted === undefined || wanted === '') continue;
    const equal =
      filter.operator === 'is' ||
      filter.operator === 'eq' ||
      (filter.operator === 'contains' && property.type !== 'multiSelect');
    switch (property.type) {
      case 'title':
        if (equal && typeof wanted === 'string') title = wanted;
        break;
      case 'text':
      case 'url':
        if (equal && typeof wanted === 'string') values[property.id] = wanted;
        break;
      case 'number':
        if (filter.operator === 'eq' && typeof wanted === 'number') values[property.id] = wanted;
        break;
      case 'select':
      case 'status':
        if (filter.operator === 'is' && typeof wanted === 'string') values[property.id] = wanted;
        break;
      case 'multiSelect':
        if (filter.operator === 'contains' && typeof wanted === 'string') {
          const list = (values[property.id] as string[] | undefined) ?? [];
          values[property.id] = [...list, wanted];
        }
        break;
      case 'date':
        if (filter.operator === 'is' && typeof wanted === 'string') values[property.id] = wanted;
        break;
      case 'checkbox':
        if (wanted === true) values[property.id] = true;
        break;
    }
  }
  const grouping = view.groupBy !== undefined ? properties.get(view.groupBy) : undefined;
  if (grouping && group !== undefined) {
    if (grouping.type === 'checkbox') {
      if (group === 'true') values[grouping.id] = true;
      else delete values[grouping.id];
    } else if (group === EMPTY_GROUP) delete values[grouping.id];
    else values[grouping.id] = group;
  }
  return { title, values };
}
