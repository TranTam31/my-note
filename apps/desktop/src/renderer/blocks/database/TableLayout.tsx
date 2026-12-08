// The Table layout (PLAN.md P5.3) with TanStack Table: visible properties as columns in the view's
// order, widths saved per view when a resize ends, cells edited in place.
import {
  setColumnWidth,
  viewColumns,
  type DatabaseProperty,
  type QueriedRecord,
} from '@mynote/model';
import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnSizingState,
} from '@tanstack/react-table';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import { howFromEvent, nav } from '../../services/navigation';
import { updatePage } from '../../services/page-actions';
import { setRecordValue, trashRecord } from './actions';
import styles from './Database.module.css';
import { PROPERTY_ICONS } from './property-icons';
import type { LayoutProps } from './DatabaseView';
import { GroupLabel, sections } from './groups';
import { anchorBelow, Popover, type Anchor } from '../../ui/popover/Popover';
import { PropertyMenu } from './PropertyMenu';
import { TextInput, ValueEditor } from './ValueEditor';
import { Icon } from '../../ui/icon/Icon';

type Meta = { property: DatabaseProperty };

export function TableLayout({ db, view, result, save, createOption, onNew, focusId }: LayoutProps) {
  const [sizing, setSizing] = useState<ColumnSizingState>({});
  const [headerMenu, setHeaderMenu] = useState<{ propertyId: string; at: Anchor } | null>(null);
  const [rowMenu, setRowMenu] = useState<{ at: Anchor; items: MenuItem[] } | null>(null);

  const columns = useMemo<ColumnDef<QueriedRecord>[]>(
    () =>
      viewColumns(db, view)
        .filter((c) => c.visible || c.property.type === 'title')
        .map((c) => ({
          id: c.propertyId,
          size: c.width ?? (c.property.type === 'title' ? 280 : 180),
          minSize: 60,
          maxSize: 2_000,
          meta: { property: c.property } satisfies Meta,
        })),
    [db, view],
  );

  // A new view starts from its own saved widths.
  useEffect(() => setSizing({}), [view.id]);

  // TanStack Table returns functions the React Compiler cannot memoize; this component is skipped.
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data: result.records,
    columns,
    getRowId: (record) => record.id,
    getCoreRowModel: getCoreRowModel(),
    columnResizeMode: 'onEnd',
    enableColumnResizing: true,
    state: { columnSizing: sizing },
    onColumnSizingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sizing) : updater;
      setSizing(next);
      // With `onEnd`, sizes change once, when the drag ends: save what moved.
      let props = db;
      for (const [propertyId, width] of Object.entries(next)) {
        const saved = view.columns.find((c) => c.propertyId === propertyId)?.width;
        if (saved !== Math.round(width)) props = setColumnWidth(props, view.id, propertyId, width);
      }
      if (props !== db) save(props);
    },
  });

  const headers = table.getHeaderGroups()[0]!.headers;
  const resizing = table.getState().columnSizingInfo;
  const width = table.getTotalSize();

  const openMenu = (record: QueriedRecord, at: Anchor) =>
    setRowMenu({
      at,
      items: [
        { label: 'Open in side peek', run: () => nav.openPage(record.id, 'peek') },
        { label: 'Open in new tab', run: () => nav.openPage(record.id, 'newTab') },
        { label: 'Delete', danger: true, run: () => void trashRecord(record.id) },
      ],
    });

  const cell = (record: QueriedRecord, property: DatabaseProperty): ReactNode => {
    if (property.type === 'title') {
      return (
        <div className={styles.titleCell}>
          <button
            type="button"
            className={styles.rowMenuButton}
            aria-label="Record actions"
            data-testid="record-menu"
            onClick={(event) => openMenu(record, anchorBelow(event.currentTarget))}
          >
            <Icon name="dots" size={14} />
          </button>
          {record.icon && <span aria-hidden="true">{record.icon}</span>}
          <TextInput
            className={styles.cellInput}
            testId="record-title"
            placeholder="Untitled"
            autoFocus={record.id === focusId}
            value={record.title}
            onCommit={(title) => void updatePage(record.id, { title })}
          />
          <button
            type="button"
            className={styles.openButton}
            data-testid="record-open"
            onClick={(event) => {
              const how = howFromEvent(event);
              nav.openPage(record.id, how === 'replace' ? 'peek' : how);
            }}
          >
            <Icon name="peek" size={12} />
            Open
          </button>
        </div>
      );
    }
    return (
      <ValueEditor
        property={property}
        value={record.values[property.id]}
        testId="record-value"
        onChange={(value) => void setRecordValue(record.id, property.id, value)}
        onCreateOption={(name) => createOption(property.id, name)}
      />
    );
  };

  const rows = table.getRowModel().rowsById;
  const colSpan = headers.length;

  return (
    <div className={styles.tableScroll}>
      <table className={styles.table} style={{ width }} data-testid="database-table">
        <colgroup>
          {headers.map((header) => (
            <col key={header.id} style={{ width: header.getSize() }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {headers.map((header) => {
              const property = (header.column.columnDef.meta as Meta).property;
              return (
                <th
                  key={header.id}
                  className={styles.th}
                  data-testid="database-column"
                  data-property-id={property.id}
                >
                  <button
                    type="button"
                    className={styles.thButton}
                    onClick={(event) =>
                      setHeaderMenu({
                        propertyId: property.id,
                        at: anchorBelow(event.currentTarget),
                      })
                    }
                  >
                    <Icon name={PROPERTY_ICONS[property.type]} size={14} />
                    <span>{property.name || 'Untitled'}</span>
                  </button>
                  <div
                    className={`${styles.resizer} ${header.column.getIsResizing() ? styles.resizing : ''}`}
                    data-testid="column-resizer"
                    onMouseDown={header.getResizeHandler()}
                    style={
                      header.column.getIsResizing()
                        ? { transform: `translateX(${resizing.deltaOffset ?? 0}px)` }
                        : undefined
                    }
                  />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sections(result).map((section) => (
            <SectionRows key={section.key ?? 'all'}>
              {section.key !== undefined && (
                <tr
                  className={styles.groupRow}
                  data-testid="database-group"
                  data-group={section.key}
                >
                  <td colSpan={colSpan}>
                    <GroupLabel db={db} view={view} groupKey={section.key} count={section.count} />
                    <button
                      type="button"
                      className={styles.iconButton}
                      aria-label="New record in this group"
                      data-testid="group-add"
                      onClick={() => onNew(section.key)}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                  </td>
                </tr>
              )}
              {section.records.map((record) => {
                const row = rows[record.id];
                if (!row) return null;
                return (
                  <tr
                    key={record.id}
                    className={styles.row}
                    data-testid="database-row"
                    data-record-id={record.id}
                  >
                    {row.getVisibleCells().map((c) => (
                      <td key={c.id} className={styles.td}>
                        {cell(record, (c.column.columnDef.meta as Meta).property)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </SectionRows>
          ))}
          <tr>
            <td colSpan={colSpan}>
              <button
                type="button"
                className={styles.newRow}
                data-testid="database-new-row"
                onClick={() => onNew()}
              >
                <Icon name="plus" size={14} />
                New
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      {headerMenu && (
        <Popover at={headerMenu.at} onClose={() => setHeaderMenu(null)} width={340}>
          <PropertyMenu
            db={db}
            viewId={view.id}
            propertyId={headerMenu.propertyId}
            save={save}
            onClose={() => setHeaderMenu(null)}
          />
        </Popover>
      )}
      {rowMenu && (
        <MenuPopup at={rowMenu.at} items={rowMenu.items} onClose={() => setRowMenu(null)} />
      )}
    </div>
  );
}

function SectionRows({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
