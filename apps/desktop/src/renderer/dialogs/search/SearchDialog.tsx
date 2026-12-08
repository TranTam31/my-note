// The search dialog (ARCHITECTURE.md §6.9): Ctrl+P / Ctrl+K, the sidebar's Search, and Ctrl+T for
// a new tab. Searches page titles and block text as you type; a result opens its page scrolled to
// the block, which is briefly highlighted. With nothing typed it lists pages, like the picker.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { PageListEntry, SearchHit } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import { howFromEvent, nav, type OpenHow } from '../../services/navigation';
import styles from '../../ui/dialog/Dialog.module.css';
import { closeSearch, useSearchRequest, type SearchRequest } from './search';
import own from './SearchDialog.module.css';

export function SearchDialog() {
  const request = useSearchRequest();
  if (!request) return null;
  return <Dialog key={request.serial} request={request} />;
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

function Dialog({ request }: { request: SearchRequest }) {
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<PageListEntry[] | null>(null);
  const [hits, setHits] = useState<{ query: string; hits: SearchHit[] } | null>(null);
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const latest = useRef(0);
  // Focus goes back where it was when the dialog closes without opening anything.
  const [previousFocus] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    void call('pages.all', {})
      .then(setPages)
      .catch(() => setPages([]));
  }, []);

  // Search as you type; a slower answer to an older query is dropped.
  useEffect(() => {
    if (query.trim() === '') return;
    const serial = ++latest.current;
    void call('search.query', { query })
      .then((found) => {
        if (serial === latest.current) setHits({ query, hits: found });
      })
      .catch(() => {
        if (serial === latest.current) setHits({ query, hits: [] });
      });
  }, [query]);

  const typed = query.trim() !== '';
  const items = useMemo<Item[]>(() => {
    if (!typed) return (pages ?? []).slice(0, EMPTY_LIST).map(fromPage);
    return (hits?.hits ?? []).map(fromHit);
  }, [typed, pages, hits]);
  const loading = typed ? hits === null : pages === null;
  const stale = typed && hits !== null && hits.query !== query;

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${selected}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const close = () => {
    closeSearch();
    previousFocus?.focus({ preventScroll: true });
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
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setSelected((s) => Math.min(s + 1, items.length - 1));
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
      choose(items[selected], how);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  const title = request.newTab ? 'Open in new tab' : 'Search';
  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className={styles.dialog} role="dialog" aria-label={title} data-testid="search-dialog">
        <div className={styles.heading}>{title}</div>
        <input
          className={styles.input}
          autoFocus
          placeholder="Search pages and text"
          aria-label="Search"
          value={query}
          data-testid="search-input"
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul
          className={`${styles.list} ${stale ? own.stale : ''}`}
          ref={listRef}
          data-testid="search-results"
          data-query={typed ? (hits?.query ?? '') : ''}
        >
          {loading && <li className={styles.empty}>Searching…</li>}
          {!loading && items.length === 0 && (
            <li className={styles.empty}>{typed ? 'No results' : 'No pages'}</li>
          )}
          {!typed && items.length > 0 && <li className={own.group}>Pages</li>}
          {items.map((item, index) => (
            <li key={item.id}>
              <button
                type="button"
                data-index={index}
                data-testid="search-result"
                data-kind={item.isPage ? 'page' : 'block'}
                data-block-id={item.id}
                className={`${styles.option} ${index === selected ? styles.selected : ''}`}
                onMouseEnter={() => setSelected(index)}
                onClick={(event) => choose(item, howFromEvent(event))}
                onAuxClick={(event) => {
                  if (event.button === 1) choose(item, 'newTab');
                }}
              >
                <span className={item.isPage ? own.title : own.snippet}>
                  {item.isPage && <span aria-hidden="true">{item.icon ?? '📄'} </span>}
                  {item.text === '' ? (
                    'Untitled'
                  ) : (
                    <Highlighted text={item.text} ranges={item.ranges} />
                  )}
                </span>
                {item.where && <span className={styles.path}>{item.where}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className={own.hints}>
          <span>↑↓ to choose</span>
          <span>Enter to open</span>
          {!request.newTab && <span>Ctrl+Enter in a new tab</span>}
          {!request.newTab && <span>Shift+Enter in the side peek</span>}
        </div>
      </div>
    </div>
  );
}
