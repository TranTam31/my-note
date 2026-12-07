// Schema and view editing (ARCHITECTURE.md §6.7). Each helper returns new database props; the
// renderer sends them as one write of the database block. They keep views consistent with the
// schema, so the store's checks pass.
import type { Color } from '../inline';
import { newId } from '../uuid';
import {
  GROUPABLE_TYPES,
  OPERATORS_BY_TYPE,
  type DatabaseProperty,
  type DatabaseProps,
  type DatabaseView,
  type PropertyType,
  type SelectOption,
  type StatusGroup,
  type ViewColumn,
  type ViewLayout,
} from './schema';

const OPTION_COLORS: readonly Color[] = [
  'gray',
  'brown',
  'orange',
  'yellow',
  'green',
  'blue',
  'purple',
  'pink',
  'red',
];

export const PROPERTY_TYPE_NAMES: Record<PropertyType, string> = {
  title: 'Title',
  text: 'Text',
  number: 'Number',
  select: 'Select',
  multiSelect: 'Multi-select',
  status: 'Status',
  date: 'Date',
  checkbox: 'Checkbox',
  url: 'URL',
};

export const LAYOUT_NAMES: Record<ViewLayout, string> = { table: 'Table', list: 'List' };

function defaultStatusOptions(): SelectOption[] {
  return [
    { id: newId(), name: 'Not started', color: 'gray', group: 'todo' },
    { id: newId(), name: 'In progress', color: 'blue', group: 'inProgress' },
    { id: newId(), name: 'Done', color: 'green', group: 'complete' },
  ];
}

function newView(properties: readonly DatabaseProperty[], layout: ViewLayout, name?: string) {
  return {
    id: newId(),
    name: name ?? `${LAYOUT_NAMES[layout]} view`,
    layout,
    filters: [],
    sorts: [],
    columns: properties.map((p) => ({ propertyId: p.id, visible: true })),
  } satisfies DatabaseView;
}

/** A new database: a Name (title) and a Status property, and one view of the given layout. */
export function createDatabaseProps(layout: ViewLayout, title = ''): DatabaseProps {
  const properties: DatabaseProperty[] = [
    { id: newId(), name: 'Name', type: 'title' },
    { id: newId(), name: 'Status', type: 'status', options: defaultStatusOptions() },
  ];
  return { title, properties, views: [newView(properties, layout)] };
}

function mapView(db: DatabaseProps, viewId: string, fn: (view: DatabaseView) => DatabaseView) {
  return { ...db, views: db.views.map((v) => (v.id === viewId ? fn(v) : v)) };
}

function mapProperty(
  db: DatabaseProps,
  propertyId: string,
  fn: (property: DatabaseProperty) => DatabaseProperty,
): DatabaseProps {
  return { ...db, properties: db.properties.map((p) => (p.id === propertyId ? fn(p) : p)) };
}

/** Columns of a view in display order, with the properties it does not list at the end. */
export function viewColumns(
  db: DatabaseProps,
  view: DatabaseView,
): (ViewColumn & { property: DatabaseProperty })[] {
  const byId = new Map(db.properties.map((p) => [p.id, p]));
  const listed = view.columns
    .filter((c) => byId.has(c.propertyId))
    .map((c) => ({ ...c, property: byId.get(c.propertyId)! }));
  const seen = new Set(listed.map((c) => c.propertyId));
  for (const property of db.properties) {
    if (!seen.has(property.id)) listed.push({ propertyId: property.id, visible: true, property });
  }
  return listed;
}

function uniqueName(existing: readonly string[], base: string): string {
  if (!existing.includes(base)) return base;
  for (let n = 2; ; n += 1) if (!existing.includes(`${base} ${n}`)) return `${base} ${n}`;
}

// ---- Properties

export function addProperty(
  db: DatabaseProps,
  type: Exclude<PropertyType, 'title'>,
  name?: string,
): { db: DatabaseProps; propertyId: string } {
  const property: DatabaseProperty = {
    id: newId(),
    name:
      name ??
      uniqueName(
        db.properties.map((p) => p.name),
        PROPERTY_TYPE_NAMES[type],
      ),
    type,
    ...(type === 'status'
      ? { options: defaultStatusOptions() }
      : type === 'select' || type === 'multiSelect'
        ? { options: [] }
        : {}),
  };
  return {
    propertyId: property.id,
    db: {
      ...db,
      properties: [...db.properties, property],
      views: db.views.map((v) => ({
        ...v,
        columns: [...v.columns, { propertyId: property.id, visible: true }],
      })),
    },
  };
}

