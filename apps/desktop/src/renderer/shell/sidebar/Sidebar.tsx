// Sidebar (ARCHITECTURE.md §9.1, design/ui-prototype.html): workspace header with the collapse
// button, Search and New page, the root's pages and the subpages of expanded pages (pages that sit
// directly on a page), then the trash and the theme switch. Drag beside or inside, ⋯ menu. The
// Journal and English are fixed entries; English lists its pages and Topics records below it.
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { SidebarPage, StudyOverview } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import { Menu, type MenuItem } from '../../ui/menu/Menu';
import { howFromEvent, nav } from '../../services/navigation';
import { openSearch } from '../../dialogs/search/search';
import {
  createPage,
  duplicatePage,
  movePage,
  PAGE_DRAG_TYPE,
  trashPage,
  updatePage,
} from '../../services/page-actions';
import { pickPage } from '../../dialogs/page-picker/picker';
import {
  backUpNow,
  exportArchive,
  openArchive,
  restoreBackup,
} from '../../dialogs/import-report/archive';
import { importCsv } from '../../dialogs/import-report/CsvImport';
import {
  importMarkdown,
  importNotionExport,
  repairFromNotionExport,
} from '../../dialogs/import-report/ImportReport';
import { turnLinksIntoMentions } from '../../dialogs/link-mentions/LinkMentions';
import styles from './Sidebar.module.css';
import { openSettings } from '../../dialogs/settings/settings';
import { ThemeSwitch } from './ThemeSwitch';
import { WorkspaceMenu } from './WorkspaceMenu';
import { getWorkspace, setStudyId, useRevision } from '../../services/workspace';
import { openStudySetup } from '../../dialogs/study/StudySetup';
import { Icon } from '../../ui/icon/Icon';
import { IconButton } from '../../ui/button/IconButton';
import { useShortcutKbd, useShortcutLabel, withShortcut } from '../../services/shortcuts';
import { Kbd } from '../../ui/button/Kbd';
import type { SidebarState } from './useSidebar';

const EXPANDED_KEY = 'mynote-sidebar-expanded';
/** Set while the list under English is folded away (open by default). */
const STUDY_FOLDED_KEY = 'mynote-sidebar-study-folded';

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
  /** The active tab shows the vocabulary view (§14.6). */
  vocabularyActive: boolean;
  onOpenTrash(): void;
  state: SidebarState;
}

