// A database block's view (ARCHITECTURE.md §6.7, §7.4; PLAN.md P5.3): title, view tabs, toolbar,
// and the records in the active view's layout. Records are not BlockNote children: the view
// queries them from the worker and pages them ("Load more").
import {
  addOption,
  addView,
  DEFAULT_PAGE_SIZE,
  deleteView,
  LAYOUT_NAMES,
  updateView,
  valuesForNewRecord,
  type DatabaseProps,
  type DatabaseView as View,
  type ViewLayout,
} from '@mynote/model';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DatabaseQueryResult } from '../../../shared/bridge';
import { request } from '../../services/bridge';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import { nav } from '../../services/navigation';
import { useRevision } from '../../services/workspace';
import { ISLAND_ATTRIBUTE } from '../../ui/islands';
import { addRecord, saveDatabase } from './actions';
import styles from './Database.module.css';
import { ListLayout } from './ListLayout';
import { TableLayout } from './TableLayout';
import { FilterChips, Toolbar } from './Toolbar';
import { TextInput } from './ValueEditor';
import { Icon } from '../../ui/icon/Icon';

const viewKey = (databaseId: string) => `database-view-${databaseId}`;

/** What the layouts need from the view to show and change records. */
export interface LayoutProps {
  db: DatabaseProps;
  view: View;
  result: DatabaseQueryResult;
  save(next: DatabaseProps): void;
  /** Saves and waits, for an option that a value is about to use. */
  createOption(propertyId: string, name: string): Promise<string | null>;
  onNew(group?: string): void;
  /** A record just added here: its title gets the focus. */
  focusId: string | null;
}

