// App shell (ARCHITECTURE.md §9, design/ui-prototype.html): sidebar, tab strip, the main view
// with its bar, and the side peek.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { BridgeError, LockStatus, RecoveryEntry, WorkspaceInfo } from '../../shared/bridge';
import { flushAll, registerFlush } from '../editor/saving/flush-registry';
import { editorFor, flushEditors } from '../editor/saving/open-editors';
import { bridge, call, errorMessage, request } from '../services/bridge';
import styles from './App.module.css';
import { nav, setNavigator, type OpenHow } from '../services/navigation';
import { notify } from '../services/notices';
import { PagePicker } from '../dialogs/page-picker/PagePicker';
import { openSearch } from '../dialogs/search/search';
import { SearchDialog } from '../dialogs/search/SearchDialog';
import { PasteReport } from '../dialogs/paste-report/PasteReport';
import { CsvImport } from '../dialogs/import-report/CsvImport';
import { ImportReport } from '../dialogs/import-report/ImportReport';
import { LinkMentionsDialog } from '../dialogs/link-mentions/LinkMentions';
import { BackupPassword } from '../dialogs/import-report/BackupPassword';
import { openSettings } from '../dialogs/settings/settings';
import { SettingsDialog } from '../dialogs/settings/SettingsDialog';
import { lockNow } from '../services/lock';
import { LockScreen } from './lock/LockScreen';
import { PageView } from '../page/PageView';
import { setPendingReveal } from '../page/reveal';
import { Notices } from './notices/Notices';
import { SidePeek } from './peek/SidePeek';
import { Sidebar } from './sidebar/Sidebar';
import { useSidebar } from './sidebar/useSidebar';
import { TabStrip } from './tabs/TabStrip';
import { ViewBar } from './view/ViewBar';
import { SiteDialog } from './web/SiteDialog';
import { FOCUS_ADDRESS_EVENT, WebTabView } from './web/WebTabView';
import { listenToWebTabs, webTabs } from '../services/web-tabs';
import { IconButton } from '../ui/button/IconButton';
import { DragStrip } from '../ui/window/DragStrip';
import {
  activePageTab,
  activeTab,
  initialTabs,
  isWebTab,
  newWebTab,
  pagesInSession,
  savedSession,
  tabsReducer,
  type ShellSession,
  type TabsAction,
  type TabsState,
} from './tabs/tabs';
import { TrashDialog } from '../dialogs/trash/TrashDialog';
import { loadTheme } from '../services/theme';
import { setWorkspace } from '../services/workspace';

type Boot =
  | { state: 'loading' }
  | { state: 'locked'; status: LockStatus }
  | { state: 'ready'; info: WorkspaceInfo; tabs: TabsState; recoveries: RecoveryEntry[] }
  | { state: 'failed'; error: BridgeError }
  | { state: 'no-bridge' };

/** Debounce for saving the tab session to `ui-state.json` (§9.2). */
const SESSION_SAVE_MS = 500;

// The window's close waits for every editor to save (ARCHITECTURE.md §8.3).
bridge?.onFlushRequest(flushAll);

/** The workspace's first top-level page, creating one when the workspace has none left. */
async function firstPage(rootId: string): Promise<string> {
  const pages = await call('pages.children', { parentId: rootId });
  if (pages[0]) return pages[0].id;
  const { page } = await call('pages.create', { parentId: rootId });
  return page.id;
}

async function boot(): Promise<Boot> {
  if (!bridge) return { state: 'no-bridge' };
  void loadTheme();
  // An encrypted workspace starts on the password screen; nothing else is loaded (§4.3).
  const lock = await request('lock.status', {});
  if (lock.ok && lock.value.locked) return { state: 'locked', status: lock.value };
  const info = await request('workspace.info', {});
  if (!info.ok) return { state: 'failed', error: info.error };
  const { workspaceId, rootId, missingAssets } = info.value;
  setWorkspace({ workspaceId, rootId });
  // Files deleted or moved out of the workspace folder by hand (§6.9).
  if (missingAssets > 0) {
    notify(
      {
        message: `${missingAssets} stored file${missingAssets === 1 ? ' is' : 's are'} missing from the workspace folder; ${missingAssets === 1 ? 'it shows' : 'they show'} as missing.`,
        tone: 'error',
      },
      15_000,
    );
  }
  const [saved, recoveries] = await Promise.all([
    call('uiState.load', { workspaceId }).catch(() => null),
    call('recovery.list', {}).catch(() => [] as RecoveryEntry[]),
  ]);
  let tabs: TabsState;
  if (saved) {
    tabs = { session: saved, closed: [] };
    // Pages deleted for good since the last run leave the history (§9.2).
    const ids = [...pagesInSession(saved)];
    const resolved = await call('blocks.resolve', { ids }).catch(() => []);
    const missing = new Set(resolved.filter((t) => t.state === 'missing').map((t) => t.id));
    if (missing.size > 0) {
      tabs = tabsReducer(tabs, {
        type: 'dropMissing',
        missing,
        fallbackPageId: info.value.pages[0]?.id ?? '',
      });
    }
  } else {
    tabs = initialTabs(info.value.pages[0]?.id ?? (await firstPage(rootId)));
  }
  return { state: 'ready', info: info.value, tabs, recoveries };
}