export function renameProperty(db: DatabaseProps, propertyId: string, name: string): DatabaseProps {
  return mapProperty(db, propertyId, (p) => ({ ...p, name }));
}

/**
 * Changes a property's type. Stored values are not rewritten (one row, §8.7): they are read
 * under the new type, and filters that no longer apply are dropped.
 */
export function changePropertyType(
  db: DatabaseProps,
  propertyId: string,
  type: PropertyType,
): DatabaseProps {
  const property = db.properties.find((p) => p.id === propertyId);
  if (!property || property.type === type) return db;
  if (property.type === 'title' || type === 'title') {
    throw new Error('The title property keeps its type.');
  }
  let options = property.options;
  if (type === 'status') {
    options =
      options && options.length > 0
        ? options.map((o) => ({ ...o, group: o.group ?? 'todo' }))
        : defaultStatusOptions();
  } else if (options) {
    options = options.map(({ group: _group, ...rest }) => rest);
  } else if (type === 'select' || type === 'multiSelect') {
    options = [];
  }
  const next = mapProperty(db, propertyId, (p) => {
    const { options: _old, ...rest } = p;
    return { ...rest, type, ...(options ? { options } : {}) };
  });
  return {
    ...next,
    views: next.views.map((view) => {
      const { groupBy, ...rest } = view;
      const keepGroup = groupBy !== propertyId || GROUPABLE_TYPES.includes(type);
      return {
        ...rest,
        ...(groupBy !== undefined && keepGroup ? { groupBy } : {}),
        filters: view.filters.filter(
          (f) => f.propertyId !== propertyId || OPERATORS_BY_TYPE[type].includes(f.operator),
        ),
      };
    }),
  };
}

export function deleteProperty(db: DatabaseProps, propertyId: string): DatabaseProps {
  const property = db.properties.find((p) => p.id === propertyId);
  if (!property) return db;
  if (property.type === 'title') throw new Error('The title property cannot be deleted.');
  return {
    ...db,
    properties: db.properties.filter((p) => p.id !== propertyId),
    views: db.views.map((view) => {
      const { groupBy, ...rest } = view;
      return {
        ...rest,
        ...(groupBy !== undefined && groupBy !== propertyId ? { groupBy } : {}),
        columns: view.columns.filter((c) => c.propertyId !== propertyId),
        filters: view.filters.filter((f) => f.propertyId !== propertyId),
        sorts: view.sorts.filter((s) => s.propertyId !== propertyId),
      };
    }),
  };
}

/** Moves a property within the schema's order (used by new views and the record page). */
export function moveProperty(
  db: DatabaseProps,
  propertyId: string,
  toIndex: number,
): DatabaseProps {
  const from = db.properties.findIndex((p) => p.id === propertyId);
  if (from < 0) return db;
  const properties = [...db.properties];
  const [moved] = properties.splice(from, 1);
  properties.splice(Math.max(0, Math.min(toIndex, properties.length)), 0, moved!);
  return { ...db, properties };
}

// ---- Options

export function addOption(
  db: DatabaseProps,
  propertyId: string,
  name: string,
  group?: StatusGroup,
): { db: DatabaseProps; optionId: string } {
  const optionId = newId();
  const next = mapProperty(db, propertyId, (p) => {
    const options = p.options ?? [];
    const option: SelectOption = {
      id: optionId,
      name,
      color: OPTION_COLORS[options.length % OPTION_COLORS.length]!,
      ...(p.type === 'status' ? { group: group ?? 'todo' } : {}),
    };
    return { ...p, options: [...options, option] };
  });
  return { db: next, optionId };
}

