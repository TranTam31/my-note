// The find bar of a web tab (PLAN.md P13.5): Chromium's own find in the tab's page, which draws
// the matches itself. The bar lives in MyNote's renderer, a different page, so its own box is
// never found. It sits in a row under the address bar: the page is a native view drawn over
// anything in its box, so the row moves the page down rather than covering it.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  closeFind,
  onFindStep,
  setFindQuery,
  toggleFindOption,
  useFind,
} from '../../services/find';
import { onWebFound, webTabs } from '../../services/web-tabs';
import { FindBar } from '../../ui/find/FindBar';

/** Chromium's find knows case only (Electron 45's `findInPage`). */
const WEB_UNAVAILABLE = {
  wholeWord: 'not available in web pages',
  matchAccents: 'not available in web pages',
} as const;

export function WebFind({ tabId }: { tabId: string }) {
  const find = useFind();
  const query = find.query;
  const matchCase = find.options.matchCase;
  const empty = query.trim() === '';
  const [shown, setShown] = useState({ current: 0, total: 0 });
  /** Closed from the bar, which ended the find itself (Escape keeps the match selected). */
  const stopped = useRef(false);

  useEffect(
    () =>
      onWebFound((found) => {
        if (found.tabId === tabId) setShown({ current: found.current, total: found.total });
      }),
    [tabId],
  );

  // A new query starts a new search; an empty one ends it.
  useEffect(() => {
    if (query.trim() === '') {
      webTabs.stopFind(tabId, false);
      return;
    }
    webTabs.find(tabId, query, true, false, matchCase);
  }, [query, tabId, matchCase]);

  const step = useCallback(
    (direction: 1 | -1) => {
      if (query.trim() !== '') webTabs.find(tabId, query, direction === 1, true, matchCase);
    },
    [query, tabId, matchCase],
  );
  useEffect(() => onFindStep(step), [step]);

  // Closed by another tab, or the tab closing: the matches go too.
  useEffect(
    () => () => {
      if (!stopped.current) webTabs.stopFind(tabId, false);
    },
    [tabId],
  );

  return (
    <FindBar
      query={query}
      onQuery={setFindQuery}
      current={empty ? 0 : shown.current}
      total={empty ? 0 : shown.total}
      focus={find.focus}
      onStep={step}
      options={find.options}
      onToggle={toggleFindOption}
      unavailable={WEB_UNAVAILABLE}
      onClose={(select) => {
        stopped.current = true;
        webTabs.stopFind(tabId, select);
        closeFind();
      }}
    />
  );
}
