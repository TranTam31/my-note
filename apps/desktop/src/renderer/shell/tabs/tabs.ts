// Tabs and views (ARCHITECTURE.md §9.2) as a pure reducer: a tab is one view with back/forward
// history; opening or closing the side peek replaces the view instead of adding a step. Web tabs
// (PLAN.md P12.2) sit in the same strip; their history lives in the main process, and they are
// never saved: `savedSession` leaves them out.
import { newId } from '@mynote/model';
import type { ScrollAnchor, Tab, TabSession, View } from '../../../shared/bridge';

/** A web tab: its address, or null while it shows the start page. */
export interface WebTab {
  id: string;
  kind: 'web';
  url: string | null;
}

/** A tab in the strip: a page tab (saved) or a web tab (closed for good with the app). */
export type ShellTab = Tab | WebTab;

export interface ShellSession {
  tabs: ShellTab[];
  activeTabId: string;
  peekWidth: number;
}

export function isWebTab(tab: ShellTab): tab is WebTab {
  return 'kind' in tab && tab.kind === 'web';
}

export const MAX_HISTORY = 50;
export const MAX_CLOSED = 10;
export const DEFAULT_PEEK_WIDTH = 520;
export const MIN_PEEK_WIDTH = 280;
export const MAX_PEEK_WIDTH = 1600;

export interface TabsState {
  session: ShellSession;
  /** Recently closed tabs, newest last (Ctrl+Shift+T). Not persisted. */
  closed: ShellTab[];
}

export type TabsAction =
  | { type: 'navigate'; pageId: string }
  | { type: 'openPeek'; pageId: string }
  /** Closes the side peek of the active tab, or of `tabId` (a kept tab whose peek page went away). */
  | { type: 'closePeek'; tabId?: string }
  /** The peek page becomes the main page (Open as full page). */
  | { type: 'expandPeek' }
  | { type: 'back' }
  | { type: 'forward' }
  /**
   * The active tab shows `view` (a Journal mode, or a week to read from); `replace` changes the
   * current view without a step in the history (a month's arrows, a topic view's filters).
   */
  | { type: 'openView'; view: View; replace?: boolean }
  /** A new page tab after the active one, at `view` when given. */
  | { type: 'newTab'; pageId: string; front: boolean; view?: View }
  /** A web tab (from `newWebTab`) after the active one. */
  | { type: 'newWebTab'; tab: WebTab; front: boolean }
  /** A web tab's address changed (or it went to the start page). */
  | { type: 'webUrl'; tabId: string; url: string | null }
  | { type: 'closeTab'; tabId: string; fallbackPageId: string }
  /** The tab menu's Close other tabs and Close tabs to the right: `tabId` stays and becomes active
   * when the active tab closes. */
  | { type: 'closeOthers'; tabId: string; which: 'others' | 'right' }
  | { type: 'reopenClosed' }
  | { type: 'activate'; tabId: string }
  | { type: 'activateIndex'; index: number }
  | { type: 'activateLast' }
  | { type: 'cycle'; step: 1 | -1 }
  | { type: 'moveTab'; tabId: string; toIndex: number }
  | { type: 'duplicateTab'; tabId: string }
  /** Where a view was scrolled to: the active tab's, or `tabId`'s when given. */
  | {
      type: 'scroll';
      tabId?: string;
      which: 'main' | 'peek';
      top: number;
      anchor?: ScrollAnchor | undefined;
      /** A Journal view: the Monday of the week at its top (§14.3). */
      journalWeek?: string | undefined;
    }
  | { type: 'peekWidth'; width: number }
  /** Drops pages that no longer exist from every history; a missing peek closes. */
  | { type: 'dropMissing'; missing: ReadonlySet<string>; fallbackPageId: string };

export function newTab(pageId: string, view?: View): Tab {
  return { id: newId(), back: [], current: view ?? { main: pageId }, forward: [] };
}

/** Whether two views show the same thing, wherever they are scrolled to. */
function sameView(a: View, b: View): boolean {
  // The weeks view shows one week: another week is another view (§14.3).
  const shown = (view: View) =>
    JSON.stringify([
      view.main,
      view.peek ?? null,
      view.journal ?? null,
      view.journalWeek ?? null,
      view.study ?? null,
    ]);
  return shown(a) === shown(b);
}

export function initialTabs(pageId: string): TabsState {
  const tab = newTab(pageId);
  return {
    session: { tabs: [tab], activeTabId: tab.id, peekWidth: DEFAULT_PEEK_WIDTH },
    closed: [],
  };
}

