// The search dialog (ARCHITECTURE.md §6.9): Ctrl+P / Ctrl+K, the sidebar's Search, and Ctrl+T for
// a new tab. Searches page titles and block text as you type; a result opens its page scrolled to
// the block, which is briefly highlighted. With nothing typed it lists pages, like the picker.
// Results are grouped into Pages and Blocks, with the keys in the footer (design/ui-prototype.html).
// The new-tab dialog (Ctrl+T) also lists the web start page first (PLAN.md P12.2): an address is
// typed there, in the web tab, not here.
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { PageListEntry, SearchHit } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import { findOptionKey, toggleFindOption, useFind } from '../../services/find';
import { howFromEvent, nav, type OpenHow } from '../../services/navigation';
import { Kbd } from '../../ui/button/Kbd';
import { Dialog } from '../../ui/dialog/Dialog';
import { FindToggles } from '../../ui/find/FindToggles';
import { Icon } from '../../ui/icon/Icon';
import styles from '../../ui/dialog/Dialog.module.css';
import { closeSearch, useSearchRequest, type SearchRequest } from './search';
import own from './SearchDialog.module.css';

export function SearchDialog() {
  const request = useSearchRequest();
  if (!request) return null;
  return <SearchPanel key={request.serial} request={request} />;
}

/**
 * The start page row shows while nothing is typed, or while the text names it ("sta…", "web"), so
 * that a page's name typed in is seldom behind it.
 */
function offersStartPage(query: string): boolean {
  const typed = query.trim().toLowerCase().replace(/\s+/g, ' ');
  return typed === '' || typed === 'web' || (typed.length >= 3 && 'start page'.startsWith(typed));
}

/** The new-tab dialog's row that opens a new web tab on its start page. */
function StartPageRow({
  selected,
  onSelect,
  onChoose,
}: {
  selected: boolean;
  onSelect(): void;
  onChoose(): void;
}) {
  return (
    <li role="presentation">
      <button
        type="button"
        role="option"
        aria-selected={selected}
        data-testid="search-web-start"
        className={`${styles.option} ${selected ? styles.selected : ''}`}
        onMouseEnter={onSelect}
        onClick={onChoose}
      >
        <span className={styles.optionIcon} aria-hidden="true">
          <Icon name="globe" size={16} />
        </span>
        <span className={styles.optionMain}>
          <span className={styles.optionTitle}>Start page</span>
          <span className={styles.path}>A new private web tab</span>
        </span>
        <span className={styles.enter} aria-hidden="true">
          <Icon name="enter" size={14} />
        </span>
      </button>
    </li>
  );
}

/** One row of the list: a search result, or a page while nothing is typed. */
interface Item {
  id: string;
  isPage: boolean;
  text: string;
  ranges: [number, number][];
  icon?: string;
  /** Where it is: the path above the page, and the page itself for a block. */
  where: string;
}

const EMPTY_LIST = 50;

function fromHit(hit: SearchHit): Item {
  const above = hit.path.map((title) => title || 'Untitled').join(' / ');
  return {
    id: hit.id,
    isPage: hit.isPage,
    text: hit.snippet,
    ranges: hit.ranges,
    ...(hit.isPage && hit.pageIcon ? { icon: hit.pageIcon } : {}),
    where: hit.isPage
      ? above
      : [above, `${hit.pageIcon ?? '📄'} ${hit.pageTitle || 'Untitled'}`]
          .filter(Boolean)
          .join(' / '),
  };
}

function fromPage(page: PageListEntry): Item {
  return {
    id: page.id,
    isPage: true,
    text: page.title,
    ranges: [],
    ...(page.icon ? { icon: page.icon } : {}),
    where: page.path.join(' / '),
  };
}