export function updateOption(
  db: DatabaseProps,
  propertyId: string,
  optionId: string,
  patch: Partial<Pick<SelectOption, 'name' | 'color' | 'group'>>,
): DatabaseProps {
  return mapProperty(db, propertyId, (p) => ({
    ...p,
    options: (p.options ?? []).map((o) => (o.id === optionId ? { ...o, ...patch } : o)),
  }));
}

/** Removes an option; records that had it read as empty, and filters on it are dropped. */
export function deleteOption(
  db: DatabaseProps,
  propertyId: string,
  optionId: string,
): DatabaseProps {
  const next = mapProperty(db, propertyId, (p) => ({
    ...p,
    options: (p.options ?? []).filter((o) => o.id !== optionId),
  }));
  return {
    ...next,
    views: next.views.map((v) => ({
      ...v,
      filters: v.filters.filter((f) => !(f.propertyId === propertyId && f.value === optionId)),
    })),
  };
}

export function moveOption(
  db: DatabaseProps,
  propertyId: string,
  optionId: string,
  toIndex: number,
): DatabaseProps {
  return mapProperty(db, propertyId, (p) => {
    const options = [...(p.options ?? [])];
    const from = options.findIndex((o) => o.id === optionId);
    if (from < 0) return p;
    const [moved] = options.splice(from, 1);
    options.splice(Math.max(0, Math.min(toIndex, options.length)), 0, moved!);
    return { ...p, options };
  });
}

// ---- Views

export function addView(
  db: DatabaseProps,
  layout: ViewLayout,
): { db: DatabaseProps; viewId: string } {
  const names = db.views.map((v) => v.name);
  const view = newView(db.properties, layout, uniqueName(names, `${LAYOUT_NAMES[layout]} view`));
  return { db: { ...db, views: [...db.views, view] }, viewId: view.id };
}

export function deleteView(db: DatabaseProps, viewId: string): DatabaseProps {
  if (db.views.length <= 1) throw new Error('A database keeps at least one view.');
  return { ...db, views: db.views.filter((v) => v.id !== viewId) };
}

/** Changes a view's name, layout, filters, sorts or grouping; the rest of the view stays. */
export function updateView(
  db: DatabaseProps,
  viewId: string,
  patch: Partial<Omit<DatabaseView, 'id' | 'groupBy'>> & { groupBy?: string | null },
): DatabaseProps {
  return mapView(db, viewId, (view) => {
    const { groupBy, ...rest } = patch;
    const next: DatabaseView = { ...view, ...rest };
    if (groupBy === null) delete next.groupBy;
    else if (groupBy !== undefined) next.groupBy = groupBy;
    return next;
  });
}

function withColumns(
  db: DatabaseProps,
  viewId: string,
  fn: (columns: ViewColumn[]) => ViewColumn[],
): DatabaseProps {
  return mapView(db, viewId, (view) => ({
    ...view,
    columns: fn(viewColumns(db, view).map(({ property: _p, ...column }) => column)),
  }));
}

export function setColumnVisible(
  db: DatabaseProps,
  viewId: string,
  propertyId: string,
  visible: boolean,
): DatabaseProps {
  return withColumns(db, viewId, (columns) =>
    columns.map((c) => (c.propertyId === propertyId ? { ...c, visible } : c)),
  );
}

export function setColumnWidth(
  db: DatabaseProps,
  viewId: string,
  propertyId: string,
  width: number,
): DatabaseProps {
  const clamped = Math.round(Math.max(40, Math.min(2_000, width)));
  return withColumns(db, viewId, (columns) =>
    columns.map((c) => (c.propertyId === propertyId ? { ...c, width: clamped } : c)),
  );
}

/** Moves a column within one view (property order is per view, as in Notion). */
export function moveColumn(
  db: DatabaseProps,
  viewId: string,
  propertyId: string,
  toIndex: number,
): DatabaseProps {
  return withColumns(db, viewId, (columns) => {
    const from = columns.findIndex((c) => c.propertyId === propertyId);
    if (from < 0) return columns;
    const next = [...columns];
    const [moved] = next.splice(from, 1);
    next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, moved!);
    return next;
  });
}

/** The database's title property (every database has exactly one). */
export function titleProperty(db: DatabaseProps): DatabaseProperty {
  return db.properties.find((p) => p.type === 'title')!;
}