export function Sidebar({
  rootId,
  activePageId,
  vocabularyActive,
  onOpenTrash,
  state,
}: SidebarProps) {
  const revision = useRevision();
  const sidebarKey = useShortcutLabel('toggleSidebar');
  const searchKey = useShortcutLabel('search');
  const searchKbd = useShortcutKbd('search');
  const settingsKey = useShortcutLabel('settings');
  const [expanded, setExpanded] = useState(loadExpanded);
  const [loaded, setLoaded] = useState<Map<string, SidebarPage[]>>(new Map());
  const [study, setStudy] = useState<StudyOverview | null>(null);
  const [studyOpen, setStudyOpen] = useState(
    () => window.localStorage.getItem(STUDY_FOLDED_KEY) === null,
  );
  const toggleStudy = () =>
    setStudyOpen((open) => {
      if (open) window.localStorage.setItem(STUDY_FOLDED_KEY, '1');
      else window.localStorage.removeItem(STUDY_FOLDED_KEY);
      return !open;
    });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; zone: DropZone } | null>(null);
  const dragged = useRef<string | null>(null);
  const [trashCount, setTrashCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void call('trash.list', {})
      .then((entries) => !cancelled && setTrashCount(entries.length))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [revision]);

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
      setLoaded(next);
    });
    return () => {
      cancelled = true;
    };
  }, [rootId, expanded, revision]);

  // English study (§14.6): the study block and the entries under it, reloaded with the store.
  useEffect(() => {
    let cancelled = false;
    void call('study.get', {})
      .then((overview) => {
        if (cancelled) return;
        if (overview) setStudyId(overview.id);
        setStudy(overview);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [revision]);

  // The entries under English sit with the other lists, so their sub-pages expand as any page's.
  const children = useMemo(
    () => (study ? new Map([...loaded, [study.id, study.children]]) : loaded),
    [loaded, study],
  );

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
    if (parentId === study?.id) {
      // A topic or page listed under English: its parent may be the Topics database, so the
      // sidebar does not reorder or move it; the database's own view does.
      return [
        { label: 'Rename', run: () => setRenaming(page.id) },
        { label: 'Open in side peek', run: () => nav.openPage(page.id, 'peek') },
        { label: 'Open in new tab', run: () => nav.openPage(page.id, 'newTabFront') },
        { label: 'Move to trash', danger: true, run: () => void trashPage(page.id) },
      ];
    }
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
    // Entries under English are not reordered from the sidebar (see `menuFor`).
    if (zone !== 'inside' && study && parentOf(target.id) === study.id) return;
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
        <div className={styles.empty} style={{ paddingLeft: 30 + depth * 14 }}>
          No pages inside
        </div>
      );
    }
    return list.map((page) => {
      const open = expanded.has(page.id);
      const zone = drop?.id === page.id ? drop.zone : null;
      return (
        <div
          key={page.id}
          data-testid="sidebar-item"
          data-page-id={page.id}
          role="treeitem"
          aria-expanded={open}
          aria-selected={page.id === activePageId}
        >
          <div
            data-testid="sidebar-row"
            className={[
              styles.row,
              page.id === activePageId ? styles.active : '',
              zone ? styles[`drop-${zone}`] : '',
            ]
              .filter(Boolean)
              .join(' ')}
            style={{ paddingLeft: 4 + depth * 14 }}
            draggable={renaming !== page.id && parentId !== study?.id}
            onDragStart={(event) => {
              dragged.current = page.id;
              event.dataTransfer.setData(PAGE_DRAG_TYPE, page.id);
              // Moved in the sidebar; linked (a mention) when dropped on the Journal (§14.3).
              event.dataTransfer.effectAllowed = 'linkMove';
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
            {/* The page's icon, which turns into the fold arrow while the row is hovered. */}
            <span className={styles.slot}>
              <span className={styles.icon} aria-hidden="true">
                {page.icon ?? '📄'}
              </span>
              <button
                type="button"
                className={styles.expander}
                aria-label={open ? 'Collapse' : 'Expand'}
                tabIndex={-1}
                data-testid="sidebar-expand"
                onClick={() => toggle(page.id)}
              >
                <span className={open ? styles.chevronOpen : styles.chevron}>
                  <Icon name="chev" size={12} />
                </span>
              </button>
            </span>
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
                <span className={styles.title} data-testid="sidebar-title">
                  {page.title || 'Untitled'}
                </span>
              </button>
            )}
            <span className={styles.actions}>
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
            </span>
          </div>
          {open && children.has(page.id) && (
            <div className={styles.children} role="group">
              <div>{renderList(page.id, depth + 1)}</div>
            </div>
          )}
        </div>
      );
    });
  };

  const closed = !state.open;
  return (
    <aside
      className={styles.sidebar}
      data-testid="sidebar"
      data-state={state.open ? 'open' : state.floating ? 'floating' : 'closed'}
      aria-label="Sidebar"
      inert={closed && !state.floating}
      onMouseEnter={closed ? state.enter : undefined}
      onMouseLeave={closed ? state.leave : undefined}
    >
      <div className={styles.inner}>
        <div className={styles.head}>
          <WorkspaceMenu />
          <IconButton
            icon="dchev-left"
            label={closed ? 'Keep sidebar open' : 'Close sidebar'}
            title={withShortcut(closed ? 'Keep sidebar open' : 'Close sidebar', sidebarKey)}
            className={closed ? styles.pin : undefined}
            data-testid="sidebar-toggle"
            onClick={state.toggle}
          />
        </div>
        <div className={styles.nav}>
          <button
            type="button"
            className={styles.item}
            data-testid="open-search"
            title={withShortcut('Search', searchKey)}
            onClick={() => openSearch()}
          >
            <Icon name="search" />
            Search
            {searchKbd !== null && <Kbd>{searchKbd}</Kbd>}
          </button>
          {/* A fixed entry, not a page in the tree (§14.3). */}
          <button
            type="button"
            className={styles.item}
            data-testid="open-journal"
            onClick={(event) => {
              // The Journal's weeks: a view of its own, never in the side peek.
              const how = howFromEvent(event);
              nav.openJournal({}, how === 'peek' ? 'replace' : how);
            }}
            onAuxClick={(event) => {
              const journalId = getWorkspace()?.journalId;
              if (event.button === 1 && journalId) nav.openPage(journalId, 'newTab');
            }}
          >
            <Icon name="journal" />
            Journal
            <Kbd>Ctrl J</Kbd>
          </button>
          {/* A fixed entry too (§14.6): the study page, or its setup while there is none. */}
          <div className={study ? `${styles.studyEntry} ${styles.foldable}` : styles.studyEntry}>
            <button
              type="button"
              className={styles.item}
              data-testid="open-study"
              aria-current={study !== null && study.id === activePageId ? 'page' : undefined}
              onClick={(event) => {
                if (study) nav.openPage(study.id, howFromEvent(event));
                else openStudySetup();
              }}
              onAuxClick={(event) => {
                if (event.button === 1 && study) nav.openPage(study.id, 'newTab');
              }}
            >
              <span className={styles.studyIcon}>
                <Icon name="book" />
              </span>
              <span className={styles.studyTitle}>{study?.title || 'English'}</span>
            </button>
            {study && (
              <button
                type="button"
                className={styles.studyToggle}
                aria-label={studyOpen ? 'Collapse English' : 'Expand English'}
                aria-expanded={studyOpen}
                tabIndex={-1}
                data-testid="study-expand"
                onClick={toggleStudy}
              >
                <span className={studyOpen ? styles.chevronOpen : styles.chevron}>
                  <Icon name="chev" size={12} />
                </span>
              </button>
            )}
          </div>
          {study && studyOpen && study.children.length > 0 && (
            <div
              className={styles.studyTree}
              role="tree"
              aria-label="English"
              data-testid="study-tree"
            >
              {renderList(study.id, 1)}
            </div>
          )}
          {study && studyOpen && (
            // design/english.html: Vocabulary under English's pages, with how many terms it has.
            <button
              type="button"
              className={`${styles.item} ${styles.vocabItem}`}
              data-testid="open-vocabulary"
              aria-current={vocabularyActive ? 'page' : undefined}
              onClick={(event) => {
                const how = howFromEvent(event);
                nav.openVocabulary({ kind: 'vocabulary' }, how === 'peek' ? 'replace' : how);
              }}
              onAuxClick={(event) => {
                if (event.button === 1) nav.openVocabulary({ kind: 'vocabulary' }, 'newTab');
              }}
            >
              <Icon name="collect" />
              Vocabulary
              <span className={styles.count} data-testid="vocabulary-count">
                {study.terms}
              </span>
            </button>
          )}
          <button
            type="button"
            className={styles.item}
            data-testid="new-page"
            onClick={() => void newPage(rootId)}
          >
            <Icon name="plus" />
            New page
          </button>
        </div>
        <div className={styles.label}>
          Pages
          <IconButton
            icon="plus"
            label="Add a page"
            size="small"
            className={styles.labelAction}
            onClick={() => void newPage(rootId)}
          />
        </div>
        <div className={styles.tree} role="tree" aria-label="Pages">
          {renderList(rootId, 0)}
        </div>
        <div className={styles.foot}>
          <Menu
            label="Import and export"
            testId="open-import"
            className={styles.item}
            items={() => [
              {
                label: 'Notion export (HTML, ZIP)',
                icon: 'import',
                run: () => void importNotionExport(),
              },
              {
                label: 'Repair from a Notion export',
                icon: 'restore',
                run: () => void repairFromNotionExport(),
              },
              {
                label: 'Turn links into mentions',
                icon: 'link',
                run: () => void turnLinksIntoMentions(),
              },
              {
                label: 'Markdown files (.md, ZIP)',
                icon: 'file',
                run: () => void importMarkdown('files'),
              },
              {
                label: 'Markdown folder',
                icon: 'file',
                run: () => void importMarkdown('folder'),
              },
              {
                label: 'CSV as a database',
                icon: 'db',
                run: () => void importCsv(),
              },
              {
                label: 'Open a MyNote archive',
                icon: 'arrow-in',
                separated: true,
                run: () => void openArchive(),
              },
              {
                label: 'Export everything (MyNote archive)',
                icon: 'copy',
                run: () => void exportArchive(),
              },
              {
                label: 'Back up now',
                icon: 'shield',
                separated: true,
                run: () => void backUpNow(),
              },
              {
                label: 'Restore a backup',
                icon: 'restore',
                run: () => void restoreBackup(),
              },
            ]}
          >
            <Icon name="import" />
            Import &amp; export
          </Menu>
          <button
            type="button"
            className={styles.item}
            data-testid="open-trash"
            onClick={onOpenTrash}
          >
            <Icon name="trash" />
            Trash
            {trashCount > 0 && (
              <span className={styles.count} data-testid="trash-count">
                {trashCount}
              </span>
            )}
          </button>
          <button
            type="button"
            className={styles.item}
            data-testid="open-settings"
            title={withShortcut('Settings', settingsKey)}
            onClick={() => openSettings()}
          >
            <Icon name="gear" />
            Settings
            <Kbd>Ctrl ,</Kbd>
          </button>
          <ThemeSwitch />
        </div>
      </div>
    </aside>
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