export function newWebTab(url: string | null): WebTab {
  return { id: newId(), kind: 'web', url };
}

export function activeTab(session: ShellSession): ShellTab {
  return session.tabs.find((t) => t.id === session.activeTabId) ?? session.tabs[0]!;
}

/** The active tab when it is a page tab, else null. */
export function activePageTab(session: ShellSession): Tab | null {
  const tab = activeTab(session);
  return isWebTab(tab) ? null : tab;
}

/**
 * The session as `ui-state.json` keeps it: page tabs only (web tabs close for good with the app,
 * PLAN.md P12.2). Null when no page tab is open; the last saved session then stays.
 */
export function savedSession(session: ShellSession): TabSession | null {
  const tabs = session.tabs.filter((tab): tab is Tab => !isWebTab(tab));
  if (tabs.length === 0) return null;
  let activeTabId = session.activeTabId;
  if (!tabs.some((tab) => tab.id === activeTabId)) {
    // The nearest page tab before the active web tab, else the first.
    const at = session.tabs.findIndex((tab) => tab.id === activeTabId);
    const before = session.tabs
      .slice(0, Math.max(0, at))
      .reverse()
      .find((tab): tab is Tab => !isWebTab(tab));
    activeTabId = (before ?? tabs[0]!).id;
  }
  return { tabs, activeTabId, peekWidth: session.peekWidth };
}

const capped = (views: View[]) => views.slice(-MAX_HISTORY);

/** Changes the active page tab; a web tab is left as it is. */
function withActive(state: TabsState, update: (tab: Tab) => Tab): TabsState {
  const active = activeTab(state.session);
  if (isWebTab(active)) return state;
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
  if (view.journalWeek !== undefined) out.journalWeek = view.journalWeek;
  if (view.journal) out.journal = view.journal;
  if (view.study) out.study = view.study;
  if (view.scroll) {
    out.scroll = { main: view.scroll.main };
    if (view.scroll.mainAnchor) out.scroll.mainAnchor = view.scroll.mainAnchor;
  }
  return out;
}

/** Changes one page tab (by ID); a web tab or an unknown ID is left as it is. */
function withTab(state: TabsState, tabId: string, update: (tab: Tab) => Tab): TabsState {
  const tab = state.session.tabs.find((t) => t.id === tabId);
  if (!tab || isWebTab(tab)) return state;
  const next = update(tab);
  if (next === tab) return state;
  return {
    ...state,
    session: {
      ...state.session,
      tabs: state.session.tabs.map((t) => (t.id === tabId ? next : t)),
    },
  };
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
        tab.current.main === action.pageId && !tab.current.peek && !tab.current.study
          ? tab
          : {
              ...tab,
              back: capped([...tab.back, tab.current]),
              current: { main: action.pageId },
              forward: [],
            },
      );
    case 'openView':
      return withActive(state, (tab) => {
        if (sameView(tab.current, action.view) && !action.view.scroll) return tab;
        if (action.replace) return { ...tab, current: action.view };
        return {
          ...tab,
          back: capped([...tab.back, tab.current]),
          current: action.view,
          forward: [],
        };
      });
    case 'openPeek':
      return withActive(state, (tab) =>
        tab.current.peek === action.pageId
          ? tab
          : { ...tab, current: { ...withoutPeek(tab.current), peek: action.pageId } },
      );
    case 'closePeek':
      return withTab(state, action.tabId ?? session.activeTabId, (tab) =>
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
      const tab = newTab(action.pageId, action.view);
      const tabs = [...session.tabs];
      tabs.splice(index + 1, 0, tab);
      return {
        ...state,
        session: { ...session, tabs, activeTabId: action.front ? tab.id : session.activeTabId },
      };
    }
    case 'newWebTab': {
      const tab = action.tab;
      const tabs = [...session.tabs];
      tabs.splice(index + 1, 0, tab);
      return {
        ...state,
        session: { ...session, tabs, activeTabId: action.front ? tab.id : session.activeTabId },
      };
    }
    case 'webUrl': {
      const at = session.tabs.findIndex((t) => t.id === action.tabId);
      const tab = session.tabs[at];
      if (!tab || !isWebTab(tab) || tab.url === action.url) return state;
      const tabs = [...session.tabs];
      tabs[at] = { ...tab, url: action.url };
      return { ...state, session: { ...session, tabs } };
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
    case 'closeOthers': {
      const at = session.tabs.findIndex((t) => t.id === action.tabId);
      if (at < 0) return state;
      const closing = session.tabs.filter((_, i) =>
        action.which === 'others' ? i !== at : i > at,
      );
      if (closing.length === 0) return state;
      // Closed left to right, so Reopen closed tab brings back the rightmost first.
      const closed = [...state.closed, ...closing].slice(-MAX_CLOSED);
      const tabs = session.tabs.filter((t) => !closing.includes(t));
      const activeTabId = tabs.some((t) => t.id === session.activeTabId)
        ? session.activeTabId
        : action.tabId;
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
      const copy: ShellTab = { ...structuredClone(source), id: newId() };
      const tabs = [...session.tabs];
      tabs.splice(at + 1, 0, copy);
      return { ...state, session: { ...session, tabs, activeTabId: copy.id } };
    }
    case 'scroll':
      return withTab(state, action.tabId ?? session.activeTabId, (tab) => {
        const top = Math.max(0, Math.round(action.top));
        const scroll = tab.current.scroll ?? { main: 0 };
        if (action.which === 'peek' && tab.current.peek === undefined) return tab;
        const key = action.which === 'main' ? 'mainAnchor' : 'peekAnchor';
        const anchor = action.anchor && {
          blockId: action.anchor.blockId,
          offset: Math.round(action.anchor.offset),
        };
        const before = scroll[key];
        const week = action.journalWeek ?? tab.current.journalWeek;
        if (
          (action.which === 'main' ? scroll.main : scroll.peek) === top &&
          before?.blockId === anchor?.blockId &&
          before?.offset === anchor?.offset &&
          week === tab.current.journalWeek
        ) {
          return tab;
        }
        const next = { ...scroll, [action.which]: top };
        if (anchor) next[key] = anchor;
        else delete next[key];
        const current: View = { ...tab.current, scroll: next };
        if (week !== undefined) current.journalWeek = week;
        return { ...tab, current };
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
      const tabs = session.tabs.map((tab) =>
        isWebTab(tab)
          ? tab
          : {
              ...tab,
              back: tab.back.filter(keep).map(clean),
              forward: tab.forward.filter(keep).map(clean),
              // The current page stays even when gone: its tab shows the notice instead (§9.2).
              current: clean(tab.current),
            },
      );
      return { ...state, session: { ...session, tabs } };
    }
  }
}

