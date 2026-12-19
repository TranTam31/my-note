// Tab strip (ARCHITECTURE.md §9.2): titles from the store, drag to reorder, middle-click closes,
// right-click for the tab menu (PLAN.md P13.7). Web tabs (PLAN.md P12.2) show the site's icon and title, a spinner
// while loading, and a small private mark.
import { displayAddress } from '@mynote/model';
import { useRef, useState, type ReactNode } from 'react';
import type { Tab } from '../../../shared/bridge';
import { useWebTabStatus } from '../../services/web-tabs';
import { isWebTab, type ShellTab, type WebTab } from './tabs';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import styles from './TabStrip.module.css';
import { displayTitle, useTarget } from '../../services/targets';
import { Icon } from '../../ui/icon/Icon';
import { journalViewTitle } from '../../page/journal/today';
import { useTopics } from '../../services/topics';
import { isJournal } from '../../services/workspace';
import { useShortcutLabel, withShortcut } from '../../services/shortcuts';

export interface TabStripProps {
  tabs: ShellTab[];
  activeTabId: string;
  onActivate(tabId: string): void;
  onClose(tabId: string): void;
  onMove(tabId: string, toIndex: number): void;
  onDuplicate(tabId: string): void;
  /** Close other tabs, or Close tabs to the right of `tabId`. */
  onCloseOthers(tabId: string, which: 'others' | 'right'): void;
  /** Whether Reopen closed tab has a tab to bring back. */
  canReopen: boolean;
  onReopen(): void;
  onNewTab(): void;
}

