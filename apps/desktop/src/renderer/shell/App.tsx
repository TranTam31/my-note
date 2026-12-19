// App shell (ARCHITECTURE.md §9, design/ui-prototype.html): sidebar, tab strip, the main view
// with its bar, and the side peek.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type {
  BridgeError,
  LockStatus,
  RecoveryEntry,
  ScrollAnchor,
  Tab,
  View,
  WorkspaceInfo,
} from '../../shared/bridge';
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
import { JournalConvertDialog } from '../dialogs/journal-convert/JournalConvert';
import { StudySetupDialog } from '../dialogs/study/StudySetup';
import { LinkMentionsDialog } from '../dialogs/link-mentions/LinkMentions';
import { BackupPassword } from '../dialogs/import-report/BackupPassword';
import { openSettings } from '../dialogs/settings/settings';
import { SettingsDialog } from '../dialogs/settings/SettingsDialog';
import { collectSelection } from '../services/collect';
import { translateSelection } from '../services/translation';
import { TranslationCard } from './translate/TranslationCard';
import { CollectCard } from './collect/CollectCard';
import { lockNow } from '../services/lock';
import { LockScreen } from './lock/LockScreen';
import { setPendingReveal } from '../page/reveal';
import { requestToday } from '../page/journal/today';
import { Notices } from './notices/Notices';
import { Sidebar } from './sidebar/Sidebar';
import { useSidebar } from './sidebar/useSidebar';
import { TabStrip } from './tabs/TabStrip';
import { TabViews, type TabViewActions } from './view/TabViews';
import { KeptTab } from './tabs/KeptTab';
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
  keptTabIds,
  newWebTab,
  pagesInSession,
  savedSession,
  tabsReducer,
  touchRecent,
  type ShellSession,
  type TabsAction,
  type TabsState,
} from './tabs/tabs';
import { TrashDialog } from '../dialogs/trash/TrashDialog';
import { loadTheme } from '../services/theme';
import { loadPageZoom, webTabZoomed, zoomPages, zoomWebTab } from '../services/zoom';
import { wheelZoom, type ZoomChange } from '../../shared/zoom';
import type { ShortcutCommand } from '../../shared/shortcuts';
import {
  commandForPress,
  isRecordingShortcut,
  loadShortcuts,
  pressOf,
  useShortcutLabel,
  withShortcut,
} from '../services/shortcuts';
import { ctrlHeld, watchCtrlKey } from '../ui/zoom/ctrl-key';
import { loadEditedPagesSwitch } from '../services/edited-pages';
import {
  closeFind,
  getFind,
  loadFindOptions,
  openFind,
  selectedText,
  stepFind,
} from '../services/find';
import { isPinch } from '../ui/zoom/pinch';
import { getWorkspace, setWorkspace } from '../services/workspace';

type Boot =
  | { state: 'loading' }
  | { state: 'locked'; status: LockStatus }
  | { state: 'ready'; info: WorkspaceInfo; tabs: TabsState; recoveries: RecoveryEntry[] }
  | { state: 'failed'; error: BridgeError }
  | { state: 'no-bridge' };

/** Debounce for saving the tab session to `ui-state.json` (§9.2). */
const SESSION_SAVE_MS = 500;

/**
 * Pages with more blocks than this are not kept mounted in a hidden tab (PLAN.md P13.2): a kept
 * 2,000-block page holds about 67 MB in the renderer (`pnpm bench:e2e`), so three hidden tabs
 * stay near 200 MB at most. Larger pages load again when shown.
 */
const KEEP_MAX_BLOCKS = 2_000;

/** The zoom shortcuts (PLAN.md P13.3). */
const PAGE_ZOOM: Partial<Record<ShortcutCommand, ZoomChange>> = {
  zoomIn: 'in',
  zoomOut: 'out',
  zoomReset: 'reset',
};

