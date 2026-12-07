// App shell: sidebar, tab strip, main view and side peek, status bar (ARCHITECTURE.md §9).
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { BridgeError, RecoveryEntry, TabSession, WorkspaceInfo } from '../../shared/bridge';
import { flushAll, registerFlush } from '../editor/flush-registry';
import { editorFor, flushEditors } from '../editor/open-editors';
import { useSaveStatus } from '../editor/save-status';
import type { SaveStatus } from '../editor/save-queue';
import { bridge, call, errorMessage, request } from './bridge';
import styles from './App.module.css';
import { nav, setNavigator, type OpenHow } from './navigation';
import { dismiss, notify, useNotices } from './notices';
import { PagePicker } from './PagePicker';
import { PasteReport } from './PasteReport';
import { PageView } from './PageView';
import { pickPage } from './picker';
import { setPendingReveal } from './reveal';
import { Sidebar } from './Sidebar';
import { TabStrip } from './TabStrip';
import {
  activeTab,
  initialTabs,
  pagesInSession,
  tabsReducer,
  type TabsAction,
  type TabsState,
} from './tabs';
import { TrashDialog } from './TrashDialog';
import { setWorkspace } from './workspace';

type Boot =
  | { state: 'loading' }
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
  }, []);

  if (state.state !== 'ready') {
    return (
      <div className={styles.shell}>
        <div className={styles.work}>
          <div className={styles.views} />
          <StatusBar workerState={state.state === 'loading' ? 'checking' : state.state}>
            {state.state === 'loading' && <span>Opening workspace…</span>}
            {state.state === 'no-bridge' && <span>Browser preview: no data worker</span>}
            {state.state === 'failed' && (
              <span className={styles.error}>{state.error.message}</span>
            )}
          </StatusBar>
        </div>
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
  const session = tabs.session;
  const tab = activeTab(session);
  const view = tab.current;
  const latest = useRef(tabs);
  useEffect(() => {
    latest.current = tabs;
  });

  /** Saves the live editors, then changes the view (only the active tab is live, §9.2). */
  const go = useCallback(async (action: TabsAction) => {
    await flushEditors();
    dispatch(action);
  }, []);

  // The tab session is saved debounced, and at once when the window closes (§9.2).
  const saveSession = useCallback(
    (value: TabSession) => request('uiState.save', { workspaceId, session: value }),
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
      const current = activeTab(latest.current.session).current;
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
        () => activeTab(latest.current.session).current.main,
      );
      await go({ type: 'closeTab', tabId, fallbackPageId });
    },
    [go, rootId],
  );

  const newTabFromPicker = useCallback(async () => {
    const choice = await pickPage({ title: 'Open in new tab' });
    if (choice && choice !== 'top') await go({ type: 'newTab', pageId: choice.id, front: true });
  }, [go]);

  // Keyboard and mouse shortcuts for tabs and history (§9.2).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const ctrl = event.ctrlKey || event.metaKey;
      const current = latest.current.session;
      let handled = true;
      if (ctrl && !event.altKey && event.key.toLowerCase() === 't') {
        if (event.shiftKey) void go({ type: 'reopenClosed' });
        else void newTabFromPicker();
      } else if (ctrl && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'w') {
        void closeTab(current.activeTabId);
      } else if (ctrl && event.key === 'Tab') {
        void go({ type: 'cycle', step: event.shiftKey ? -1 : 1 });
      } else if (ctrl && !event.altKey && !event.shiftKey && /^[1-8]$/.test(event.key)) {
        void go({ type: 'activateIndex', index: Number(event.key) - 1 });
      } else if (ctrl && !event.altKey && !event.shiftKey && event.key === '9') {
        void go({ type: 'activateLast' });
      } else if (event.altKey && !ctrl && event.key === 'ArrowLeft') {
        void go({ type: 'back' });
      } else if (event.altKey && !ctrl && event.key === 'ArrowRight') {
        void go({ type: 'forward' });
      } else {
        handled = false;
      }
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onMouse = (event: MouseEvent) => {
      if (event.button === 3) void go({ type: 'back' });
      else if (event.button === 4) void go({ type: 'forward' });
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mouseup', onMouse);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mouseup', onMouse);
    };
  }, [go, closeTab, newTabFromPicker]);

  const onRecoveryHandled = useCallback(
    (pageId: string) => setRecoveries((list) => list.filter((r) => r.pageId !== pageId)),
    [],
  );
  const closePeek = useCallback(() => void go({ type: 'closePeek' }), [go]);
  const peekGone = useCallback(() => dispatch({ type: 'closePeek' }), []);

  return (
    <div className={styles.shell} style={{ gridTemplateColumns: '248px 1fr' }}>
      <Sidebar rootId={rootId} activePageId={view.main} onOpenTrash={() => setTrashOpen(true)} />
      <div className={styles.work}>
        <div className={styles.toolbar}>
          <button
            type="button"
            className={styles.navButton}
            aria-label="Back"
            title="Back (Alt+Left)"
            data-testid="history-back"
            disabled={tab.back.length === 0}
            onClick={() => void go({ type: 'back' })}
          >
            ←
          </button>
          <button
            type="button"
            className={styles.navButton}
            aria-label="Forward"
            title="Forward (Alt+Right)"
            data-testid="history-forward"
            disabled={tab.forward.length === 0}
            onClick={() => void go({ type: 'forward' })}
          >
            →
          </button>
          <TabStrip
            tabs={session.tabs}
            activeTabId={session.activeTabId}
            onActivate={(tabId) => void go({ type: 'activate', tabId })}
            onClose={(tabId) => void closeTab(tabId)}
            onMove={(tabId, toIndex) => dispatch({ type: 'moveTab', tabId, toIndex })}
            onDuplicate={(tabId) => void go({ type: 'duplicateTab', tabId })}
            onNewTab={() => void newTabFromPicker()}
          />
        </div>
        <div className={styles.views}>
          <PageView
            key={`${tab.id}:${view.main}`}
            pageId={view.main}
            role="main"
            initialScroll={view.scroll?.main ?? 0}
            onScroll={(top) => dispatch({ type: 'scroll', which: 'main', top })}
            recoveries={recoveries}
            onRecoveryHandled={onRecoveryHandled}
          />
          {view.peek !== undefined && (
            <SidePeek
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
        <StatusBar workerState="ready">
          <span className={styles.ok}>Workspace open</span>
        </StatusBar>
      </div>
      {trashOpen && <TrashDialog onClose={() => setTrashOpen(false)} />}
      <PagePicker />
      <PasteReport />
      <Notices />
    </div>
  );
}

function SidePeek({
  width,
  onResize,
  onClose,
  onExpand,
  children,
}: {
  width: number;
  onResize(width: number): void;
  onClose(): void;
  onExpand(): void;
  children: React.ReactNode;
}) {
  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const move = (e: MouseEvent) => onResize(width + (startX - e.clientX));
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  return (
    <aside className={styles.peek} style={{ width }} data-testid="side-peek">
      <div className={styles.resizer} onMouseDown={startResize} aria-hidden="true" />
      <div className={styles.peekBar}>
        <button
          type="button"
          data-testid="peek-expand"
          onClick={onExpand}
          title="Open as full page"
        >
          ⤢ Open
        </button>
        <span className={styles.spacer} />
        <button
          type="button"
          data-testid="peek-close"
          aria-label="Close side peek"
          onClick={onClose}
        >
          ×
        </button>
      </div>
      {children}
    </aside>
  );
}

function StatusBar({ workerState, children }: { workerState: string; children: React.ReactNode }) {
  const { status, retry } = useSaveStatus();
  return (
    <footer className={styles.status}>
      <span data-testid="worker-status" data-state={workerState}>
        {children}
      </span>
      <span className={styles.spacer} />
      <SaveText status={status} retry={retry} />
    </footer>
  );
}

function SaveText({ status, retry }: { status: SaveStatus; retry: (() => void) | null }) {
  const label = (() => {
    switch (status.state) {
      case 'idle':
        return null;
      case 'saving':
        return <span>Saving…</span>;
      case 'saved':
        return <span>Saved</span>;
      case 'error':
        return (
          <span className={styles.error} title={status.error.message}>
            Not saved ·{' '}
            <button
              type="button"
              className={styles.link}
              onClick={() => retry?.()}
              disabled={!retry}
            >
              Retry
            </button>
          </span>
        );
    }
  })();
  return (
    <span data-testid="save-status" data-state={status.state}>
      {label}
    </span>
  );
}

function Notices() {
  const notices = useNotices();
  if (notices.length === 0) return null;
  return (
    <div className={styles.notices} aria-live="polite">
      {notices.map((notice) => (
        <div
          key={notice.id}
          className={`${styles.notice} ${notice.tone === 'error' ? styles.noticeError : ''}`}
          data-testid="notice"
        >
          <span>{notice.message}</span>
          {notice.action && (
            <button
              type="button"
              data-testid="notice-action"
              onClick={() => {
                dismiss(notice.id);
                notice.action!.run();
              }}
            >
              {notice.action.label}
            </button>
          )}
          <button
            type="button"
            className={styles.noticeClose}
            aria-label="Dismiss"
            onClick={() => dismiss(notice.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
