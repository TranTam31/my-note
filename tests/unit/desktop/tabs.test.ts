import { describe, expect, it } from 'vitest';
import {
  activePageTab,
  initialTabs,
  isWebTab,
  KEPT_TABS,
  keptTabIds,
  MAX_CLOSED,
  MAX_HISTORY,
  newWebTab,
  pagesInSession,
  savedSession,
  tabsReducer,
  touchRecent,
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

describe('Journal tabs (§14.3)', () => {
  it('keep the week at the top with the position, through history and a saved session', () => {
    const anchor = { blockId: 'W5', offset: -120.4 };
    let state = run(initialTabs('J'), {
      type: 'scroll',
      which: 'main',
      top: 3000,
      anchor,
      journalWeek: '2026-11-09',
    });
    expect(current(state)).toEqual({
      main: 'J',
      journalWeek: '2026-11-09',
      scroll: { main: 3000, mainAnchor: { blockId: 'W5', offset: -120 } },
    });
    // A scroll that names no week keeps the one known.
    state = run(state, { type: 'scroll', which: 'main', top: 3100, anchor });
    expect(current(state).journalWeek).toBe('2026-11-09');
    // Only the week changing is still a change.
    const same = run(state, { type: 'scroll', which: 'main', top: 3100, anchor });
    expect(same).toBe(state);
    const moved = run(state, {
      type: 'scroll',
      which: 'main',
      top: 3100,
      anchor,
      journalWeek: '2026-11-02',
    });
    expect(current(moved).journalWeek).toBe('2026-11-02');
    state = run(moved, { type: 'navigate', pageId: 'B' }, { type: 'back' });
    expect(current(state).journalWeek).toBe('2026-11-02');
    expect(savedSession(state.session)?.tabs[0]?.current.journalWeek).toBe('2026-11-02');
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

  it('closes the other tabs or those to the right, and reopens them one by one', () => {
    let state = initialTabs('A');
    for (const page of ['B', 'C', 'D'])
      state = run(state, { type: 'newTab', pageId: page, front: true });
    const ids = state.session.tabs.map((t) => t.id);
    // D is active; closing to the right of B closes C and D, and B becomes active.
    let right = run(state, { type: 'closeOthers', tabId: ids[1]!, which: 'right' });
    expect(mains(right)).toEqual(['A', 'B']);
    expect(current(right).main).toBe('B');
    right = run(right, { type: 'reopenClosed' });
    expect(mains(right)).toEqual(['A', 'B', 'D']);
    expect(current(right).main).toBe('D');
    // Nothing to the right of the last tab: no change.
    expect(run(state, { type: 'closeOthers', tabId: ids[3]!, which: 'right' })).toBe(state);
    // Closing the others of A keeps A; the active tab (D) closed, so A becomes active.
    const others = run(state, { type: 'closeOthers', tabId: ids[0]!, which: 'others' });
    expect(mains(others)).toEqual(['A']);
    expect(current(others).main).toBe('A');
    expect(others.closed.map((t) => ('current' in t ? t.current.main : ''))).toEqual([
      'B',
      'C',
      'D',
    ]);
    // The active tab stays active when it is kept.
    const keepActive = run(state, { type: 'closeOthers', tabId: ids[3]!, which: 'others' });
    expect(current(keepActive).main).toBe('D');
    const single = initialTabs('A');
    expect(
      run(single, { type: 'closeOthers', tabId: single.session.activeTabId, which: 'others' }),
    ).toBe(single);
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

describe('scroll anchors and tabs kept mounted (PLAN.md P13.2)', () => {
  const anchor = { blockId: '00000000-0000-4000-8000-000000000001', offset: -12.6 };

  it('keeps the block at the top with the pixels, per tab, and drops it when none is given', () => {
    let state = run(
      initialTabs('A'),
      { type: 'newTab', pageId: 'B', front: false },
      { type: 'scroll', which: 'main', top: 300, anchor },
    );
    expect(current(state).scroll).toEqual({ main: 300, mainAnchor: { ...anchor, offset: -13 } });
    // A hidden tab reports its own position (its view went away while another was shown).
    const hidden = state.session.tabs[1]!;
    state = run(state, { type: 'scroll', tabId: hidden.id, which: 'main', top: 80 });
    expect(state.session.tabs[1]).toMatchObject({ current: { main: 'B', scroll: { main: 80 } } });
    expect(current(state).scroll?.main).toBe(300);
    state = run(state, { type: 'scroll', which: 'main', top: 0 });
    expect(current(state).scroll).toEqual({ main: 0 });
    // The same position again changes nothing.
    expect(run(state, { type: 'scroll', which: 'main', top: 0 })).toBe(state);
  });

  it('closes the peek of the tab named, and keeps the main anchor when a peek closes', () => {
    let state = run(
      initialTabs('A'),
      { type: 'openPeek', pageId: 'P' },
      { type: 'scroll', which: 'main', top: 50, anchor },
      { type: 'scroll', which: 'peek', top: 9, anchor },
      { type: 'newTab', pageId: 'B', front: true },
    );
    const first = state.session.tabs[0]!;
    state = run(state, { type: 'closePeek', tabId: first.id });
    expect(state.session.tabs[0]).toMatchObject({
      current: { main: 'A', scroll: { main: 50, mainAnchor: { ...anchor, offset: -13 } } },
    });
    expect(isWebTab(state.session.tabs[0]!) || state.session.tabs[0]!.current.peek).toBe(undefined);
  });

  it('remembers the order tabs were shown in', () => {
    expect(touchRecent([], 'a')).toEqual(['a']);
    expect(touchRecent(['b', 'a', 'c'], 'a')).toEqual(['a', 'b', 'c']);
    expect(touchRecent(['a', 'b'], 'a')).toEqual(['a', 'b']);
  });

  it('keeps the active tab and the most recently shown others, up to the limit', () => {
    let state = initialTabs('P0');
    for (let i = 1; i <= KEPT_TABS + 1; i++) {
      state = run(state, { type: 'newTab', pageId: `P${i}`, front: false });
    }
    const ids = state.session.tabs.map((t) => t.id);
    const recent = [...ids].reverse();
    const kept = keptTabIds(state.session, recent, () => false);
    expect(kept).toHaveLength(KEPT_TABS);
    expect(kept[0]).toBe(state.session.activeTabId);
    expect(kept.slice(1)).toEqual(recent.filter((id) => id !== kept[0]).slice(0, KEPT_TABS - 1));
  });

  it('drops a hidden tab that shows a page a kept tab shows, or a page too large', () => {
    let state = run(
      initialTabs('A'),
      { type: 'newTab', pageId: 'B', front: false },
      { type: 'newTab', pageId: 'C', front: false },
    );
    const [a, c, b] = state.session.tabs.map((t) => t.id);
    // The active tab opens B in its peek: the tab showing B is not kept beside it.
    state = run(state, { type: 'openPeek', pageId: 'B' });
    expect(keptTabIds(state.session, [a!, b!, c!], () => false)).toEqual([a, c]);
    expect(keptTabIds(state.session, [a!, b!, c!], (page) => page === 'C')).toEqual([a]);
    // The active tab is kept even when its page is large.
    expect(keptTabIds(state.session, [a!], () => true)).toEqual([a]);
  });

  it('keeps page tabs behind an active web tab', () => {
    const state = run(initialTabs('A'), { type: 'newWebTab', tab: newWebTab(null), front: true });
    const [page, web] = state.session.tabs.map((t) => t.id);
    expect(keptTabIds(state.session, [web!, page!], () => false)).toEqual([page]);
  });
});

describe('Journal views in a tab (P14.7)', () => {
  const journal = 'journal';
  const month = { kind: 'month' as const, month: '2026-12' };
  it('a mode is a step in the history; arrows and filters change it in place', () => {
    let state = initialTabs(journal);
    state = run(state, { type: 'openView', view: { main: journal, journal: month } });
    expect(current(state).journal).toEqual(month);
    expect(activeTab(state.session).back).toHaveLength(1);
    // The previous month replaces the view: Back still goes to the weeks.
    state = run(state, {
      type: 'openView',
      view: { main: journal, journal: { kind: 'month', month: '2026-11' } },
      replace: true,
    });
    expect(activeTab(state.session).back).toHaveLength(1);
    // The same view again changes nothing.
    expect(
      run(state, {
        type: 'openView',
        view: { main: journal, journal: { kind: 'month', month: '2026-11' } },
      }),
    ).toBe(state);
    state = run(state, { type: 'back' });
    expect(current(state).journal).toBeUndefined();
  });

  it('a week opened from a view comes with its place; a new tab may open at a view', () => {
    let state = initialTabs(journal);
    const anchor = { blockId: 'week', offset: 0 };
    state = run(state, { type: 'openView', view: { main: journal, journal: month } });
    state = run(state, {
      type: 'openView',
      view: { main: journal, scroll: { main: 0, mainAnchor: anchor } },
    });
    expect(current(state).scroll?.mainAnchor).toEqual(anchor);
    state = run(state, {
      type: 'newTab',
      pageId: journal,
      front: true,
      view: { main: journal, journal: { kind: 'year', year: 2026 } },
    });
    expect(current(state).journal).toEqual({ kind: 'year', year: 2026 });
  });

  it('the side peek opens and closes over a mode without losing it', () => {
    let state = initialTabs(journal);
    state = run(state, { type: 'openView', view: { main: journal, journal: month } });
    state = run(state, { type: 'openPeek', pageId: 'page' }, { type: 'closePeek' });
    expect(current(state).journal).toEqual(month);
  });
});

describe('the vocabulary view in a tab (P15.7)', () => {
  const study = 'study';
  const vocabulary = { kind: 'vocabulary' as const };
  it('is a view of the study block; filters change it in place and the peek stays', () => {
    let state = initialTabs(study);
    state = run(state, { type: 'openView', view: { main: study, study: vocabulary } });
    expect(current(state).study).toEqual(vocabulary);
    expect(activeTab(state.session).back).toHaveLength(1);
    state = run(state, { type: 'openPeek', pageId: 'term' });
    state = run(state, {
      type: 'openView',
      view: { main: study, peek: 'term', study: { kind: 'vocabulary', noMeaning: true } },
      replace: true,
    });
    expect(current(state)).toMatchObject({ peek: 'term', study: { noMeaning: true } });
    expect(activeTab(state.session).back).toHaveLength(1);
    state = run(state, { type: 'closePeek' });
    expect(current(state).study).toEqual({ kind: 'vocabulary', noMeaning: true });
    expect(savedSession(state.session)?.tabs[0]?.current.study).toEqual({
      kind: 'vocabulary',
      noMeaning: true,
    });
  });

  it('the study page is another view of the same block', () => {
    let state = initialTabs(study);
    state = run(state, { type: 'openView', view: { main: study, study: vocabulary } });
    state = run(state, { type: 'navigate', pageId: study });
    expect(current(state).study).toBeUndefined();
    expect(activeTab(state.session).back).toHaveLength(2);
  });
});