export function App() {
  const [state, setState] = useState<Boot>(bridge ? { state: 'loading' } : { state: 'no-bridge' });
  // Bumped when the workspace is unlocked, to load it.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    let cancelled = false;
    boot()
      .catch((error: unknown): Boot => ({
        state: 'failed',
        error: { code: 'internal', message: errorMessage(error) },
      }))
      .then((result) => {
        if (!cancelled) setState(result);
      });
    return () => {
      cancelled = true;
    };
  }, [generation]);

  if (state.state === 'locked') {
    return (
      <>
        <DragStrip />
        <LockScreen
          status={state.status}
          onUnlocked={() => {
            setState({ state: 'loading' });
            setGeneration((n) => n + 1);
          }}
        />
        <span
          className={styles.srOnly}
          role="status"
          data-testid="worker-status"
          data-state="locked"
        >
          Locked
        </span>
      </>
    );
  }

  if (state.state !== 'ready') {
    return (
      <div className={styles.startup}>
        <DragStrip />
        <span
          role="status"
          data-testid="worker-status"
          data-state={state.state === 'loading' ? 'checking' : state.state}
          className={state.state === 'failed' ? styles.error : undefined}
        >
          {state.state === 'loading' && 'Opening workspace…'}
          {state.state === 'no-bridge' && 'Browser preview: no data worker'}
          {state.state === 'failed' && state.error.message}
        </span>
      </div>
    );
  }
  return (
    <Workbench
      workspaceId={state.info.workspaceId}
      rootId={state.info.rootId}
      initial={state.tabs}
      recoveries={state.recoveries}
    />
  );
}