/** Every page a session mentions (to check which still exist). */
export function pagesInSession(session: ShellSession): Set<string> {
  const out = new Set<string>();
  const add = (view: View) => {
    out.add(view.main);
    if (view.peek) out.add(view.peek);
  };
  for (const tab of session.tabs) {
    if (isWebTab(tab)) continue;
    tab.back.forEach(add);
    add(tab.current);
    tab.forward.forEach(add);
  }
  return out;
}

/** How many page tabs stay mounted, the active one included (PLAN.md P13.2). */
export const KEPT_TABS = 4;

/** The pages a view shows: its main page and its side peek. */
export function viewPages(view: View): string[] {
  return view.peek === undefined ? [view.main] : [view.main, view.peek];
}

/** `recent` with `tabId` first: the order page tabs were last shown in, newest first. */
export function touchRecent(recent: readonly string[], tabId: string): string[] {
  return recent[0] === tabId ? [...recent] : [tabId, ...recent.filter((id) => id !== tabId)];
}

/**
 * The page tabs kept mounted (PLAN.md P13.2): the active one (when it is a page tab), then the
 * most recently shown others, `KEPT_TABS` in all. A hidden tab is not kept when it shows a page
 * that a kept tab before it shows (one page, one editor) or when it shows a page too large to keep.
 */
export function keptTabIds(
  session: ShellSession,
  recent: readonly string[],
  tooLarge: (pageId: string) => boolean,
): string[] {
  const pageTabs = new Map(
    session.tabs.filter((t): t is Tab => !isWebTab(t)).map((t) => [t.id, t] as const),
  );
  const order = [session.activeTabId, ...recent.filter((id) => id !== session.activeTabId)];
  const kept: string[] = [];
  const pages = new Set<string>();
  for (const id of order) {
    if (kept.length >= KEPT_TABS) break;
    const tab = pageTabs.get(id);
    if (!tab) continue;
    const shows = viewPages(tab.current);
    const active = id === session.activeTabId;
    if (!active && shows.some((page) => pages.has(page) || tooLarge(page))) continue;
    kept.push(id);
    for (const page of shows) pages.add(page);
  }
  return kept;
}
