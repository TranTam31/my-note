// Tab strip (ARCHITECTURE.md §9.2): titles from the store, drag to reorder, middle-click closes,
// right-click for Duplicate tab.
import { useRef, useState } from 'react';
import type { Tab } from '../../../shared/bridge';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import styles from './TabStrip.module.css';
import { displayTitle, useTarget } from '../../services/targets';
import { Icon } from '../../ui/icon/Icon';

export interface TabStripProps {
  tabs: Tab[];
  activeTabId: string;
  onActivate(tabId: string): void;
  onClose(tabId: string): void;
  onMove(tabId: string, toIndex: number): void;
  onDuplicate(tabId: string): void;
  onNewTab(): void;
}

export function TabStrip(props: TabStripProps) {
  const dragged = useRef<string | null>(null);
  const [menu, setMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  const items = (tabId: string): MenuItem[] => [
    { label: 'Duplicate tab', run: () => props.onDuplicate(tabId) },
    { label: 'Close tab', run: () => props.onClose(tabId) },
  ];
  return (
    <div className={styles.strip} role="tablist" data-testid="tab-strip">
      {props.tabs.map((tab, index) => (
        <TabButton
          key={tab.id}
          tab={tab}
          active={tab.id === props.activeTabId}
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
        title="New tab (Ctrl+T)"
        data-testid="new-tab"
        onClick={props.onNewTab}
      >
        <Icon name="plus" />
      </button>
      {menu && <MenuPopup at={menu} items={items(menu.tabId)} onClose={() => setMenu(null)} />}
    </div>
  );
}

function TabButton({
  tab,
  active,
  onClick,
  onClose,
  onContextMenu,
  onDragStart,
  onDrop,
}: {
  tab: Tab;
  active: boolean;
  onClick(): void;
  onClose(): void;
  onContextMenu(x: number, y: number): void;
  onDragStart(): void;
  onDrop(): void;
}) {
  const target = useTarget(tab.current.main);
  const title = target === undefined ? '' : displayTitle(target);
  return (
    <div
      role="tab"
      aria-selected={active}
      className={`${styles.tab} ${active ? styles.active : ''}`}
      data-testid="tab"
      data-tab-id={tab.id}
      data-page-id={tab.current.main}
      title={title}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('application/x-mynote-tab', tab.id);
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
      <span className={styles.icon} aria-hidden="true">
        {target?.icon ?? '📄'}
      </span>
      <span className={styles.title}>{title}</span>
      <button
        type="button"
        className={styles.close}
        aria-label="Close tab"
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
