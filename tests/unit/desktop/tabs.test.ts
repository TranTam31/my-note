import { describe, expect, it } from 'vitest';
import {
  activePageTab,
  initialTabs,
  isWebTab,
  MAX_CLOSED,
  MAX_HISTORY,
  newWebTab,
  pagesInSession,
  savedSession,
  tabsReducer,
  type ShellSession,
  type TabsAction,
  type TabsState,
} from '../../../apps/desktop/src/renderer/shell/tabs/tabs';

/** These tests open page tabs only (web tabs are tested below). */
const activeTab = (session: ShellSession) => activePageTab(session)!;
/** Each tab's page, or `web:<address>` for a web tab. */
const mains = (state: TabsState) =>
  state.session.tabs.map((t) => (isWebTab(t) ? `web:${t.url}` : t.current.main));

const run = (state: TabsState, ...actions: TabsAction[]) => actions.reduce(tabsReducer, state);
const current = (state: TabsState) => activeTab(state.session).current;

describe('tab history (§9.2)', () => {
  it('navigating pushes the old view and clears forward; back and forward step through', () => {
    let state = run(
      initialTabs('A'),
      { type: 'navigate', pageId: 'B' },
      { type: 'navigate', pageId: 'C' },
    );
    expect(current(state)).toEqual({ main: 'C' });
    state = run(state, { type: 'back' }, { type: 'back' });
    expect(current(state)).toEqual({ main: 'A' });
    expect(activeTab(state.session).forward.map((v) => v.main)).toEqual(['B', 'C']);
    state = run(state, { type: 'forward' });
    expect(current(state).main).toBe('B');
    state = run(state, { type: 'navigate', pageId: 'D' });
    expect(activeTab(state.session).forward).toEqual([]);
    expect(activeTab(state.session).back.map((v) => v.main)).toEqual(['A', 'B']);
    // Back with no history does nothing.
    const fresh = initialTabs('A');
    expect(run(fresh, { type: 'back' })).toBe(fresh);
  });

  it('opening and closing the side peek replaces the view instead of adding steps', () => {
    let state = run(
      initialTabs('A'),
      { type: 'navigate', pageId: 'B' },
      { type: 'openPeek', pageId: 'P' },
    );
    expect(current(state)).toEqual({ main: 'B', peek: 'P' });
    state = run(state, { type: 'openPeek', pageId: 'Q' }, { type: 'closePeek' });
    expect(current(state)).toEqual({ main: 'B' });
    expect(activeTab(state.session).back.map((v) => v.main)).toEqual(['A']);
    state = run(state, { type: 'openPeek', pageId: 'P' }, { type: 'back' });
    expect(current(state)).toEqual({ main: 'A' });
    // The view left behind keeps its peek for Forward.
    expect(activeTab(state.session).forward[0]).toEqual({ main: 'B', peek: 'P' });
    state = run(state, { type: 'forward' }, { type: 'expandPeek' });
    expect(current(state)).toEqual({ main: 'P' });
    expect(activeTab(state.session).back.at(-1)).toEqual({ main: 'B' });
  });

  it('keeps scroll positions in the view and caps history', () => {
    let state = run(initialTabs('A'), { type: 'scroll', which: 'main', top: 420.4 });
    expect(current(state).scroll).toEqual({ main: 420 });
    state = run(state, { type: 'scroll', which: 'peek', top: 10 });
    expect(current(state).scroll).toEqual({ main: 420 });
    state = run(state, { type: 'navigate', pageId: 'B' }, { type: 'back' });
    expect(current(state)).toEqual({ main: 'A', scroll: { main: 420 } });
    for (let i = 0; i < MAX_HISTORY + 10; i += 1)
      state = run(state, { type: 'navigate', pageId: `P${i}` });
    expect(activeTab(state.session).back).toHaveLength(MAX_HISTORY);
  });
});

