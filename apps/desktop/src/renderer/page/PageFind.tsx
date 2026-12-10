// The find bar over a note page (PLAN.md P13.5): in the main view's top-right corner, finding in
// the main page's text (page-find.ts). Matches follow edits made while it is open; the current
// match is scrolled into view, and a closed toggle holding it is opened.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { closeFind, onFindStep, setFindQuery, toggleFindOption, useFind } from '../services/find';
import { FindBar } from '../ui/find/FindBar';
import { parseFindQuery } from '../ui/find/match';
import {
  clearFindHighlights,
  drawFindHighlights,
  findInPage,
  firstShownMatch,
  openTogglesAround,
  scrollToMatch,
  selectMatch,
} from './page-find';
import styles from './PageFind.module.css';

export function PageFind({ view }: { view: () => HTMLElement | null }) {
  const find = useFind();
  const matches = useRef<Range[]>([]);
  const [shown, setShown] = useState({ current: 0, total: 0 });
  const currentRef = useRef(0);

  const editorOf = useCallback(
    () => view()?.querySelector<HTMLElement>('.bn-editor') ?? null,
    [view],
  );

  const show = useCallback(
    (index: number, reveal: boolean) => {
      const list = matches.current;
      currentRef.current = list.length === 0 ? 0 : Math.min(Math.max(index, 0), list.length - 1);
      const range = list[currentRef.current] ?? null;
      drawFindHighlights(list, range);
      setShown({ current: range ? currentRef.current + 1 : 0, total: list.length });
      const scroller = view();
      const editor = editorOf();
      if (!reveal || !range || !scroller || !editor) return;
      if (openTogglesAround(range, editor)) {
        // Laid out once the toggle has opened.
        window.requestAnimationFrame(() => scrollToMatch(range, scroller));
      } else scrollToMatch(range, scroller);
    },
    [view, editorOf],
  );

  // A new query (or new options): from the first match in view, scrolled to when it is not.
  const query = find.query;
  const { matchCase, wholeWord, matchAccents } = find.options;
  const parsed = useMemo(
    () => parseFindQuery(query, { matchCase, wholeWord, matchAccents }),
    [query, matchCase, wholeWord, matchAccents],
  );
  useEffect(() => {
    const editor = editorOf();
    const scroller = view();
    matches.current = editor ? findInPage(editor, parsed) : [];
    show(scroller ? firstShownMatch(matches.current, scroller) : 0, true);
  }, [parsed, view, editorOf, show]);

  // Edits while the bar is open: the matches again, the current one kept by its place in order.
  useEffect(() => {
    const scroller = view();
    if (!scroller) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const editor = editorOf();
        matches.current = editor ? findInPage(editor, parsed) : [];
        show(currentRef.current, false);
      });
    });
    observer.observe(scroller, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [parsed, view, editorOf, show]);

  const step = useCallback(
    (direction: 1 | -1) => {
      const total = matches.current.length;
      if (total === 0) return;
      show((currentRef.current + direction + total) % total, true);
    },
    [show],
  );
  useEffect(() => onFindStep(step), [step]);

  useEffect(() => clearFindHighlights, []);

  const close = (select: boolean) => {
    const range = matches.current[currentRef.current];
    const editor = editorOf();
    clearFindHighlights();
    closeFind();
    if (select && range && editor) selectMatch(range, editor);
  };

  return (
    <FindBar
      className={styles.place}
      query={find.query}
      onQuery={setFindQuery}
      current={shown.current}
      total={shown.total}
      focus={find.focus}
      onStep={step}
      onClose={close}
      options={find.options}
      onToggle={toggleFindOption}
    />
  );
}
