// The page picker dialog behind Move to… and Link to page. Filters titles as you type; New tab and
// full-text search use the search dialog (SearchDialog.tsx).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PageListEntry } from '../../../shared/bridge';
import { call } from '../../services/bridge';
import styles from '../../ui/dialog/Dialog.module.css';
import { usePickRequest, type PickRequest } from './picker';

/** Case- and accent-insensitive, with đ/Đ folded like search (§6.9). */
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function PagePicker() {
  const request = usePickRequest();
  if (!request) return null;
  return <PickerDialog key={request.title} request={request} />;
}

type Option = { kind: 'top' } | { kind: 'page'; page: PageListEntry };

function PickerDialog({ request }: { request: PickRequest }) {
  const [pages, setPages] = useState<PageListEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    void call('pages.all', {})
      .then(setPages)
      .catch(() => setPages([]));
  }, []);

  const options = useMemo<Option[]>(() => {
    const words = fold(query).split(/\s+/).filter(Boolean);
    const matches = (pages ?? []).filter(
      (page) =>
        !request.exclude?.has(page.id) &&
        words.every((word) => fold(page.title || 'Untitled').includes(word)),
    );
    const list: Option[] = matches.slice(0, 200).map((page) => ({ kind: 'page', page }));
    return request.allowTopLevel && words.length === 0 ? [{ kind: 'top' }, ...list] : list;
  }, [pages, query, request]);

  const choose = (option: Option | undefined) => {
    if (!option) return;
    request.resolve(option.kind === 'top' ? 'top' : option.page);
  };

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${selected}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  return (
    <div
      className={styles.backdrop}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) request.resolve(null);
      }}
    >
      <div
        className={styles.dialog}
        role="dialog"
        aria-label={request.title}
        data-testid="page-picker"
      >
        <div className={styles.heading}>{request.title}</div>
        <input
          className={styles.input}
          autoFocus
          placeholder="Search page titles"
          value={query}
          data-testid="page-picker-input"
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setSelected((s) => Math.min(s + 1, options.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setSelected((s) => Math.max(s - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              choose(options[selected]);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              request.resolve(null);
            }
          }}
        />
        <ul className={styles.list} ref={listRef}>
          {pages === null && <li className={styles.empty}>Loading…</li>}
          {pages !== null && options.length === 0 && <li className={styles.empty}>No pages</li>}
          {options.map((option, index) => (
            <li key={option.kind === 'top' ? 'top' : option.page.id}>
              <button
                type="button"
                data-index={index}
                data-testid="page-picker-option"
                className={`${styles.option} ${index === selected ? styles.selected : ''}`}
                onMouseEnter={() => setSelected(index)}
                onClick={() => choose(option)}
              >
                {option.kind === 'top' ? (
                  <span>Top level of the workspace</span>
                ) : (
                  <>
                    <span>
                      {option.page.icon ?? '📄'} {option.page.title || 'Untitled'}
                    </span>
                    {option.page.path.length > 0 && (
                      <span className={styles.path}>{option.page.path.join(' / ')}</span>
                    )}
                  </>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
