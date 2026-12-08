// A view's toolbar (PLAN.md P5.3): filters, sorts, grouping, visible properties, and New.
import {
  addProperty,
  GROUPABLE_TYPES,
  moveColumn,
  newId,
  OPERATORS_BY_TYPE,
  operatorNeedsValue,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  setColumnVisible,
  updateView,
  viewColumns,
  type DatabaseProperty,
  type DatabaseProps,
  type DatabaseView,
  type FilterOperator,
  type FilterValue,
  type PropertyType,
  type ViewFilter,
} from '@mynote/model';
import { useState } from 'react';
import styles from './Database.module.css';
import { anchorBelow, Popover, type Anchor } from '../../ui/popover/Popover';
import { PropertyMenu } from './PropertyMenu';
import { TextInput } from './ValueEditor';
import { Icon } from '../../ui/icon/Icon';

const OPERATOR_NAMES: Record<FilterOperator, string> = {
  contains: 'contains',
  notContains: 'does not contain',
  is: 'is',
  isNot: 'is not',
  isEmpty: 'is empty',
  isNotEmpty: 'is not empty',
  eq: '=',
  neq: '≠',
  gt: '>',
  gte: '≥',
  lt: '<',
  lte: '≤',
  before: 'is before',
  after: 'is after',
  onOrBefore: 'is on or before',
  onOrAfter: 'is on or after',
};

type Panel = 'filter' | 'sort' | 'group' | 'properties';

export interface ToolbarProps {
  db: DatabaseProps;
  view: DatabaseView;
  save(next: DatabaseProps): void;
  onNew(): void;
}

export function Toolbar({ db, view, save, onNew }: ToolbarProps) {
  const [open, setOpen] = useState<{ panel: Panel; at: Anchor } | null>(null);
  const toggle = (panel: Panel) => (event: React.MouseEvent<HTMLButtonElement>) =>
    setOpen(open?.panel === panel ? null : { panel, at: anchorBelow(event.currentTarget) });
  const close = () => setOpen(null);
  const grouping = db.properties.find((p) => p.id === view.groupBy);
  const count = (n: number) => (n > 0 ? ` ${n}` : '');

  return (
    <div className={styles.toolbar}>
      <button
        type="button"
        className={`${styles.toolButton} ${view.filters.length ? styles.toolActive : ''}`}
        data-testid="database-filter-button"
        onClick={toggle('filter')}
      >
        Filter{count(view.filters.length)}
      </button>
      <button
        type="button"
        className={`${styles.toolButton} ${view.sorts.length ? styles.toolActive : ''}`}
        data-testid="database-sort-button"
        onClick={toggle('sort')}
      >
        Sort{count(view.sorts.length)}
      </button>
      <button
        type="button"
        className={`${styles.toolButton} ${grouping ? styles.toolActive : ''}`}
        data-testid="database-group-button"
        onClick={toggle('group')}
      >
        {grouping ? `Group: ${grouping.name}` : 'Group'}
      </button>
      <button
        type="button"
        className={styles.toolButton}
        data-testid="database-properties-button"
        onClick={toggle('properties')}
      >
        Properties
      </button>
      <button type="button" className={styles.newButton} data-testid="database-new" onClick={onNew}>
        New
      </button>
      {open && (
        <Popover at={open.at} onClose={close} testId={`database-${open.panel}-panel`} width={460}>
          {open.panel === 'filter' && <Filters db={db} view={view} save={save} />}
          {open.panel === 'sort' && <Sorts db={db} view={view} save={save} />}
          {open.panel === 'group' && <Grouping db={db} view={view} save={save} />}
          {open.panel === 'properties' && <Properties db={db} view={view} save={save} />}
        </Popover>
      )}
    </div>
  );
}

interface PanelProps {
  db: DatabaseProps;
  view: DatabaseView;
  save(next: DatabaseProps): void;
}

function PropertySelect({
  properties,
  value,
  onChange,
  testId,
}: {
  properties: readonly DatabaseProperty[];
  value: string;
  onChange(id: string): void;
  testId: string;
}) {
  return (
    <select
      className={styles.select}
      data-testid={testId}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {properties.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name || 'Untitled'}
        </option>
      ))}
    </select>
  );
}