/** The tab-by-position shortcuts, from 0. */
const TAB_POSITIONS: Partial<Record<ShortcutCommand, number>> = {
  tab1: 0,
  tab2: 1,
  tab3: 2,
  tab4: 3,
  tab5: 4,
  tab6: 5,
  tab7: 6,
  tab8: 7,
};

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
  void loadPageZoom();
  void loadFindOptions();
  void loadEditedPagesSwitch();
  void loadShortcuts();
  // An encrypted workspace starts on the password screen; nothing else is loaded (§4.3).
  const lock = await request('lock.status', {});
  if (lock.ok && lock.value.locked) return { state: 'locked', status: lock.value };
  const info = await request('workspace.info', {});
  if (!info.ok) return { state: 'failed', error: info.error };
  const { workspaceId, rootId, journalId, studyId, missingAssets } = info.value;
  setWorkspace({ workspaceId, rootId, journalId, ...(studyId ? { studyId } : {}) });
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
  const sidebarKey = useShortcutLabel('toggleSidebar');
  const toggleSidebar = sidebar.toggle;
  const session = tabs.session;
  const tab = activeTab(session);
  /** The active tab when it shows pages; null for a web tab. */
  const pageTab = isWebTab(tab) ? null : tab;
  const view = pageTab?.current;
  const latest = useRef(tabs);
  // The find bar belongs to the tab it was opened in (PLAN.md P13.5): another tab closes it.
  useEffect(() => {
    if (getFind().tabId !== null && getFind().tabId !== session.activeTabId) closeFind();
  }, [session.activeTabId]);
  // Page tabs kept mounted while hidden (PLAN.md P13.2): the order they were shown in, and the
  // pages too large to keep.
  const [recent, setRecent] = useState<string[]>([]);
  if (pageTab && recent[0] !== pageTab.id) setRecent(touchRecent(recent, pageTab.id));
  const recentRef = useRef(recent);
  useEffect(() => {
    recentRef.current = recent;
  });
  const [largePages, setLargePages] = useState<ReadonlySet<string>>(new Set());
  const kept = useMemo(
    () => keptTabIds(session, recent, (pageId) => largePages.has(pageId)),
    [session, recent, largePages],
  );
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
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
          // One page in at most one editor (§8.5): focus the editor that already shows it. The
          // study's vocabulary view names the study block but shows no editor of it.
          if ((current.main === pageId && !current.study) || current.peek === pageId) {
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
      openJournal: (target, how) => {
        const journalId = getWorkspace()?.journalId;
        if (!journalId) return;
        const view: View = { main: journalId };
        if (target.mode) view.journal = target.mode;
        if (target.weekId) {
          view.scroll = { main: 0, mainAnchor: { blockId: target.weekId, offset: 0 } };
        }
        if (target.weekStart) view.journalWeek = target.weekStart;
        const active = activePageTab(latest.current.session);
        // The weeks asked for where they are shown already: nothing to do.
        const here = active?.current;
        if (
          (how === 'replace' || how === 'peek') &&
          here?.main === journalId &&
          !here.journal &&
          !target.mode &&
          !target.weekId &&
          !target.weekStart
        ) {
          return;
        }
        if (how === 'newTab' && active)
          dispatch({ type: 'newTab', pageId: journalId, front: false, view });
        else if (how === 'newTabFront' || how === 'newTab' || !active) {
          void go({ type: 'newTab', pageId: journalId, front: true, view });
        } else void go({ type: 'openView', view, replace: target.replace === true });
      },
      openVocabulary: (mode, how, replace) => {
        const studyId = getWorkspace()?.studyId;
        if (!studyId) return;
        const view: View = { main: studyId, study: mode };
        const active = activePageTab(latest.current.session);
        // A search or a filter changed in place keeps the term open beside the list.
        const here = active?.current;
        if (replace && here?.main === studyId && here.study && here.peek !== undefined) {
          view.peek = here.peek;
        }
        if (how === 'newTab' && active) {
          dispatch({ type: 'newTab', pageId: studyId, front: false, view });
        } else if (how === 'newTabFront' || how === 'newTab' || !active) {
          void go({ type: 'newTab', pageId: studyId, front: true, view });
        } else void go({ type: 'openView', view, replace: replace === true });
      },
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
    listenToWebTabs({
      open: (url, front) => nav.openWeb(url, front),
      zoomed: webTabZoomed,
      translationOff: () => openSettings('translation'),
    });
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
    // Today (Ctrl+J, §14.3): the Journal tab used last, or a new one, at today.
    const openToday = () => {
      const journalId = getWorkspace()?.journalId;
      if (!journalId) return;
      const session = latest.current.session;
      const journalTabs = session.tabs.filter(
        (t): t is Tab => !isWebTab(t) && t.current.main === journalId,
      );
      const order = [session.activeTabId, ...recentRef.current];
      const tab =
        order.map((id) => journalTabs.find((t) => t.id === id)).find((t) => t !== undefined) ??
        journalTabs[0];
      // A tab showing a month, a year or a topic goes back to the weeks first.
      const toWeeks = async () => {
        if (tab?.current.journal) await go({ type: 'openView', view: { main: journalId } });
        requestToday();
      };
      if (tab?.id === session.activeTabId) void toWeeks();
      else if (tab) void go({ type: 'activate', tabId: tab.id }).then(toWeeks);
      else void go({ type: 'newTab', pageId: journalId, front: true }).then(requestToday);
    };
    // The app-wide shortcuts (§9.5): the keys in effect name a command, run here.
    const runCommand = (command: ShortcutCommand, event: KeyboardEvent): boolean => {
      const current = latest.current.session;
      const active = activeTab(current);
      const zoom = PAGE_ZOOM[command];
      if (zoom) {
        // The page area only (PLAN.md P13.3): note pages, or the web tab's page.
        if (!isWebTab(active)) zoomPages(zoom);
        else if (active.url !== null) zoomWebTab(active.id, zoom);
        return true;
      }
      const position = TAB_POSITIONS[command];
      if (position !== undefined) {
        void go({ type: 'activateIndex', index: position });
        return true;
      }
      switch (command) {
        case 'find':
          // Find in page (PLAN.md P13.5): the selected text, if any, is what to find.
          if (!isWebTab(active)) openFind(active.id, selectedText());
          else if (active.url !== null) openFind(active.id);
          return true;
        case 'findNext':
        case 'findPrevious':
          // The bar opens first when it is closed.
          if (getFind().tabId === active.id) stepFind(command === 'findPrevious' ? -1 : 1);
          else if (!isWebTab(active) || active.url !== null) openFind(active.id);
          return true;
        case 'newTab':
          openSearch({ newTab: true });
          return true;
        case 'reopenTab':
          void go({ type: 'reopenClosed' });
          return true;
        case 'search':
          openSearch();
          return true;
        case 'closeTab':
          void closeTab(current.activeTabId);
          return true;
        case 'nextTab':
        case 'previousTab':
          void go({ type: 'cycle', step: command === 'previousTab' ? -1 : 1 });
          return true;
        case 'lastTab':
          void go({ type: 'activateLast' });
          return true;
        case 'toggleSidebar':
          toggleSidebar();
          return true;
        case 'focusAddress':
          window.dispatchEvent(new Event(FOCUS_ADDRESS_EVENT));
          return true;
        case 'lockNow':
          // The main process ignores it while the lock is off.
          lockNow();
          return true;
        case 'settings':
          openSettings();
          return true;
        case 'today':
          openToday();
          return true;
        case 'translate':
          // A box that translates for itself (the vocabulary's meaning cell) takes the key.
          if (event.target instanceof Element && event.target.closest('[data-translates-itself]')) {
            return false;
          }
          // Translate the selection (§14.6); while translation is off, its setting opens. In a web
          // tab's page the main process takes the key itself.
          void translateSelection().then((shown) => {
            if (shown === 'off') openSettings('translation');
          });
          return true;
        case 'collect':
          // Collect the selected phrase (§14.6) on a page in the English study area; elsewhere
          // nothing happens.
          void collectSelection();
          return true;
        case 'back':
        case 'forward':
          historyStep(command);
          return true;
        default:
          return false;
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || isRecordingShortcut()) return;
      const command = commandForPress(pressOf(event), isWebTab(activeTab(latest.current.session)));
      if (command === null || !runCommand(command, event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onMouse = (event: MouseEvent) => {
      if (event.button === 3) historyStep('back');
      else if (event.button === 4) historyStep('forward');
      else return;
      event.preventDefault();
    };
    // Ctrl+scroll over a note page zooms note pages; elsewhere (the sidebar, the bars) it does
    // nothing, as Chromium's own zoom is never used. A web tab's page reports its own. A touchpad
    // pinch arrives as Ctrl+scroll too: the page it is over magnifies itself (page/use-pinch.ts).
    watchCtrlKey();
    let pendingWheel = 0;
    let wheelAt = 0;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      if (isPinch(event, ctrlHeld())) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest('[data-zoom-area]')) return;
      if (event.timeStamp - wheelAt > 400) pendingWheel = 0;
      wheelAt = event.timeStamp;
      const result = wheelZoom(pendingWheel, event.deltaY);
      pendingWheel = result.pending;
      if (result.change) zoomPages(result.change);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mouseup', onMouse);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mouseup', onMouse);
      window.removeEventListener('wheel', onWheel, { capture: true });
    };
  }, [go, closeTab, toggleSidebar]);

  const viewActions = useMemo<TabViewActions>(
    () => ({
      back: () => void go({ type: 'back' }),
      forward: () => void go({ type: 'forward' }),
      closeTab: (tabId) => void closeTab(tabId),
      closePeek: (tabId) => {
        // The active tab's peek closes after its editor saved; a hidden tab's has nothing pending.
        if (tabId === latest.current.session.activeTabId) void go({ type: 'closePeek', tabId });
        else dispatch({ type: 'closePeek', tabId });
      },
      expandPeek: () => void go({ type: 'expandPeek' }),
      peekWidth: (width) => dispatch({ type: 'peekWidth', width }),
      scroll: (tabId, which, top, anchor?: ScrollAnchor, journalWeek?: string) =>
        dispatch({ type: 'scroll', tabId, which, top, anchor, journalWeek }),
      loaded: (pageId, blocks) =>
        setLargePages((pages) => {
          const large = blocks > KEEP_MAX_BLOCKS;
          if (pages.has(pageId) === large) return pages;
          const next = new Set(pages);
          if (large) next.add(pageId);
          else next.delete(pageId);
          return next;
        }),
      recoveryHandled: (pageId) => setRecoveries((list) => list.filter((r) => r.pageId !== pageId)),
    }),
    [go, closeTab],
  );

  return (
    <div className={styles.shell} data-sidebar={sidebar.open ? 'open' : 'closed'}>
      <Sidebar
        rootId={rootId}
        activePageId={view?.study ? undefined : view?.main}
        vocabularyActive={view?.study?.kind === 'vocabulary'}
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
              title={withShortcut('Open sidebar', sidebarKey)}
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
            onCloseOthers={(tabId, which) => void go({ type: 'closeOthers', tabId, which })}
            canReopen={tabs.closed.length > 0}
            onReopen={() => void go({ type: 'reopenClosed' })}
            onNewTab={() => openSearch({ newTab: true })}
          />
        </div>
        <div className={styles.views}>
          {isWebTab(tab) && (
            <div className={styles.mainColumn}>
              <WebTabView key={tab.id} tab={tab} onUrl={onWebUrl} />
            </div>
          )}
          {/* Page tabs, the active one and those kept while hidden (PLAN.md P13.2). */}
          <div ref={setSlot} className={styles.slot} data-testid="page-views" />
          {kept.map((tabId) => {
            const keptTab = session.tabs.find((t) => t.id === tabId);
            if (!keptTab || isWebTab(keptTab)) return null;
            return (
              <KeptTab key={tabId} tabId={tabId} shown={tabId === session.activeTabId} slot={slot}>
                <TabViews
                  tab={keptTab}
                  peekWidth={session.peekWidth}
                  recoveries={recoveries}
                  actions={viewActions}
                />
              </KeptTab>
            );
          })}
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
      <JournalConvertDialog />
      <StudySetupDialog />
      <CsvImport />
      <BackupPassword />
      <SettingsDialog />
      <TranslationCard />
      <CollectCard />
      <Notices />
    </div>
  );
}
