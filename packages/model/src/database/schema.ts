// Database schema and views as stored in a database block's props (ARCHITECTURE.md §6.7).
// Everything is keyed by property, option, view and filter IDs, never by names.
import { z } from 'zod';
import { colorSchema, type Color } from '../inline';

export const PROPERTY_TYPES = [
  'title',
  'text',
  'number',
  'select',
  'multiSelect',
  'status',
  'date',
  'checkbox',
  'url',
] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

/** The three groups every Status option belongs to (§6.7). */
export const STATUS_GROUPS = ['todo', 'inProgress', 'complete'] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

export interface SelectOption {
  id: string;
  name: string;
  color: Color;
  /** Status options only. */
  group?: StatusGroup;
}

export interface DatabaseProperty {
  id: string;
  name: string;
  type: PropertyType;
  /**
   * Select, multi-select and status choices, in display order. Kept when the type changes to
   * one without options, so values still read as names and come back if the type changes back.
   */
  options?: SelectOption[];
}

export const FILTER_OPERATORS = [
  'contains',
  'notContains',
  'is',
  'isNot',
  'isEmpty',
  'isNotEmpty',
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'before',
  'after',
  'onOrBefore',
  'onOrAfter',
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];

export type FilterValue = string | number | boolean;

export interface ViewFilter {
  id: string;
  propertyId: string;
  operator: FilterOperator;
  /** Missing while the filter is unfinished: it then hides nothing (§6.7). */
  value?: FilterValue;
}

export interface ViewSort {
  propertyId: string;
  direction: 'asc' | 'desc';
}

export interface ViewColumn {
  propertyId: string;
  visible: boolean;
  /** Table column width in pixels; UI state, so changing it does not move `updated_at`. */
  width?: number;
}

export type ViewLayout = 'table' | 'list';

export interface DatabaseView {
  id: string;
  name: string;
  layout: ViewLayout;
  filters: ViewFilter[];
  sorts: ViewSort[];
  /** A select, status or checkbox property. */
  groupBy?: string;
  /** Property order and visibility in this view. Properties not listed show at the end. */
  columns: ViewColumn[];
}

export interface DatabaseProps {
  title: string;
  properties: DatabaseProperty[];
  views: DatabaseView[];
}

/** A record's value for one property (the title lives in the record's own `title` prop). */
export type RecordValue = string | number | boolean | string[];
export type RecordValues = Record<string, RecordValue>;

export const DATABASE_LIMITS = {
  properties: 200,
  options: 500,
  views: 50,
  filters: 50,
  sorts: 20,
  name: 200,
  text: 100_000,
} as const;

/** Operators offered for each property type; the first is the default. */
export const OPERATORS_BY_TYPE: Record<PropertyType, readonly FilterOperator[]> = {
  title: ['contains', 'notContains', 'is', 'isNot', 'isEmpty', 'isNotEmpty'],
  text: ['contains', 'notContains', 'is', 'isNot', 'isEmpty', 'isNotEmpty'],
  url: ['contains', 'notContains', 'is', 'isNot', 'isEmpty', 'isNotEmpty'],
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'isEmpty', 'isNotEmpty'],
  select: ['is', 'isNot', 'isEmpty', 'isNotEmpty'],
  status: ['is', 'isNot', 'isEmpty', 'isNotEmpty'],
  multiSelect: ['contains', 'notContains', 'isEmpty', 'isNotEmpty'],
  date: ['is', 'before', 'after', 'onOrBefore', 'onOrAfter', 'isEmpty', 'isNotEmpty'],
  checkbox: ['is'],
};

export const GROUPABLE_TYPES: readonly PropertyType[] = ['select', 'status', 'checkbox'];

export function operatorNeedsValue(operator: FilterOperator): boolean {
  return operator !== 'isEmpty' && operator !== 'isNotEmpty';
}

const key = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);
const name = z.string().max(DATABASE_LIMITS.name);

