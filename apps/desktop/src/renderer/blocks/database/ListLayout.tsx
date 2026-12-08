// The List layout (PLAN.md P5.3): one line per record with its icon, title and visible property
// values. A record opens in the side peek; Ctrl+click opens it in a new tab.
import { viewColumns } from '@mynote/model';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import { howFromEvent, nav } from '../../services/navigation';
import { useState } from 'react';
import { trashRecord } from './actions';
import styles from './Database.module.css';
import type { LayoutProps } from './DatabaseView';
import { GroupLabel, sections } from './groups';
import { anchorBelow, type Anchor } from '../../ui/popover/Popover';
import { ValueDisplay } from './ValueEditor';
import { Icon } from '../../ui/icon/Icon';

export function ListLayout({ db, view, result, onNew }: LayoutProps) {
  const [menu, setMenu] = useState<{ at: Anchor; items: MenuItem[] } | null>(null);
  const shown = viewColumns(db, view).filter((c) => c.visible && c.property.type !== 'title');
  return (
    <div className={styles.list} data-testid="database-list">
      {sections(result).map((section) => (
        <div key={section.key ?? 'all'} className={styles.listSection}>
          {section.key !== undefined && (
            <div className={styles.groupRow} data-testid="database-group" data-group={section.key}>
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
            </div>
          )}
          {section.records.map((record) => (
            <div
              key={record.id}
              className={styles.listRow}
              data-testid="database-row"
              data-record-id={record.id}
            >
              <button
                type="button"
                className={styles.listTitle}
                data-testid="record-open"
                onClick={(event) => {
                  const how = howFromEvent(event);
                  nav.openPage(record.id, how === 'replace' ? 'peek' : how);
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) nav.openPage(record.id, 'newTab');
                }}
              >
                <span aria-hidden="true">{record.icon ?? '📄'}</span>
                <span className={record.title ? '' : styles.empty}>
                  {record.title || 'Untitled'}
                </span>
              </button>
              <span className={styles.listValues}>
                {shown.map((c) =>
                  record.values[c.propertyId] === undefined ? null : (
                    <span
                      key={c.propertyId}
                      data-testid="record-value"
                      data-property-id={c.propertyId}
                    >
                      <ValueDisplay property={c.property} value={record.values[c.propertyId]} />
                    </span>
                  ),
                )}
              </span>
              <button
                type="button"
                className={styles.rowMenuButton}
                aria-label="Record actions"
                data-testid="record-menu"
                onClick={(event) =>
                  setMenu({
                    at: anchorBelow(event.currentTarget),
                    items: [
                      { label: 'Open in new tab', run: () => nav.openPage(record.id, 'newTab') },
                      { label: 'Delete', danger: true, run: () => void trashRecord(record.id) },
                    ],
                  })
                }
              >
                <Icon name="dots" size={14} />
              </button>
            </div>
          ))}
        </div>
      ))}
      <button
        type="button"
        className={styles.newRow}
        data-testid="database-new-row"
        onClick={() => onNew()}
      >
        <Icon name="plus" size={14} />
        New
      </button>
      {menu && <MenuPopup at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