function FilterValueInput({
  property,
  filter,
  onChange,
}: {
  property: DatabaseProperty;
  filter: ViewFilter;
  onChange(value: FilterValue | undefined): void;
}) {
  if (!operatorNeedsValue(filter.operator)) return <span />;
  const testId = 'filter-value';
  switch (property.type) {
    case 'select':
    case 'status':
    case 'multiSelect':
      return (
        <select
          className={styles.select}
          data-testid={testId}
          value={typeof filter.value === 'string' ? filter.value : ''}
          onChange={(event) => onChange(event.target.value || undefined)}
        >
          <option value="">Choose…</option>
          {(property.options ?? []).map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      );
    case 'checkbox':
      return (
        <select
          className={styles.select}
          data-testid={testId}
          value={filter.value === true ? 'true' : 'false'}
          onChange={(event) => onChange(event.target.value === 'true')}
        >
          <option value="true">Checked</option>
          <option value="false">Unchecked</option>
        </select>
      );
    case 'date':
      return (
        <input
          type="date"
          className={styles.input}
          data-testid={testId}
          value={typeof filter.value === 'string' ? filter.value : ''}
          onChange={(event) => onChange(event.target.value || undefined)}
        />
      );
    case 'number':
      return (
        <TextInput
          testId={testId}
          inputMode="decimal"
          value={typeof filter.value === 'number' ? String(filter.value) : ''}
          onCommit={(text) => {
            const n = Number(text.trim().replace(',', '.'));
            onChange(text.trim() !== '' && Number.isFinite(n) ? n : undefined);
          }}
        />
      );
    default:
      return (
        <TextInput
          testId={testId}
          placeholder="Value"
          value={typeof filter.value === 'string' ? filter.value : ''}
          onCommit={(text) => onChange(text === '' ? undefined : text)}
        />
      );
  }
}

function Filters({ db, view, save }: PanelProps) {
  const byId = new Map(db.properties.map((p) => [p.id, p]));
  const setFilters = (filters: ViewFilter[]) => save(updateView(db, view.id, { filters }));
  const replace = (id: string, next: ViewFilter) =>
    setFilters(view.filters.map((f) => (f.id === id ? next : f)));
  return (
    <div className={styles.menuBody}>
      {view.filters.length === 0 && <div className={styles.hint}>No filters in this view.</div>}
      {view.filters.map((filter) => {
        const property = byId.get(filter.propertyId)!;
        return (
          <div key={filter.id} className={styles.ruleRow} data-testid="filter-row">
            <PropertySelect
              testId="filter-property"
              properties={db.properties}
              value={filter.propertyId}
              onChange={(propertyId) => {
                const type = byId.get(propertyId)!.type;
                replace(filter.id, {
                  id: filter.id,
                  propertyId,
                  operator: OPERATORS_BY_TYPE[type][0]!,
                  ...(type === 'checkbox' ? { value: true } : {}),
                });
              }}
            />
            <select
              className={styles.select}
              data-testid="filter-operator"
              value={filter.operator}
              onChange={(event) => {
                const operator = event.target.value as FilterOperator;
                const { value, ...rest } = filter;
                replace(filter.id, {
                  ...rest,
                  operator,
                  ...(operatorNeedsValue(operator) && value !== undefined ? { value } : {}),
                });
              }}
            >
              {OPERATORS_BY_TYPE[property.type].map((op) => (
                <option key={op} value={op}>
                  {OPERATOR_NAMES[op]}
                </option>
              ))}
            </select>
            <FilterValueInput
              property={property}
              filter={filter}
              onChange={(value) => {
                const { value: _old, ...rest } = filter;
                replace(filter.id, { ...rest, ...(value !== undefined ? { value } : {}) });
              }}
            />
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Remove filter"
              data-testid="filter-remove"
              onClick={() => setFilters(view.filters.filter((f) => f.id !== filter.id))}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className={styles.textButton}
        data-testid="filter-add"
        onClick={() => {
          const property = db.properties[0]!;
          setFilters([
            ...view.filters,
            {
              id: newId(),
              propertyId: property.id,
              operator: OPERATORS_BY_TYPE[property.type][0]!,
            },
          ]);
        }}
      >
        + Add filter
      </button>
    </div>
  );
}

function Sorts({ db, view, save }: PanelProps) {
  const setSorts = (sorts: DatabaseView['sorts']) => save(updateView(db, view.id, { sorts }));
  return (
    <div className={styles.menuBody}>
      {view.sorts.length === 0 && <div className={styles.hint}>No sorts in this view.</div>}
      {view.sorts.map((sort, index) => (
        <div key={`${sort.propertyId}-${index}`} className={styles.ruleRow} data-testid="sort-row">
          <PropertySelect
            testId="sort-property"
            properties={db.properties}
            value={sort.propertyId}
            onChange={(propertyId) =>
              setSorts(view.sorts.map((s, i) => (i === index ? { ...s, propertyId } : s)))
            }
          />
          <select
            className={styles.select}
            data-testid="sort-direction"
            value={sort.direction}
            onChange={(event) =>
              setSorts(
                view.sorts.map((s, i) =>
                  i === index ? { ...s, direction: event.target.value as 'asc' | 'desc' } : s,
                ),
              )
            }
          >
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Remove sort"
            data-testid="sort-remove"
            onClick={() => setSorts(view.sorts.filter((_, i) => i !== index))}
          >
            <Icon name="x" size={12} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className={styles.textButton}
        data-testid="sort-add"
        onClick={() => {
          const used = new Set(view.sorts.map((s) => s.propertyId));
          const property = db.properties.find((p) => !used.has(p.id)) ?? db.properties[0]!;
          setSorts([...view.sorts, { propertyId: property.id, direction: 'asc' }]);
        }}
      >
        + Add sort
      </button>
    </div>
  );
}

function Grouping({ db, view, save }: PanelProps) {
  const groupable = db.properties.filter((p) => GROUPABLE_TYPES.includes(p.type));
  return (
    <div className={styles.menuBody}>
      <label className={styles.field}>
        <span>Group by</span>
        <select
          className={styles.select}
          data-testid="group-property"
          value={view.groupBy ?? ''}
          onChange={(event) =>
            save(updateView(db, view.id, { groupBy: event.target.value || null }))
          }
        >
          <option value="">None</option>
          {groupable.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name || 'Untitled'}
            </option>
          ))}
        </select>
      </label>
      {groupable.length === 0 && (
        <div className={styles.hint}>Add a select, status or checkbox property to group by.</div>
      )}
    </div>
  );
}

function Properties({ db, view, save }: PanelProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const columns = viewColumns(db, view);
  if (editing) {
    return (
      <div>
        <button type="button" className={styles.textButton} onClick={() => setEditing(null)}>
          <Icon name="back" size={14} /> Properties
        </button>
        <PropertyMenu
          db={db}
          viewId={view.id}
          propertyId={editing}
          save={save}
          onClose={() => setEditing(null)}
        />
      </div>
    );
  }
  return (
    <div className={styles.menuBody}>
      {columns.map((column, index) => (
        <div key={column.propertyId} className={styles.propertyRow} data-testid="property-row">
          <input
            type="checkbox"
            aria-label={`Show ${column.property.name}`}
            data-testid="property-visible"
            checked={column.visible || column.property.type === 'title'}
            disabled={column.property.type === 'title'}
            onChange={(event) =>
              save(setColumnVisible(db, view.id, column.propertyId, event.target.checked))
            }
          />
          <button
            type="button"
            className={styles.propertyName}
            data-testid="property-edit"
            onClick={() => setEditing(column.propertyId)}
          >
            {column.property.name || 'Untitled'}
            <span className={styles.propertyType}>{PROPERTY_TYPE_NAMES[column.property.type]}</span>
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Move up"
            disabled={index === 0}
            onClick={() => save(moveColumn(db, view.id, column.propertyId, index - 1))}
          >
            <Icon name="arrow-up" size={13} />
          </button>
          <button
            type="button"
            className={styles.iconButton}
            aria-label="Move down"
            disabled={index === columns.length - 1}
            onClick={() => save(moveColumn(db, view.id, column.propertyId, index + 1))}
          >
            <Icon name="arrow-down" size={13} />
          </button>
        </div>
      ))}
      {adding ? (
        <div className={styles.typeGrid} data-testid="property-types">
          {PROPERTY_TYPES.filter((t): t is Exclude<PropertyType, 'title'> => t !== 'title').map(
            (type) => (
              <button
                key={type}
                type="button"
                className={styles.menuItem}
                data-testid={`property-add-${type}`}
                onClick={() => {
                  const { db: next, propertyId } = addProperty(db, type);
                  save(next);
                  setAdding(false);
                  setEditing(propertyId);
                }}
              >
                {PROPERTY_TYPE_NAMES[type]}
              </button>
            ),
          )}
        </div>
      ) : (
        <button
          type="button"
          className={styles.textButton}
          data-testid="property-add"
          onClick={() => setAdding(true)}
        >
          + New property
        </button>
      )}
    </div>
  );
}

/** What a filter keeps, in words: "Status is Done", "Due is before 2026-12-01". */
function describeFilter(filter: ViewFilter, property: DatabaseProperty): string {
  const name = property.name || 'Untitled';
  const operator = OPERATOR_NAMES[filter.operator];
  if (!operatorNeedsValue(filter.operator)) return `${name} ${operator}`;
  if (filter.value === undefined) return `${name} ${operator} …`;
  let value: string;
  if (property.type === 'checkbox') value = filter.value === true ? 'checked' : 'unchecked';
  else if (property.options)
    value = property.options.find((o) => o.id === filter.value)?.name ?? String(filter.value);
  else value = String(filter.value);
  return `${name} ${operator} ${value}`;
}

/** The view's filters as chips under the tabs, each with a remove button. */
export function FilterChips({ db, view, save }: Omit<ToolbarProps, 'onNew'>) {
  if (view.filters.length === 0) return null;
  const byId = new Map(db.properties.map((p) => [p.id, p]));
  return (
    <div className={styles.filterChips} data-testid="filter-chips">
      {view.filters.map((filter) => {
        const property = byId.get(filter.propertyId);
        if (!property) return null;
        return (
          <span key={filter.id} className={styles.filterChip} data-testid="filter-chip">
            {describeFilter(filter, property)}
            <button
              type="button"
              aria-label="Remove filter"
              onClick={() =>
                save(
                  updateView(db, view.id, {
                    filters: view.filters.filter((f) => f.id !== filter.id),
                  }),
                )
              }
            >
              <Icon name="x" size={11} />
            </button>
          </span>
        );
      })}
    </div>
  );
}