function Workbench({
  workspaceId,
  rootId,
  initial,
  recoveries: initialRecoveries,
}: {
  workspaceId: string;
  rootId: string;
  initial: TabsState;
  recoveries: RecoveryEntry[];
}) {
  const [tabs, dispatch] = useReducer(tabsReducer, initial);
  const [recoveries, setRecoveries] = useState(initialRecoveries);
  const [trashOpen, setTrashOpen] = useState(false);
  const sidebar = useSidebar();
  const toggleSidebar = sidebar.toggle;
  const session = tabs.session;
  const tab = activeTab(session);
  /** The active tab when it shows pages; null for a web tab. */
  const pageTab = isWebTab(tab) ? null : tab;
  const view = pageTab?.current;
  const latest = useRef(tabs);
  useEffect(() => {
    latest.current = tabs;
  });

  /** Saves the live editors, then changes the view (only the active tab is live, §9.2). */
  const go = useCallback(async (action: TabsAction) => {
    await flushEditors();
    dispatch(action);
  }, []);

  // The tab session is saved debounced, and at once when the window closes (§9.2). Web tabs are
  // left out: they close for good with the app (PLAN.md P12.2).
  const saveSession = useCallback(
    async (value: ShellSession) => {
      const saved = savedSession(value);
      if (saved) await request('uiState.save', { workspaceId, session: saved });
    },
    [workspaceId],
  );
  useEffect(() => {
    const timer = window.setTimeout(() => void saveSession(session), SESSION_SAVE_MS);
    return () => window.clearTimeout(timer);
  }, [session, saveSession]);
  useEffect(
    () =>
      registerFlush(async () => {
        await saveSession(latest.current.session);
      }),
    [saveSession],
  );

  // Navigation for the whole renderer (sidebar, page blocks, mentions, backlinks, deep links).
  useEffect(() => {
    const openPage = (pageId: string, how: OpenHow) => {
      const active = activePageTab(latest.current.session);
      // A web tab shows only the web: a page opens beside it.
      if (!active && (how === 'replace' || how === 'peek')) how = 'newTabFront';
      const current = active?.current ?? { main: '' };
      switch (how) {
        case 'replace':
          // One page in at most one editor (§8.5): focus the editor that already shows it.
          if (current.main === pageId || current.peek === pageId) {
            editorFor(pageId)?.focus();
            return;
          }
          void go({ type: 'navigate', pageId });
          return;
        case 'peek':
          if (current.main === pageId || current.peek === pageId) {
            editorFor(pageId)?.focus();
            return;
          }
          void go({ type: 'openPeek', pageId });
          return;
        case 'newTab':
          dispatch({ type: 'newTab', pageId, front: false });
          return;
        case 'newTabFront':
          void go({ type: 'newTab', pageId, front: true });
          return;
      }
    };
    setNavigator({
      openPage,
      openWeb: (url, front) => {
        const tab = newWebTab(url);
        if (front || url === null) {
          void go({ type: 'newWebTab', tab, front: true });
        } else {
          dispatch({ type: 'newWebTab', tab, front: false });
          // Behind: it starts loading now, like a browser's background tab.
          webTabs.navigate(tab.id, url);
        }
      },
      openBlock: (blockId, how) =>
        void (async () => {
          const location = await call('blocks.locate', { id: blockId }).catch(() => null);
          if (!location || location.state === 'missing' || !location.pageId) {
            notify({ message: 'This block was deleted.', tone: 'error' });
            return;
          }
          if (location.state === 'trash') {
            notify({ message: 'This block is in the trash.', tone: 'error' });
            return;
          }
          const { pageId, path } = location;
          if (pageId === blockId) {
            openPage(pageId, how);
            return;
          }
          const shown = editorFor(pageId);
          if (shown && (how === 'replace' || how === 'peek')) {
            shown.reveal(blockId, path);
            return;
          }
          setPendingReveal(pageId, { blockId, path });
          openPage(pageId, how);
        })(),
    });
    return () => setNavigator(null);
  }, [go]);

  // Deep links from launch arguments or a second instance (§9.1), once navigation is ready.
  useEffect(() => {
    bridge?.onDeepLink((event) => {
      if (event.kind === 'foreign') {
        notify({ message: 'That link belongs to another workspace.', tone: 'error' });
        return;
      }
      nav.openBlock(event.blockId, 'replace');
    });
    void request('deepLinks.ready', {});
  }, []);

  const closeTab = useCallback(
    async (tabId: string) => {
      const fallbackPageId = await firstPage(rootId).catch(
        () => activePageTab(latest.current.session)?.current.main ?? '',
      );
      await go({ type: 'closeTab', tabId, fallbackPageId });
    },
    [go, rootId],
  );

  // A web tab that left the strip closes its page for good (PLAN.md P12.2); Ctrl+Shift+T opens
  // its address again in a new page.
  const webTabIds = useRef(new Set<string>());
  useEffect(() => {
    const now = new Set(session.tabs.filter(isWebTab).map((t) => t.id));
    for (const id of webTabIds.current) if (!now.has(id)) webTabs.close(id);
    webTabIds.current = now;
  }, [session.tabs]);
  useEffect(() => {
    listenToWebTabs({ open: (url, front) => nav.openWeb(url, front) });
    return () => listenToWebTabs(null);
  }, []);
  const onWebUrl = useCallback(
    (url: string | null) =>
      dispatch({ type: 'webUrl', tabId: latest.current.session.activeTabId, url }),
    [],
  );

  // Keyboard and mouse shortcuts for tabs and history (§9.2).
  useEffect(() => {
    /** Back and forward: the page tab's views, or the web tab's page. */
    const historyStep = (step: 'back' | 'forward') => {
      const active = activeTab(latest.current.session);
      if (isWebTab(active)) {
        if (active.url !== null) webTabs.command(active.id, step);
      } else void go({ type: step });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const ctrl = event.ctrlKey || event.metaKey;
      const current = latest.current.session;
      let handled = true;
      if (ctrl && !event.altKey && event.key.toLowerCase() === 't') {
        if (event.shiftKey) void go({ type: 'reopenClosed' });
        else openSearch({ newTab: true });
      } else if (ctrl && !event.altKey && !event.shiftKey && /^[pk]$/i.test(event.key)) {
        openSearch();
      } else if (ctrl && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'w') {
        void closeTab(current.activeTabId);
      } else if (ctrl && event.key === 'Tab') {
        void go({ type: 'cycle', step: event.shiftKey ? -1 : 1 });
      } else if (ctrl && !event.altKey && !event.shiftKey && /^[1-8]$/.test(event.key)) {
        void go({ type: 'activateIndex', index: Number(event.key) - 1 });
      } else if (ctrl && !event.altKey && !event.shiftKey && event.key === '9') {
        void go({ type: 'activateLast' });
      } else if (ctrl && !event.altKey && !event.shiftKey && event.key === '\\') {
        toggleSidebar();
      } else if (ctrl && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'l') {
        // In a web tab, the address bar (as in browsers); elsewhere the lock, which the main
        // process ignores when it is off.
        if (isWebTab(activeTab(current))) window.dispatchEvent(new Event(FOCUS_ADDRESS_EVENT));
        else lockNow();
      } else if (ctrl && !event.altKey && !event.shiftKey && event.key === ',') {
        openSettings();
      } else if (event.altKey && !ctrl && event.key === 'ArrowLeft') {
        historyStep('back');
      } else if (event.altKey && !ctrl && event.key === 'ArrowRight') {
        historyStep('forward');
      } else {
        handled = false;
      }
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onMouse = (event: MouseEvent) => {
      if (event.button === 3) historyStep('back');
      else if (event.button === 4) historyStep('forward');
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mouseup', onMouse);
    };
  }, [go, closeTab, toggleSidebar]);

  const onRecoveryHandled = useCallback(
    (pageId: string) => setRecoveries((list) => list.filter((r) => r.pageId !== pageId)),
    [],
  );
  const closePeek = useCallback(() => void go({ type: 'closePeek' }), [go]);
  const goBack = useCallback(() => void go({ type: 'back' }), [go]);
  const goForward = useCallback(() => void go({ type: 'forward' }), [go]);
  const closeActiveTab = useCallback(
    () => void closeTab(latest.current.session.activeTabId),
    [closeTab],
  );
  const peekGone = useCallback(() => dispatch({ type: 'closePeek' }), []);

  return (
    <div className={styles.shell} data-sidebar={sidebar.open ? 'open' : 'closed'}>
      <Sidebar
        rootId={rootId}
        activePageId={view?.main}
        onOpenTrash={() => setTrashOpen(true)}
        state={sidebar}
      />
      {!sidebar.open && (
        <div
          className={styles.hotzone}
          aria-hidden="true"
          onMouseEnter={sidebar.enter}
          onMouseLeave={sidebar.leave}
        />
      )}
      <div className={styles.work}>
        <div className={styles.tabRow} data-testid="title-bar">
          {!sidebar.open && (
            <IconButton
              icon="sidebar"
              label="Open sidebar"
              title="Open sidebar (Ctrl+\)"
              className={styles.openSidebar}
              data-testid="sidebar-open"
              onClick={sidebar.toggle}
              onMouseEnter={sidebar.enter}
              onMouseLeave={sidebar.leave}
            />
          )}
          <TabStrip
            tabs={session.tabs}
            activeTabId={session.activeTabId}
            onActivate={(tabId) => void go({ type: 'activate', tabId })}
            onClose={(tabId) => void closeTab(tabId)}
            onMove={(tabId, toIndex) => dispatch({ type: 'moveTab', tabId, toIndex })}
            onDuplicate={(tabId) => void go({ type: 'duplicateTab', tabId })}
            onNewTab={() => openSearch({ newTab: true })}
          />
        </div>
        <div className={styles.views}>
          {isWebTab(tab) && (
            <div className={styles.mainColumn}>
              <WebTabView key={tab.id} tab={tab} onUrl={onWebUrl} />
            </div>
          )}
          {pageTab && view && (
            <div className={styles.mainColumn}>
              <ViewBar
                pageId={view.main}
                canGoBack={pageTab.back.length > 0}
                canGoForward={pageTab.forward.length > 0}
                onBack={goBack}
                onForward={goForward}
              />
              <PageView
                key={`${pageTab.id}:${view.main}`}
                pageId={view.main}
                role="main"
                initialScroll={view.scroll?.main ?? 0}
                onScroll={(top) => dispatch({ type: 'scroll', which: 'main', top })}
                recoveries={recoveries}
                onRecoveryHandled={onRecoveryHandled}
                onBack={pageTab.back.length > 0 ? goBack : undefined}
                onCloseTab={closeActiveTab}
              />
            </div>
          )}
          {pageTab && view?.peek !== undefined && (
            <SidePeek
              pageId={view.peek}
              width={session.peekWidth}
              onResize={(width) => dispatch({ type: 'peekWidth', width })}
              onClose={closePeek}
              onExpand={() => void go({ type: 'expandPeek' })}
            >
              <PageView
                key={`${tab.id}:peek:${view.peek}`}
                pageId={view.peek}
                role="peek"
                initialScroll={view.scroll?.peek ?? 0}
                onScroll={(top) => dispatch({ type: 'scroll', which: 'peek', top })}
                recoveries={recoveries}
                onRecoveryHandled={onRecoveryHandled}
                onGone={peekGone}
              />
            </SidePeek>
          )}
        </div>
        <span
          className={styles.srOnly}
          role="status"
          data-testid="worker-status"
          data-state="ready"
        >
          Workspace open
        </span>
      </div>
      {trashOpen && <TrashDialog onClose={() => setTrashOpen(false)} />}
      <PagePicker />
      <SearchDialog />
      <SiteDialog />
      <PasteReport />
      <ImportReport />
      <LinkMentionsDialog />
      <CsvImport />
      <BackupPassword />
      <SettingsDialog />
      <Notices />
    </div>
  );
}
