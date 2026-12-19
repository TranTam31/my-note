// The chip row under a study page's title (ARCHITECTURE.md §14.6, design/english.html states 3, 5
// and 6): one chip per term met on this page, in the order collected, faded and dashed without a
// meaning, folding behind "+N more" past two lines. Hovering shows the term's card; a click opens
// it in the side peek (Ctrl+click: a new tab; the middle button: a tab behind); a right-click
// opens its menu. Drawn outside the editor, so it is never typed into or selected as text.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import type { PageTerm } from '../../../shared/bridge';
import { howFromEvent } from '../../services/navigation';
import { useTarget } from '../../services/targets';
import {
  deleteTerm,
  openTerm,
  removeTermFromPage,
  TERM_STATUSES,
  updateTerm,
  usePageTerms,
} from '../../services/terms';
import { Kbd } from '../../ui/button/Kbd';
import { useShortcutKbd } from '../../services/shortcuts';
import { Icon } from '../../ui/icon/Icon';
import { MenuPopup, type MenuItem } from '../../ui/menu/Menu';
import { Popover } from '../../ui/popover/Popover';
import { chipsThatFit } from './chip-fold';
import { Sentence } from './Sentence';
import styles from './TermChips.module.css';

/** As a mention's card (§14.6). */
const HOVER_MS = 300;
/** Time to move from the chip into its card. */
const LEAVE_MS = 200;

export function statusLabel(status: PageTerm['status']): string {
  return TERM_STATUSES.find((s) => s.value === status)?.label ?? 'New';
}