describe('tabs', () => {
  it('opens new tabs to the right, behind or in front', () => {
    let state = run(initialTabs('A'), { type: 'newTab', pageId: 'B', front: false });
    expect(mains(state)).toEqual(['A', 'B']);
    expect(current(state).main).toBe('A');
    state = run(state, { type: 'newTab', pageId: 'C', front: true });
    expect(mains(state)).toEqual(['A', 'C', 'B']);
    expect(current(state).main).toBe('C');
  });

  it('closes, reopens the last closed tabs, and falls back to a page when the last closes', () => {
    let state = run(initialTabs('A'), { type: 'newTab', pageId: 'B', front: true });
    const b = state.session.activeTabId;
    state = run(state, { type: 'closeTab', tabId: b, fallbackPageId: 'X' });
    expect(mains(state)).toEqual(['A']);
    state = run(state, { type: 'reopenClosed' });
    expect(current(state).main).toBe('B');
    expect(state.session.activeTabId).toBe(b);
    const single = initialTabs('A');
    const closedLast = run(single, {
      type: 'closeTab',
      tabId: single.session.activeTabId,
      fallbackPageId: 'X',
    });
    expect(mains(closedLast)).toEqual(['X']);
    let many = initialTabs('A');
    for (let i = 0; i < MAX_CLOSED + 3; i += 1) {
      many = run(many, { type: 'newTab', pageId: `T${i}`, front: true });
      many = run(many, { type: 'closeTab', tabId: many.session.activeTabId, fallbackPageId: 'X' });
    }
    expect(many.closed).toHaveLength(MAX_CLOSED);
  });

  it('switches by position, cycles, moves and duplicates', () => {
    let state = initialTabs('A');
    for (const page of ['B', 'C', 'D'])
      state = run(state, { type: 'newTab', pageId: page, front: true });
    expect(mains(state)).toEqual(['A', 'B', 'C', 'D']);
    state = run(state, { type: 'activateIndex', index: 0 });
    expect(current(state).main).toBe('A');
    state = run(state, { type: 'cycle', step: -1 });
    expect(current(state).main).toBe('D');
    state = run(state, { type: 'cycle', step: 1 }, { type: 'activateLast' });
    expect(current(state).main).toBe('D');
    state = run(state, { type: 'activateIndex', index: 7 });
    expect(current(state).main).toBe('D');
    state = run(state, { type: 'moveTab', tabId: state.session.activeTabId, toIndex: 0 });
    expect(mains(state)).toEqual(['D', 'A', 'B', 'C']);
    state = run(
      state,
      { type: 'navigate', pageId: 'E' },
      { type: 'duplicateTab', tabId: state.session.activeTabId },
    );
    const copy = activeTab(state.session);
    expect(mains(state)).toEqual(['E', 'E', 'A', 'B', 'C']);
    expect(copy.back.map((v) => v.main)).toEqual(['D']);
    expect(copy.id).not.toBe(state.session.tabs[0]!.id);
  });

  it('drops pages deleted for good from history and closes a missing peek', () => {
    let state = run(
      initialTabs('A'),
      { type: 'navigate', pageId: 'GONE' },
      { type: 'navigate', pageId: 'B' },
      { type: 'openPeek', pageId: 'GONE' },
    );
    expect(pagesInSession(state.session)).toEqual(new Set(['A', 'GONE', 'B']));
    state = run(state, { type: 'dropMissing', missing: new Set(['GONE']), fallbackPageId: 'A' });
    expect(current(state)).toEqual({ main: 'B' });
    expect(activeTab(state.session).back.map((v) => v.main)).toEqual(['A']);
  });

  it('clamps the side peek width', () => {
    expect(run(initialTabs('A'), { type: 'peekWidth', width: 50 }).session.peekWidth).toBe(280);
    expect(run(initialTabs('A'), { type: 'peekWidth', width: 640.6 }).session.peekWidth).toBe(641);
  });
});

describe('web tabs (PLAN.md P12.2)', () => {
  const withWeb = (front: boolean, url: string | null = 'https://news.example/') => {
    const tab = newWebTab(url);
    return { tab, state: run(initialTabs('A'), { type: 'newWebTab', tab, front }) };
  };

  it('opens a web tab after the active tab, in front or behind', () => {
    const behind = withWeb(false);
    expect(mains(behind.state)).toEqual(['A', 'web:https://news.example/']);
    expect(current(behind.state).main).toBe('A');
    const front = withWeb(true, null);
    expect(mains(front.state)).toEqual(['A', 'web:null']);
    expect(front.state.session.activeTabId).toBe(front.tab.id);
    expect(activePageTab(front.state.session)).toBeNull();
  });

  it('follows the address of a web tab and ignores page actions while one is active', () => {
    const { tab, state } = withWeb(true);
    const moved = run(state, { type: 'webUrl', tabId: tab.id, url: 'https://news.example/b' });
    expect(mains(moved)).toEqual(['A', 'web:https://news.example/b']);
    expect(run(moved, { type: 'webUrl', tabId: tab.id, url: 'https://news.example/b' })).toBe(
      moved,
    );
    // Page history, the peek and scrolling belong to page tabs.
    for (const action of [
      { type: 'navigate', pageId: 'B' },
      { type: 'openPeek', pageId: 'B' },
      { type: 'back' },
      { type: 'scroll', which: 'main', top: 40 },
    ] as TabsAction[]) {
      expect(run(moved, action)).toBe(moved);
    }
  });

  it('closes, reopens and duplicates web tabs like page tabs', () => {
    const { tab, state } = withWeb(true);
    const closed = run(state, { type: 'closeTab', tabId: tab.id, fallbackPageId: 'X' });
    expect(mains(closed)).toEqual(['A']);
    const reopened = run(closed, { type: 'reopenClosed' });
    expect(mains(reopened)).toEqual(['A', 'web:https://news.example/']);
    const copied = run(state, { type: 'duplicateTab', tabId: tab.id });
    expect(mains(copied)).toEqual(['A', 'web:https://news.example/', 'web:https://news.example/']);
    expect(copied.session.activeTabId).not.toBe(tab.id);
  });

  it('leaves web tabs out of the saved session and of the pages to check', () => {
    const { state } = withWeb(true);
    const saved = savedSession(state.session);
    expect(saved?.tabs.map((t) => t.current.main)).toEqual(['A']);
    // The active web tab hands over to the nearest page tab before it.
    expect(saved?.activeTabId).toBe(state.session.tabs[0]!.id);
    expect([...pagesInSession(state.session)]).toEqual(['A']);
    // Only web tabs: nothing to save, so the last saved session stays.
    const only = run(state, {
      type: 'closeTab',
      tabId: state.session.tabs[0]!.id,
      fallbackPageId: 'X',
    });
    expect(savedSession(only.session)).toBeNull();
  });
});
