// Sidebar (ARCHITECTURE.md §9.1): the root's pages and the subpages of expanded pages (pages that
// sit directly on a page). Drag beside or inside, ⋯ menu, new page, trash.
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import type { SidebarPage } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import { Menu, type MenuItem } from '../../ui/menu/Menu';
import { howFromEvent, nav } from '../../services/navigation';
import { openSearch } from '../../dialogs/search/search';
import {
  createPage,
  duplicatePage,
  movePage,
  trashPage,
  updatePage,
} from '../../services/page-actions';
import { pickPage } from '../../dialogs/page-picker/picker';
import styles from './Sidebar.module.css';
import { ThemeSwitch } from './ThemeSwitch';
import { useRevision } from '../../services/workspace';
import { Icon } from '../../ui/icon/Icon';
import { Kbd } from '../../ui/button/Kbd';

const EXPANDED_KEY = 'mynote-sidebar-expanded';
const DRAG_TYPE = 'application/x-mynote-page';

type DropZone = 'before' | 'inside' | 'after';

function loadExpanded(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(EXPANDED_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

export interface SidebarProps {
  rootId: string;
  activePageId: string | undefined;
  onOpenTrash(): void;
}

export function Sidebar({ rootId, activePageId, onOpenTrash }: SidebarProps) {
  const revision = useRevision();
  const [expanded, setExpanded] = useState(loadExpanded);
  const [children, setChildren] = useState<Map<string, SidebarPage[]>>(new Map());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | null>(null);
  const dragged = useRef<string | null>(null);

  // Load the root's pages and those of every expanded page; reload when the store changes.
  useEffect(() => {
    let cancelled = false;
    const parents = [rootId, ...expanded];
    void Promise.all(
      parents.map(async (parentId) => {
        const result = await call('pages.children', { parentId }).catch(() => null);
        return [parentId, result] as const;
      }),
    ).then((entries) => {
      if (cancelled) return;
      const next = new Map<string, SidebarPage[]>();
      for (const [parentId, list] of entries) if (list) next.set(parentId, list);
      setChildren(next);
    });
    return () => {
      cancelled = true;
    };
  }, [rootId, expanded, revision]);

  const toggle = useCallback((id: string, open?: boolean) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (open ?? !next.has(id)) next.add(id);
      else next.delete(id);
      window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]));
      return next;
    });
  }, []);

  const parentOf = (id: string): string | undefined => {
    for (const [parentId, list] of children) if (list.some((p) => p.id === id)) return parentId;
    return undefined;
  };

  const newPage = async (parentId: string) => {
    const page = await createPage(parentId);
    if (!page) return;
    if (parentId !== rootId) toggle(parentId, true);
    setRenaming(page.id);
    nav.openPage(page.id, 'replace');
  };

  const menuFor = (page: SidebarPage): MenuItem[] => {
    const parentId = parentOf(page.id) ?? rootId;
    const siblings = children.get(parentId) ?? [];
    const index = siblings.findIndex((p) => p.id === page.id);
    return [
      { label: 'Rename', run: () => setRenaming(page.id) },
      { label: 'Duplicate', run: () => void duplicatePage(page.id) },
      {
        label: 'Move up',
        disabled: index <= 0,
        run: () => void movePage(page.id, parentId, { before: siblings[index - 1]!.id }),
      },
      {
        label: 'Move down',
        disabled: index < 0 || index >= siblings.length - 1,
        run: () => void movePage(page.id, parentId, { after: siblings[index + 1]!.id }),
      },
      {
        label: 'Move to…',
        run: () =>
          void (async () => {
            const choice = await pickPage({
              title: 'Move to',
              exclude: new Set([page.id]),
              allowTopLevel: true,
            });
            if (!choice) return;
            await movePage(page.id, choice === 'top' ? rootId : choice.id);
          })(),
      },
      { label: 'Open in side peek', run: () => nav.openPage(page.id, 'peek') },
      { label: 'Open in new tab', run: () => nav.openPage(page.id, 'newTabFront') },
      { label: 'Move to trash', danger: true, run: () => void trashPage(page.id) },
    ];
  };

  const zoneFor = (event: DragEvent<HTMLElement>): DropZone => {
    const rect = event.currentTarget.getBoundingClientRect();
    const y = (event.clientY - rect.top) / rect.height;
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
  };

  const onDrop = (target: SidebarPage, zone: DropZone) => {
    const id = dragged.current;
    dragged.current = null;
    setDrop(null);
    if (!id || id === target.id) return;
    if (zone === 'inside') {
      toggle(target.id, true);
      void movePage(id, target.id);
    } else {
      const parentId = parentOf(target.id) ?? rootId;
      void movePage(id, parentId, zone === 'before' ? { before: target.id } : { after: target.id });
    }
  };

  const renderList = (parentId: string, depth: number) => {
    const list = children.get(parentId);
    if (!list) return null;
    if (list.length === 0 && depth > 0) {
      return (
        <div className={styles.empty} style={{ paddingLeft: 12 + depth * 14 }}>
          No pages inside
        </div>
      );
    }
    return list.map((page) => {
      const open = expanded.has(page.id);
      const zone = drop?.id === page.id ? drop.zone : null;
      return (
        <div key={page.id} data-testid="sidebar-item" data-page-id={page.id}>
          <div
            className={[
              styles.row,
              page.id === activePageId ? styles.active : '',
              zone ? styles[`drop-${zone}`] : '',
            ].join(' ')}
            style={{ paddingLeft: 4 + depth * 14 }}
            draggable={renaming !== page.id}
            onDragStart={(event) => {
              dragged.current = page.id;
              event.dataTransfer.setData(DRAG_TYPE, page.id);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragEnd={() => {
              dragged.current = null;
              setDrop(null);
            }}
            onDragOver={(event) => {
              if (!dragged.current || dragged.current === page.id) return;
              event.preventDefault();
              const next = zoneFor(event);
              if (drop?.id !== page.id || drop.zone !== next) setDrop({ id: page.id, zone: next });
            }}
            onDragLeave={() => setDrop((d) => (d?.id === page.id ? null : d))}
            onDrop={(event) => {
              event.preventDefault();
              onDrop(page, zoneFor(event));
            }}
          >
            <button
              type="button"
              className={styles.expander}
              aria-label={open ? 'Collapse' : 'Expand'}
              data-testid="sidebar-expand"
              onClick={() => toggle(page.id)}
            >
              <span className={open ? styles.chevronOpen : styles.chevron}>
                <Icon name="chev" size={12} />
              </span>
            </button>
            {renaming === page.id ? (
              <RenameInput
                initial={page.title}
                onDone={(title) => {
                  setRenaming(null);
                  if (title !== null && title !== page.title) void updatePage(page.id, { title });
                }}
              />
            ) : (
              <button
                type="button"
                className={styles.link}
                data-testid="sidebar-link"
                onClick={(event) => nav.openPage(page.id, howFromEvent(event))}
                onAuxClick={(event) => {
                  if (event.button === 1) nav.openPage(page.id, 'newTab');
                }}
              >
                <span className={styles.icon} aria-hidden="true">
                  {page.icon ?? '📄'}
                </span>
                <span className={styles.title} data-testid="sidebar-title">
                  {page.title || 'Untitled'}
                </span>
              </button>
            )}
            <Menu
              label="Page actions"
              testId="sidebar-menu"
              className={styles.action}
              items={() => menuFor(page)}
            >
              <Icon name="dots" size={14} />
            </Menu>
            <button
              type="button"
              className={styles.action}
              aria-label="Add a page inside"
              title="Add a page inside"
              onClick={() => void newPage(page.id)}
            >
              <Icon name="plus" size={14} />
            </button>
          </div>
          {open && renderList(page.id, depth + 1)}
        </div>
      );
    });
  };

  return (
    <nav className={styles.sidebar} data-testid="sidebar" aria-label="Pages">
      <button
        type="button"
        className={styles.search}
        data-testid="open-search"
        title="Search (Ctrl+P)"
        onClick={() => openSearch()}
      >
        <span className={styles.label}>
          <Icon name="search" />
          Search
        </span>
        <Kbd>Ctrl P</Kbd>
      </button>
      <div className={styles.heading}>Pages</div>
      <div className={styles.tree}>{renderList(rootId, 0)}</div>
      <div className={styles.footer}>
        <button
          type="button"
          className={styles.footerButton}
          data-testid="new-page"
          onClick={() => void newPage(rootId)}
        >
          <Icon name="plus" />
          New page
        </button>
        <button
          type="button"
          className={styles.footerButton}
          data-testid="open-trash"
          onClick={onOpenTrash}
        >
          <Icon name="trash" />
          Trash
        </button>
        <ThemeSwitch />
      </div>
    </nav>
  );
}

function RenameInput({ initial, onDone }: { initial: string; onDone(title: string | null): void }) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (title: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(title);
  };
  return (
    <input
      className={styles.rename}
      data-testid="sidebar-rename"
      autoFocus
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={() => finish(value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(value);
        if (event.key === 'Escape') finish(null);
      }}
    />
  );
}