const optionSchema = z
  .object({
    id: key,
    name: name.min(1),
    color: colorSchema,
    group: z.enum(STATUS_GROUPS).optional(),
  })
  .strict();

const propertySchema = z
  .object({
    id: key,
    name,
    type: z.enum(PROPERTY_TYPES),
    options: z.array(optionSchema).max(DATABASE_LIMITS.options).optional(),
  })
  .strict();

const filterValueSchema = z.union([
  z.string().max(DATABASE_LIMITS.text),
  z.number().finite(),
  z.boolean(),
]);

const viewSchema = z
  .object({
    id: key,
    name,
    layout: z.enum(['table', 'list']),
    filters: z
      .array(
        z
          .object({
            id: key,
            propertyId: key,
            operator: z.enum(FILTER_OPERATORS),
            value: filterValueSchema.optional(),
          })
          .strict(),
      )
      .max(DATABASE_LIMITS.filters),
    sorts: z
      .array(z.object({ propertyId: key, direction: z.enum(['asc', 'desc']) }).strict())
      .max(DATABASE_LIMITS.sorts),
    groupBy: key.optional(),
    columns: z
      .array(
        z
          .object({
            propertyId: key,
            visible: z.boolean(),
            width: z.number().int().min(40).max(2_000).optional(),
          })
          .strict(),
      )
      .max(DATABASE_LIMITS.properties),
  })
  .strict();

function duplicates(ids: readonly string[]): boolean {
  return new Set(ids).size !== ids.length;
}

/** Props of a database block, with the checks that keep schema and views consistent. */
export const databasePropsSchema = z
  .object({
    title: z.string().max(10_000),
    properties: z.array(propertySchema).min(1).max(DATABASE_LIMITS.properties),
    views: z.array(viewSchema).min(1).max(DATABASE_LIMITS.views),
  })
  .strict()
  .superRefine((value, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    const byId = new Map(value.properties.map((p) => [p.id, p]));
    if (byId.size !== value.properties.length) fail('Property IDs must be unique.');
    if (value.properties.filter((p) => p.type === 'title').length !== 1) {
      fail('A database has exactly one title property.');
    }
    for (const property of value.properties) {
      const options = property.options ?? [];
      if (duplicates(options.map((o) => o.id))) fail(`Option IDs of ${property.id} repeat.`);
      if (property.type === 'status' && options.some((o) => o.group === undefined)) {
        fail('Every status option belongs to a group.');
      }
    }
    if (duplicates(value.views.map((v) => v.id))) fail('View IDs must be unique.');
    for (const view of value.views) {
      if (duplicates(view.columns.map((c) => c.propertyId))) fail('A view lists a column twice.');
      if (duplicates(view.filters.map((f) => f.id))) fail('Filter IDs must be unique.');
      for (const column of view.columns) {
        if (!byId.has(column.propertyId)) fail('A view column names an unknown property.');
      }
      for (const filter of view.filters) {
        const property = byId.get(filter.propertyId);
        if (!property) fail('A filter names an unknown property.');
        else if (!OPERATORS_BY_TYPE[property.type].includes(filter.operator)) {
          fail(`Operator ${filter.operator} does not apply to a ${property.type} property.`);
        }
      }
      for (const sort of view.sorts) {
        if (!byId.has(sort.propertyId)) fail('A sort names an unknown property.');
      }
      if (view.groupBy !== undefined) {
        const property = byId.get(view.groupBy);
        if (!property || !GROUPABLE_TYPES.includes(property.type)) {
          fail('A view can only be grouped by a select, status or checkbox property.');
        }
      }
    }
  }) as unknown as z.ZodType<DatabaseProps>;

/** A record's stored values (checked against the database's schema by the store). */
export const recordValuesSchema = z.record(
  key,
  z.union([
    z.string().max(DATABASE_LIMITS.text),
    z.number().finite(),
    z.boolean(),
    z.array(key).max(DATABASE_LIMITS.options),
  ]),
) as z.ZodType<RecordValues>;