export function TermChips({ pageId, role }: { pageId: string; role: 'main' | 'peek' }) {
  const collectKbd = useShortcutKbd('collect');
  const target = useTarget(pageId);
  const inStudy = target?.state === 'live' && target.inStudy === true && target.type !== 'term';
  const terms = usePageTerms(pageId, inStudy);
  const [expanded, setExpanded] = useState(false);
  const [limit, setLimit] = useState<number | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ term: PageTerm; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState<{ term: PageTerm; x: number; y: number } | null>(null);
  const timer = useRef<number | null>(null);

  useLayoutEffect(() => {
    const measure = measureRef.current;
    if (!measure) return;
    const compute = () => {
      const items = [...measure.children] as HTMLElement[];
      const more = items.pop();
      setLimit(more ? chipsThatFit(items, more, measure.clientWidth) : null);
    };
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [terms]);

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);
  const closeHover = useCallback(() => setHover(null), []);

  if (terms.length === 0) return null;

  const enter = (term: PageTerm, event: MouseEvent<HTMLElement>) => {
    clearTimer();
    const rect = event.currentTarget.getBoundingClientRect();
    const open = () => setHover({ term, x: rect.left, y: rect.bottom + 6 });
    // Moving from one chip to the next while a card is open shows the next at once.
    if (hover) open();
    else timer.current = window.setTimeout(open, HOVER_MS);
  };
  const leave = () => {
    clearTimer();
    timer.current = window.setTimeout(() => setHover(null), LEAVE_MS);
  };

  const menuItems = (term: PageTerm): MenuItem[] => [
    { label: 'Open', icon: 'peek', run: () => openTerm(term.id, 'peek'), testId: 'term-menu-open' },
    {
      label: 'Open in new tab',
      icon: 'tab',
      run: () => openTerm(term.id, 'newTabFront'),
      testId: 'term-menu-tab',
    },
    {
      label: 'Status',
      icon: 'status',
      hint: statusLabel(term.status),
      run: () => {},
      testId: 'term-menu-status',
      submenu: TERM_STATUSES.map((status) => ({
        label: status.label,
        ...(status.value === term.status ? { icon: 'tick' as const } : {}),
        run: () => void updateTerm(term.id, { status: status.value }),
        testId: `term-status-${status.value}`,
      })),
    },
    {
      label: 'Remove from this page',
      icon: 'x',
      separated: true,
      run: () => void removeTermFromPage(term.id, pageId),
      testId: 'term-menu-remove',
    },
    {
      label: 'Delete term',
      icon: 'trash',
      danger: true,
      run: () => void deleteTerm(term.id),
      testId: 'term-menu-delete',
    },
  ];

  const folded = !expanded && limit !== null;
  const shown = folded ? terms.slice(0, limit) : terms;
  const chip = (term: PageTerm, measuring = false) => (
    <button
      key={term.id}
      type="button"
      className={styles.chip}
      data-status={term.status}
      data-bare={term.meaning ? undefined : ''}
      tabIndex={measuring ? -1 : undefined}
      {...(measuring
        ? {}
        : {
            'data-testid': 'term-chip',
            'data-term-id': term.id,
            onMouseEnter: (event: MouseEvent<HTMLButtonElement>) => enter(term, event),
            onMouseLeave: leave,
            onMouseDown: (event: MouseEvent<HTMLButtonElement>) => {
              // The middle button would start the browser's autoscroll.
              if (event.button === 1) event.preventDefault();
            },
            onClick: (event: MouseEvent<HTMLButtonElement>) => {
              clearTimer();
              setHover(null);
              const how = howFromEvent(event);
              openTerm(term.id, how === 'newTab' || how === 'newTabFront' ? how : 'peek');
            },
            onAuxClick: (event: MouseEvent<HTMLButtonElement>) => {
              if (event.button !== 1) return;
              event.preventDefault();
              openTerm(term.id, 'newTab');
            },
            onContextMenu: (event: MouseEvent<HTMLButtonElement>) => {
              event.preventDefault();
              event.stopPropagation();
              clearTimer();
              setHover(null);
              setMenu({ term, x: event.clientX, y: event.clientY });
            },
          })}
    >
      <span className={styles.dot} aria-hidden="true" />
      {term.phrase}
    </button>
  );

  return (
    <section className={styles.row} data-testid="term-chips" aria-label="Collected terms">
      <div className={styles.head}>
        <Icon name="collect" size={13} />
        Collected · <span data-testid="term-count">{terms.length}</span>
        {role === 'main' && collectKbd !== null && (
          <span className={styles.hint}>
            Select a phrase, then <Kbd>{collectKbd}</Kbd>
          </span>
        )}
      </div>
      <div className={styles.list}>
        {shown.map((term) => chip(term))}
        {folded && (
          <button
            type="button"
            className={`${styles.chip} ${styles.more}`}
            data-testid="term-chips-more"
            onClick={() => setExpanded(true)}
          >
            +{terms.length - limit} more
          </button>
        )}
        {expanded && limit !== null && (
          <button
            type="button"
            className={`${styles.chip} ${styles.more}`}
            data-testid="term-chips-less"
            onClick={() => setExpanded(false)}
          >
            Show less
          </button>
        )}
      </div>
      {/* Every chip, unseen, to find where the second line ends. */}
      <div ref={measureRef} className={`${styles.list} ${styles.measure}`} aria-hidden="true">
        {terms.map((term) => chip(term, true))}
        <span className={`${styles.chip} ${styles.more}`}>+{terms.length} more</span>
      </div>
      {hover && (
        <Popover at={hover} onClose={closeHover} width={340} testId="term-hover">
          <div className={styles.card} onMouseEnter={clearTimer} onMouseLeave={leave}>
            <div className={styles.cardTop}>
              <span className={styles.cardPhrase}>{hover.term.phrase}</span>
              <span className={styles.status} data-status={hover.term.status}>
                <span className={styles.dot} aria-hidden="true" />
                {statusLabel(hover.term.status)}
              </span>
            </div>
            <div className={styles.meaning} data-empty={hover.term.meaning ? undefined : ''}>
              {hover.term.meaning ?? 'No meaning yet'}
            </div>
            <Sentence
              sentence={hover.term.sentence}
              start={hover.term.start}
              end={hover.term.end}
            />
            {hover.term.places > hover.term.placesHere && (
              <div className={styles.others} data-testid="term-hover-others">
                and {hover.term.places - hover.term.placesHere}{' '}
                {hover.term.places - hover.term.placesHere === 1 ? 'more place' : 'more places'}
                {hover.term.otherPages.length > 0 && ` · ${hover.term.otherPages.join(', ')}`}
              </div>
            )}
          </div>
        </Popover>
      )}
      {menu && (
        <MenuPopup
          at={menu}
          items={menuItems(menu.term)}
          onClose={() => setMenu(null)}
          testId="term-menu"
        />
      )}
    </section>
  );
}