export function DatabaseView({ databaseId }: { databaseId: string }) {
  const revision = useRevision();
  const [viewId, setViewId] = useState<string | undefined>(
    () => window.localStorage.getItem(viewKey(databaseId)) ?? undefined,
  );
  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [result, setResult] = useState<DatabaseQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Schema and views as just changed here, until the store's answer arrives. */
  const [local, setLocal] = useState<DatabaseProps | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: MenuItem[] } | null>(
    null,
  );
  const [renaming, setRenaming] = useState<string | null>(null);
  const pendingSaves = useRef(0);
  const sequence = useRef(0);

  useEffect(() => {
    const current = ++sequence.current;
    void request('databases.query', {
      id: databaseId,
      ...(viewId ? { viewId } : {}),
      limit,
    }).then((answer) => {
      if (current !== sequence.current) return;
      if (!answer.ok) {
        setError(answer.error.message);
        return;
      }
      setError(null);
      setResult(answer.value);
      if (pendingSaves.current === 0) setLocal(null);
    });
  }, [databaseId, viewId, limit, revision]);

  const selectView = useCallback(
    (id: string) => {
      setViewId(id);
      setLimit(DEFAULT_PAGE_SIZE);
      window.localStorage.setItem(viewKey(databaseId), id);
    },
    [databaseId],
  );

  const saveNow = useCallback(
    async (next: DatabaseProps): Promise<boolean> => {
      setLocal(next);
      pendingSaves.current += 1;
      try {
        return (await saveDatabase(databaseId, next)) !== null;
      } finally {
        pendingSaves.current -= 1;
      }
    },
    [databaseId],
  );
  const save = useCallback((next: DatabaseProps) => void saveNow(next), [saveNow]);

  if (!result) {
    return (
      <div className={styles.database} data-testid="database" data-database-id={databaseId}>
        <div className={styles.hint}>{error ?? 'Loading…'}</div>
      </div>
    );
  }
  const db = local ?? result.database;
  const view = db.views.find((v) => v.id === (viewId ?? result.viewId)) ?? db.views[0]!;

  const createOption = async (propertyId: string, name: string) => {
    const { db: next, optionId } = addOption(db, propertyId, name);
    return (await saveNow(next)) ? optionId : null;
  };

  const onNew = (group?: string) => {
    const { title, values } = valuesForNewRecord(db, view, group);
    void addRecord(databaseId, { title, values }).then((record) => {
      if (!record) return;
      if (view.layout === 'list') nav.openPage(record.id, 'peek');
      else setFocusId(record.id);
    });
  };

  const tabMenu = (target: View, at: { x: number; y: number }) => {
    const layouts: ViewLayout[] = ['table', 'list'];
    setMenu({
      at,
      items: [
        { label: 'Rename', run: () => setRenaming(target.id) },
        ...layouts.map((layout) => ({
          label: `Show as ${LAYOUT_NAMES[layout].toLowerCase()}`,
          disabled: target.layout === layout,
          run: () => save(updateView(db, target.id, { layout })),
        })),
        {
          label: 'Delete view',
          danger: true,
          disabled: db.views.length <= 1,
          run: () => {
            const next = deleteView(db, target.id);
            save(next);
            selectView(next.views[0]!.id);
          },
        },
      ],
    });
  };

  const layoutProps: LayoutProps = {
    db,
    view,
    result,
    save,
    createOption,
    onNew,
    focusId,
  };

  return (
    <div
      className={styles.database}
      data-testid="database"
      data-database-id={databaseId}
      contentEditable={false}
      {...{ [ISLAND_ATTRIBUTE]: '' }}
    >
      <TextInput
        className={styles.title}
        testId="database-title"
        placeholder="Untitled database"
        value={db.title}
        onCommit={(title) => save({ ...db, title })}
      />
      <div className={styles.tabs} role="tablist">
        {db.views.map((v) =>
          renaming === v.id ? (
            <TextInput
              key={v.id}
              className={styles.tabInput}
              testId="database-view-name"
              autoFocus
              value={v.name}
              onCommit={(name) => {
                setRenaming(null);
                if (name.trim()) save(updateView(db, v.id, { name: name.trim() }));
              }}
            />
          ) : (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={v.id === view.id}
              className={styles.tab}
              data-testid="database-view-tab"
              data-view-id={v.id}
              data-layout={v.layout}
              onClick={(event) => {
                if (v.id !== view.id) return selectView(v.id);
                const rect = event.currentTarget.getBoundingClientRect();
                tabMenu(v, { x: rect.left, y: rect.bottom + 2 });
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                tabMenu(v, { x: event.clientX, y: event.clientY });
              }}
            >
              <Icon name={v.layout === 'table' ? 'table' : 'list'} size={14} /> {v.name}
            </button>
          ),
        )}
        <button
          type="button"
          className={styles.tabAdd}
          aria-label="Add a view"
          data-testid="database-view-add"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            setMenu({
              at: { x: rect.left, y: rect.bottom + 2 },
              items: (['table', 'list'] as const).map((layout) => ({
                label: LAYOUT_NAMES[layout],
                run: () => {
                  const added = addView(db, layout);
                  save(added.db);
                  selectView(added.viewId);
                },
              })),
            });
          }}
        >
          <Icon name="plus" size={14} />
        </button>
        <span className={styles.tabsFill} />
        <Toolbar db={db} view={view} save={save} onNew={() => onNew()} />
      </div>
      <FilterChips db={db} view={view} save={save} />
      {result.viewId !== view.id ? (
        // A view just added here: its records come with the next answer.
        <div className={styles.hint}>Loading…</div>
      ) : view.layout === 'table' ? (
        <TableLayout {...layoutProps} />
      ) : (
        <ListLayout {...layoutProps} />
      )}
      {result.viewId === view.id && result.hasMore && (
        <button
          type="button"
          className={styles.loadMore}
          data-testid="database-load-more"
          onClick={() => setLimit((n) => n + DEFAULT_PAGE_SIZE)}
        >
          Load more ({result.total - result.records.length} more)
        </button>
      )}
      {error && <div className={styles.hint}>{error}</div>}
      {menu && <MenuPopup at={menu.at} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
