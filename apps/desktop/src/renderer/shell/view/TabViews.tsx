// One page tab's views (§9.2): the main column (its bar and page) and the side peek. Rendered for
// the active tab and for the tabs kept mounted while hidden (PLAN.md P13.2), so everything here
// acts on its own tab, never on "the active one".
import { memo, useCallback, useRef } from 'react';
import type { RecoveryEntry, ScrollAnchor, Tab } from '../../../shared/bridge';
import { PageFind } from '../../page/PageFind';
import findStyles from '../../page/PageFind.module.css';
import { JournalView } from '../../page/journal/JournalView';
import { JournalMonth } from '../../page/journal/read/JournalMonth';
import { JournalYear } from '../../page/journal/read/JournalYear';
import { TopicView } from '../../page/journal/read/TopicView';
import { PageView } from '../../page/PageView';
import { VocabularyView } from '../../page/study/VocabularyView';
import { isJournal } from '../../services/workspace';
import { useFind } from '../../services/find';
import { SidePeek } from '../peek/SidePeek';
import { ViewBar } from './ViewBar';
import styles from '../App.module.css';

/** What a tab's views ask of the shell; the same object for every tab, so they render only when
 * their own tab changes. */
export interface TabViewActions {
  back(): void;
  forward(): void;
  closeTab(tabId: string): void;
  closePeek(tabId: string): void;
  expandPeek(): void;
  peekWidth(width: number): void;
  scroll(
    tabId: string,
    which: 'main' | 'peek',
    top: number,
    anchor?: ScrollAnchor,
    journalWeek?: string,
  ): void;
  loaded(pageId: string, blocks: number): void;
  recoveryHandled(pageId: string): void;
}

export const TabViews = memo(function TabViews({
  tab,
  peekWidth,
  recoveries,
  actions,
}: {
  tab: Tab;
  peekWidth: number;
  recoveries: RecoveryEntry[];
  actions: TabViewActions;
}) {
  const view = tab.current;
  const canGoBack = tab.back.length > 0;
  const finding = useFind().tabId === tab.id;
  const column = useRef<HTMLDivElement>(null);
  const mainView = useCallback(
    () => column.current?.querySelector<HTMLElement>('[data-testid="main-view"]') ?? null,
    [],
  );
  return (
    <>
      <div ref={column} className={styles.mainColumn}>
        <ViewBar
          pageId={view.main}
          journal={view.journal}
          journalWeek={view.journalWeek}
          study={view.study}
          canGoBack={canGoBack}
          canGoForward={tab.forward.length > 0}
          onBack={actions.back}
          onForward={actions.forward}
        />
        {finding && (
          <div className={findStyles.anchor}>
            {/* Again for each page the tab shows: it finds in that page. */}
            <PageFind key={view.main} view={mainView} />
          </div>
        )}
        {view.study?.kind === 'vocabulary' ? (
          <VocabularyView mode={view.study} peekId={view.peek} />
        ) : isJournal(view.main) && view.journal?.kind === 'month' ? (
          <JournalMonth month={view.journal.month} />
        ) : isJournal(view.main) && view.journal?.kind === 'year' ? (
          <JournalYear year={view.journal.year} />
        ) : isJournal(view.main) && view.journal?.kind === 'topic' ? (
          <TopicView mode={view.journal} />
        ) : isJournal(view.main) ? (
          <JournalView
            // Kept across the tab's steps between weeks: each step names its week and place.
            key="weeks"
            journalId={view.main}
            recoveries={recoveries}
            onRecoveryHandled={actions.recoveryHandled}
            weekStart={view.journalWeek}
            anchor={view.scroll?.mainAnchor}
            top={view.scroll?.main}
            onScroll={(top, anchor, week) => actions.scroll(tab.id, 'main', top, anchor, week)}
          />
        ) : (
          <PageView
            key={view.main}
            pageId={view.main}
            role="main"
            initialScroll={view.scroll?.main ?? 0}
            initialAnchor={view.scroll?.mainAnchor}
            onScroll={(top, anchor) => actions.scroll(tab.id, 'main', top, anchor)}
            onLoaded={actions.loaded}
            recoveries={recoveries}
            onRecoveryHandled={actions.recoveryHandled}
            onBack={canGoBack ? actions.back : undefined}
            onCloseTab={() => actions.closeTab(tab.id)}
          />
        )}
      </div>
      {view.peek !== undefined && (
        <SidePeek
          pageId={view.peek}
          width={peekWidth}
          onResize={actions.peekWidth}
          onClose={() => actions.closePeek(tab.id)}
          onExpand={actions.expandPeek}
        >
          <PageView
            key={`peek:${view.peek}`}
            pageId={view.peek}
            role="peek"
            initialScroll={view.scroll?.peek ?? 0}
            initialAnchor={view.scroll?.peekAnchor}
            onScroll={(top, anchor) => actions.scroll(tab.id, 'peek', top, anchor)}
            onLoaded={actions.loaded}
            recoveries={recoveries}
            onRecoveryHandled={actions.recoveryHandled}
            onGone={() => actions.closePeek(tab.id)}
          />
        </SidePeek>
      )}
    </>
  );
});
