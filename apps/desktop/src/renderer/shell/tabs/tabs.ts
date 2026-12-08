// Tabs and views (ARCHITECTURE.md §9.2) as a pure reducer: a tab is one view with back/forward
// history; opening or closing the side peek replaces the view instead of adding a step.
import { newId } from '@mynote/model';
import type { Tab, TabSession, View } from '../../../shared/bridge';

export const MAX_HISTORY = 50;
export const MAX_CLOSED = 10;
export const DEFAULT_PEEK_WIDTH = 520;
export const MIN_PEEK_WIDTH = 280;
export const MAX_PEEK_WIDTH = 1600;

export interface TabsState {
  session: TabSession;
  /** Recently closed tabs, newest last (Ctrl+Shift+T). Not persisted. */
  closed: Tab[];
}

export type TabsAction =
  | { type: 'navigate'; pageId: string }
  | { type: 'openPeek'; pageId: string }
  | { type: 'closePeek' }
  /** The peek page becomes the main page (Open as full page). */
  | { type: 'expandPeek' }
  | { type: 'back' }
  | { type: 'forward' }
  | { type: 'newTab'; pageId: string; front: boolean }
  | { type: 'closeTab'; tabId: string; fallbackPageId: string }
  | { type: 'reopenClosed' }
  | { type: 'activate'; tabId: string }
  | { type: 'activateIndex'; index: number }
  | { type: 'activateLast' }
  | { type: 'cycle'; step: 1 | -1 }
  | { type: 'moveTab'; tabId: string; toIndex: number }
  | { type: 'duplicateTab'; tabId: string }
  | { type: 'scroll'; which: 'main' | 'peek'; top: number }
  | { type: 'peekWidth'; width: number }
  /** Drops pages that no longer exist from every history; a missing peek closes. */
  | { type: 'dropMissing'; missing: ReadonlySet<string>; fallbackPageId: string };

export function newTab(pageId: string): Tab {
  return { id: newId(), back: [], current: { main: pageId }, forward: [] };
}

export function initialTabs(pageId: string): TabsState {
  const tab = newTab(pageId);
  return {
    session: { tabs: [tab], activeTabId: tab.id, peekWidth: DEFAULT_PEEK_WIDTH },
    closed: [],
  };
}

export function activeTab(session: TabSession): Tab {
  return session.tabs.find((t) => t.id === session.activeTabId) ?? session.tabs[0]!;
}

const capped = (views: View[]) => views.slice(-MAX_HISTORY);

function withActive(state: TabsState, update: (tab: Tab) => Tab): TabsState {
  const active = activeTab(state.session);
  const next = update(active);
  if (next === active) return state;
  return {
    ...state,
    session: {
      ...state.session,
      tabs: state.session.tabs.map((t) => (t.id === active.id ? next : t)),
    },
  };
}

function withoutPeek(view: View): View {
  const out: View = { main: view.main };
  if (view.scroll) out.scroll = { main: view.scroll.main };
  return out;
}

function activate(state: TabsState, index: number): TabsState {
  const tab = state.session.tabs[index];
  if (!tab || tab.id === state.session.activeTabId) return state;
  return { ...state, session: { ...state.session, activeTabId: tab.id } };
}