function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start < at) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(
      <mark key={start} className={own.mark}>
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

function SearchPanel({ request }: { request: SearchRequest }) {
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<PageListEntry[] | null>(null);
  const [hits, setHits] = useState<{
    query: string;
    optionsKey: string;
    hits: SearchHit[];
  } | null>(null);
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const latest = useRef(0);
  // Focus goes back where it was when the dialog closes without opening anything.

  useEffect(() => {
    void call('pages.all', {})
      .then(setPages)
      .catch(() => setPages([]));
  }, []);

  // Search as you type, and again when a toggle changes (PLAN.md P13.5b); a slower answer to an
  // older query is dropped.
  const options = useFind().options;
  const optionsKey = JSON.stringify(options);
  useEffect(() => {
    if (query.trim() === '') return;
    const serial = ++latest.current;
    const asked = JSON.parse(optionsKey) as typeof options;
    void call('search.query', { query, options: asked })
      .then((found) => {
        if (serial === latest.current) setHits({ query, optionsKey, hits: found });
      })
      .catch(() => {
        if (serial === latest.current) setHits({ query, optionsKey, hits: [] });
      });
  }, [query, optionsKey]);

  const typed = query.trim() !== '';
  const items = useMemo<Item[]>(() => {
    if (!typed) return (pages ?? []).slice(0, EMPTY_LIST).map(fromPage);
    // Pages first, then blocks, each in the order the store ranked them.
    const found = (hits?.hits ?? []).map(fromHit);
    return [...found.filter((item) => item.isPage), ...found.filter((item) => !item.isPage)];
  }, [typed, pages, hits]);
  const loading = typed ? hits === null : pages === null;
  /** The new-tab dialog's first row: a web tab on its start page. */
  const startRow = request.newTab && offersStartPage(query);
  const offset = startRow ? 1 : 0;
  const rowCount = items.length + offset;
  const stale = typed && hits !== null && (hits.query !== query || hits.optionsKey !== optionsKey);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${selected - offset}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selected, offset]);

  const chooseStart = () => {
    closeSearch();
    nav.openWeb(null, true);
  };

  const choose = (item: Item | undefined, how: OpenHow) => {
    if (!item) return;
    closeSearch();
    const target = request.newTab ? 'newTabFront' : how;
    if (item.isPage) nav.openPage(item.id, target);
    else nav.openBlock(item.id, target);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const option = findOptionKey(event);
    if (option) {
      event.preventDefault();
      toggleFindOption(option);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((s) => Math.min(s + 1, rowCount - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setSelected((s) => Math.max(s - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const ctrl = event.ctrlKey || event.metaKey;
      const how: OpenHow = ctrl
        ? event.shiftKey
          ? 'newTabFront'
          : 'newTab'
        : event.shiftKey
          ? 'peek'
          : 'replace';
      if (startRow && selected === 0) chooseStart();
      else choose(items[selected - offset], how);
    }
  };

  const title = request.newTab ? 'Open in new tab' : 'Search';
  const pageCount = items.filter((item) => item.isPage).length;
  return (
    <Dialog label={title} onClose={closeSearch} testId="search-dialog">
      <div className={styles.field}>
        <Icon name={request.newTab ? 'tab' : 'search'} size={18} />
        <input
          autoFocus
          placeholder={request.newTab ? 'Open a page in a new tab…' : 'Search pages and blocks…'}
          aria-label={title}
          value={query}
          data-testid="search-input"
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <FindToggles options={options} onToggle={toggleFindOption} />
      </div>
      <ul
        className={`${styles.list} ${stale ? own.stale : ''}`}
        ref={listRef}
        role="listbox"
        aria-label="Results"
        data-testid="search-results"
        data-query={typed ? (hits?.query ?? '') : ''}
      >
        {startRow && (
          <>
            <li className={styles.group} role="presentation" data-testid="search-group">
              Web
            </li>
            <StartPageRow
              selected={selected === 0}
              onSelect={() => setSelected(0)}
              onChoose={chooseStart}
            />
          </>
        )}
        {loading && <li className={styles.empty}>Searching…</li>}
        {!loading && items.length === 0 && !startRow && (
          <li className={styles.empty} data-testid="search-empty">
            {typed ? `No results for “${query.trim()}”` : 'No pages yet'}
          </li>
        )}
        {items.map((item, index) => (
          <Fragment key={item.id}>
            {index === 0 && pageCount > 0 && (
              <li className={styles.group} role="presentation" data-testid="search-group">
                Pages
              </li>
            )}
            {index === pageCount && (
              <li className={styles.group} role="presentation" data-testid="search-group">
                Blocks
              </li>
            )}
            <li role="presentation">
              <button
                type="button"
                role="option"
                aria-selected={index + offset === selected}
                data-index={index}
                data-testid="search-result"
                data-kind={item.isPage ? 'page' : 'block'}
                data-block-id={item.id}
                className={`${styles.option} ${index + offset === selected ? styles.selected : ''}`}
                onMouseEnter={() => setSelected(index + offset)}
                onClick={(event) => choose(item, howFromEvent(event))}
                onAuxClick={(event) => {
                  if (event.button === 1) choose(item, 'newTab');
                }}
              >
                <span className={styles.optionIcon} aria-hidden="true">
                  {item.icon ?? (item.isPage ? '📄' : '¶')}
                </span>
                <span className={styles.optionMain}>
                  <span className={item.isPage ? styles.optionTitle : own.snippet}>
                    {item.text === '' ? (
                      'Untitled'
                    ) : (
                      <Highlighted text={item.text} ranges={item.ranges} />
                    )}
                  </span>
                  {item.where && <span className={styles.path}>{item.where}</span>}
                </span>
                <span className={styles.enter} aria-hidden="true">
                  <Icon name="enter" size={14} />
                </span>
              </button>
            </li>
          </Fragment>
        ))}
      </ul>
      <div className={styles.hints}>
        <span>
          <Icon name="updown" size={13} /> Select
        </span>
        <span>
          <Icon name="enter" size={13} /> Open
        </span>
        {!request.newTab && (
          <span>
            <Kbd>Shift ↵</Kbd> Side peek
          </span>
        )}
        {!request.newTab && (
          <span>
            <Kbd>Ctrl ↵</Kbd> New tab
          </span>
        )}
        <span>
          <Kbd>Esc</Kbd> Close
        </span>
        <span className={styles.hintAside} title="“tieng viet” finds “tiếng Việt”">
          Accents optional
        </span>
      </div>
    </Dialog>
  );
}