export function TabStrip(props: TabStripProps) {
  const closeKey = useShortcutLabel('closeTab');
  const reopenKey = useShortcutLabel('reopenTab');
  const newTabKey = useShortcutLabel('newTab');
  const dragged = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  // Tabs restored at start appear at once; tabs opened later grow in.
  const [restored] = useState(() => new Set(props.tabs.map((tab) => tab.id)));
  const items = (tabId: string): MenuItem[] => {
    const at = props.tabs.findIndex((tab) => tab.id === tabId);
    return [
      {
        label: 'Duplicate tab',
        testId: 'tab-menu-duplicate',
        run: () => props.onDuplicate(tabId),
      },
      {
        label: 'Close tab',
        ...(closeKey !== null ? { hint: closeKey } : {}),
        testId: 'tab-menu-close',
        separated: true,
        run: () => props.onClose(tabId),
      },
      {
        label: 'Close other tabs',
        testId: 'tab-menu-close-others',
        disabled: props.tabs.length < 2,
        run: () => props.onCloseOthers(tabId, 'others'),
      },
      {
        label: 'Close tabs to the right',
        testId: 'tab-menu-close-right',
        disabled: at < 0 || at === props.tabs.length - 1,
        run: () => props.onCloseOthers(tabId, 'right'),
      },
      {
        label: 'Reopen closed tab',
        ...(reopenKey !== null ? { hint: reopenKey } : {}),
        testId: 'tab-menu-reopen',
        separated: true,
        disabled: !props.canReopen,
        run: props.onReopen,
      },
    ];
  };
  return (
    <div className={styles.strip} role="tablist" data-testid="tab-strip">
      {props.tabs.map((tab, index) => (
        <TabButton
          key={tab.id}
          tab={tab}
          active={tab.id === props.activeTabId}
          opening={!restored.has(tab.id)}
          onClick={() => props.onActivate(tab.id)}
          onClose={() => props.onClose(tab.id)}
          onContextMenu={(x, y) => setMenu({ tabId: tab.id, x, y })}
          onDragStart={() => {
            dragged.current = tab.id;
          }}
          onDrop={() => {
            if (dragged.current && dragged.current !== tab.id) props.onMove(dragged.current, index);
            dragged.current = null;
          }}
        />
      ))}
      <button
        type="button"
        className={styles.newTab}
        aria-label="New tab"
        title={withShortcut('New tab', newTabKey)}
        data-testid="new-tab"
        onClick={props.onNewTab}
      >
        <Icon name="plus" />
      </button>
      {menu && (
        <MenuPopup
          at={menu}
          items={items(menu.tabId)}
          testId="tab-menu"
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}

interface TabButtonProps {
  active: boolean;
  /** Opened while the app runs: it grows in. */
  opening: boolean;
  onClick(): void;
  onClose(): void;
  onContextMenu(x: number, y: number): void;
  onDragStart(): void;
  onDrop(): void;
}

function TabButton({ tab, ...rest }: TabButtonProps & { tab: ShellTab }) {
  return isWebTab(tab) ? (
    <WebTabButton tab={tab} {...rest} />
  ) : (
    <PageTabButton tab={tab} {...rest} />
  );
}

function PageTabButton({ tab, ...rest }: TabButtonProps & { tab: Tab }) {
  const target = useTarget(tab.current.main);
  // The Journal is named by what the tab shows (§14.3).
  const journal = isJournal(tab.current.main);
  const topics = useTopics();
  const vocabulary = tab.current.study?.kind === 'vocabulary';
  const title = journal
    ? journalViewTitle(tab.current, topics)
    : vocabulary
      ? 'Vocabulary'
      : target === undefined
        ? ''
        : displayTitle(target);
  const gone = !journal && target !== undefined && target.state !== 'live';
  return (
    <TabFrame {...rest} tabId={tab.id} title={title} gone={gone} pageId={tab.current.main}>
      <span className={styles.icon} aria-hidden="true">
        {journal ? (
          <Icon name={tab.current.journal?.kind === 'topic' ? 'hash' : 'journal'} size={14} />
        ) : vocabulary ? (
          <Icon name="collect" size={14} />
        ) : (
          (target?.icon ?? '📄')
        )}
      </span>
      <span className={styles.title}>{title}</span>
      {tab.current.peek !== undefined && <PeekBadge pageId={tab.current.peek} />}
    </TabFrame>
  );
}

/** A web tab: the site's icon (a spinner while loading) with the private mark, and its title. */
function WebTabButton({ tab, ...rest }: TabButtonProps & { tab: WebTab }) {
  const status = useWebTabStatus(tab.id);
  const onStart = tab.url === null;
  const loading = !onStart && status?.loading === true;
  const title = onStart
    ? 'New web tab'
    : status?.title || displayAddress(status?.url || tab.url || '').host;
  return (
    <TabFrame {...rest} tabId={tab.id} title={title} web>
      <span className={`${styles.icon} ${styles.webIcon}`} aria-hidden="true">
        {loading ? (
          <span className={styles.spinner} data-testid="tab-spinner" />
        ) : status?.favicon && !onStart ? (
          <img className={styles.favicon} src={status.favicon} alt="" data-testid="tab-favicon" />
        ) : (
          <Icon name="globe" size={14} />
        )}
      </span>
      <span className={styles.title}>{title}</span>
    </TabFrame>
  );
}

function TabFrame({
  tabId,
  title,
  gone = false,
  web = false,
  pageId,
  active,
  opening,
  onClick,
  onClose,
  onContextMenu,
  onDragStart,
  onDrop,
  children,
}: TabButtonProps & {
  tabId: string;
  title: string;
  gone?: boolean;
  web?: boolean;
  pageId?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tab"
      aria-selected={active}
      className={[
        styles.tab,
        active ? styles.active : '',
        gone ? styles.gone : '',
        opening ? styles.opening : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid="tab"
      data-tab-id={tabId}
      data-kind={web ? 'web' : 'page'}
      data-page-id={pageId}
      title={title}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-mynote-tab', tabId);
        onDragStart();
      }}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        onDrop();
      }}
      onMouseDown={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onClick={onClick}
      onAuxClick={(event) => {
        if (event.button === 1) onClose();
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu(event.clientX, event.clientY);
      }}
    >
      {children}
      <button
        type="button"
        className={styles.close}
        aria-label="Close tab"
        title="Close tab (Ctrl+W)"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      >
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}

/** A small mark on a tab whose view has a side peek open, with the peeked page's icon. */
function PeekBadge({ pageId }: { pageId: string }) {
  const target = useTarget(pageId);
  const label = `Side peek: ${displayTitle(target)}`;
  return (
    <span className={styles.peekBadge} title={label} aria-label={label} data-testid="tab-peek">
      <Icon name="peek" size={11} />
      <span aria-hidden="true">{target?.icon ?? '📄'}</span>
    </span>
  );
}