export function tabsReducer(state: TabsState, action: TabsAction): TabsState {
  const { session } = state;
  const index = session.tabs.findIndex((t) => t.id === session.activeTabId);
  switch (action.type) {
    case 'navigate':
      return withActive(state, (tab) =>
        tab.current.main === action.pageId && !tab.current.peek
          ? tab
          : {
              ...tab,
              back: capped([...tab.back, tab.current]),
              current: { main: action.pageId },
              forward: [],
            },
      );
    case 'openPeek':
      return withActive(state, (tab) =>
        tab.current.peek === action.pageId
          ? tab
          : { ...tab, current: { ...withoutPeek(tab.current), peek: action.pageId } },
      );
    case 'closePeek':
      return withActive(state, (tab) =>
        tab.current.peek === undefined ? tab : { ...tab, current: withoutPeek(tab.current) },
      );
    case 'expandPeek':
      return withActive(state, (tab) => {
        const peek = tab.current.peek;
        if (peek === undefined) return tab;
        return {
          ...tab,
          back: capped([...tab.back, withoutPeek(tab.current)]),
          current: { main: peek },
          forward: [],
        };
      });
    case 'back':
      return withActive(state, (tab) => {
        const previous = tab.back.at(-1);
        if (!previous) return tab;
        return {
          ...tab,
          back: tab.back.slice(0, -1),
          current: previous,
          forward: [tab.current, ...tab.forward].slice(0, MAX_HISTORY),
        };
      });
    case 'forward':
      return withActive(state, (tab) => {
        const next = tab.forward[0];
        if (!next) return tab;
        return {
          ...tab,
          back: capped([...tab.back, tab.current]),
          current: next,
          forward: tab.forward.slice(1),
        };
      });
    case 'newTab': {
      const tab = newTab(action.pageId);
      const tabs = [...session.tabs];
      tabs.splice(index + 1, 0, tab);
      return {
        ...state,
        session: { ...session, tabs, activeTabId: action.front ? tab.id : session.activeTabId },
      };
    }
    case 'closeTab': {
      const closing = session.tabs.findIndex((t) => t.id === action.tabId);
      if (closing < 0) return state;
      const closed = [...state.closed, session.tabs[closing]!].slice(-MAX_CLOSED);
      const tabs = session.tabs.filter((t) => t.id !== action.tabId);
      if (tabs.length === 0) {
        // Closing the last tab opens the workspace's first page.
        const tab = newTab(action.fallbackPageId);
        return { closed, session: { ...session, tabs: [tab], activeTabId: tab.id } };
      }
      const activeTabId =
        session.activeTabId === action.tabId
          ? tabs[Math.min(closing, tabs.length - 1)]!.id
          : session.activeTabId;
      return { closed, session: { ...session, tabs, activeTabId } };
    }
    case 'reopenClosed': {
      const tab = state.closed.at(-1);
      if (!tab) return state;
      const tabs = [...session.tabs];
      tabs.splice(index + 1, 0, tab);
      return {
        closed: state.closed.slice(0, -1),
        session: { ...session, tabs, activeTabId: tab.id },
      };
    }
    case 'activate':
      return activate(
        state,
        session.tabs.findIndex((t) => t.id === action.tabId),
      );
    case 'activateIndex':
      return activate(state, action.index);
    case 'activateLast':
      return activate(state, session.tabs.length - 1);
    case 'cycle': {
      const count = session.tabs.length;
      return activate(state, (index + action.step + count) % count);
    }
    case 'moveTab': {
      const from = session.tabs.findIndex((t) => t.id === action.tabId);
      if (from < 0) return state;
      const to = Math.max(0, Math.min(action.toIndex, session.tabs.length - 1));
      if (from === to) return state;
      const tabs = [...session.tabs];
      const [tab] = tabs.splice(from, 1);
      tabs.splice(to, 0, tab!);
      return { ...state, session: { ...session, tabs } };
    }
    case 'duplicateTab': {
      const at = session.tabs.findIndex((t) => t.id === action.tabId);
      if (at < 0) return state;
      const source = session.tabs[at]!;
      const copy: Tab = { ...structuredClone(source), id: newId() };
      const tabs = [...session.tabs];
      tabs.splice(at + 1, 0, copy);
      return { ...state, session: { ...session, tabs, activeTabId: copy.id } };
    }
    case 'scroll':
      return withActive(state, (tab) => {
        const top = Math.max(0, Math.round(action.top));
        const scroll = tab.current.scroll ?? { main: 0 };
        if (action.which === 'peek' && tab.current.peek === undefined) return tab;
        if ((action.which === 'main' ? scroll.main : scroll.peek) === top) return tab;
        return {
          ...tab,
          current: { ...tab.current, scroll: { ...scroll, [action.which]: top } },
        };
      });
    case 'peekWidth': {
      const peekWidth = Math.max(
        MIN_PEEK_WIDTH,
        Math.min(MAX_PEEK_WIDTH, Math.round(action.width)),
      );
      return peekWidth === session.peekWidth
        ? state
        : { ...state, session: { ...session, peekWidth } };
    }
    case 'dropMissing': {
      const keep = (view: View) => !action.missing.has(view.main);
      const clean = (view: View): View =>
        view.peek !== undefined && action.missing.has(view.peek) ? withoutPeek(view) : view;
      const tabs = session.tabs.map((tab) => ({
        ...tab,
        back: tab.back.filter(keep).map(clean),
        forward: tab.forward.filter(keep).map(clean),
        // The current page stays even when gone: its tab shows the notice instead (§9.2).
        current: clean(tab.current),
      }));
      return { ...state, session: { ...session, tabs } };
    }
  }
}

/** Every page a session mentions (to check which still exist). */
export function pagesInSession(session: TabSession): Set<string> {
  const out = new Set<string>();
  const add = (view: View) => {
    out.add(view.main);
    if (view.peek) out.add(view.peek);
  };
  for (const tab of session.tabs) {
    tab.back.forEach(add);
    add(tab.current);
    tab.forward.forEach(add);
  }
  return out;
}
