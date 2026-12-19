// The vocabulary view (ARCHITECTURE.md §14.6, design/english.html states 8 and 8b): every term in
// one table with its meaning (edited in place), status, topic, places and the day it was
// collected; a search over phrases and meanings, filters by topic, status and "No meaning", and a
// sort. The search, filters and sort are part of the tab's view, so they stay with the tab. A row
// opens the term in the side peek (Ctrl+click: a tab).
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import type { StudyMode, VocabularySort, VocabularyTerm } from '../../../shared/bridge';
import { openSettings } from '../../dialogs/settings/settings';
import { BridgeFailure, call } from '../../services/bridge';
import { howFromEvent, nav, type OpenHow } from '../../services/navigation';
import { openTerm, TERM_STATUSES, updateTerm } from '../../services/terms';
import { isShortcut, useShortcutLabel } from '../../services/shortcuts';
import { useRevision } from '../../services/workspace';
import { Icon } from '../../ui/icon/Icon';
import { Menu } from '../../ui/menu/Menu';
import pageStyles from '../PageView.module.css';
import { shortDate } from '../terms/TermView';
import { usePinch } from '../use-pinch';
import { termTopics, vocabularyList } from './vocabulary-filter';
import styles from './VocabularyView.module.css';

const SORTS: { sort: VocabularySort; label: string }[] = [
  { sort: 'newest', label: 'Newest first' },
  { sort: 'oldest', label: 'Oldest first' },
  { sort: 'phrase', label: 'Phrase A–Z' },
  { sort: 'topic', label: 'Topic' },
];

/** The search box waits this long after the last key before it changes the tab's view. */
const SEARCH_SAVE_MS = 250;

/** Changes the view in place: no step in the tab's history for each filter. */
function change(mode: StudyMode, patch: Partial<StudyMode>): void {
  const next: StudyMode = { ...mode, ...patch };
  for (const key of Object.keys(next) as (keyof StudyMode)[]) {
    if (next[key] === undefined || next[key] === '') delete next[key];
  }
  if (next.sort === 'newest') delete next.sort;
  nav.openVocabulary(next, 'replace', true);
}

export function VocabularyView({ mode, peekId }: { mode: StudyMode; peekId?: string | undefined }) {
  const collectKey = useShortcutLabel('collect');
  const revision = useRevision();
  const [terms, setTerms] = useState<VocabularyTerm[] | null>(null);
  const [failed, setFailed] = useState(false);
  // The box shows what is typed at once; the tab's view follows a moment later.
  const [search, setSearch] = useState(mode.search ?? '');
  const [editing, setEditing] = useState<string | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  usePinch(frameRef, scrollRef);

  useEffect(() => {
    let cancelled = false;
    void call('terms.list', {})
      .then((list) => {
        if (cancelled) return;
        setTerms(list);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [revision]);

  // Back or Forward brings the view's own search; the box's own change coming back does not
  // replace what was typed since.
  const shown = mode.search ?? '';
  const [seen, setSeen] = useState({ shown, pushed: shown });
  if (seen.shown !== shown) {
    setSeen({ shown, pushed: seen.pushed });
    if (shown !== seen.pushed) setSearch(shown);
  }
  useEffect(() => {
    if (search === shown) return;
    const timer = window.setTimeout(() => {
      setSeen((value) => ({ ...value, pushed: search }));
      change(mode, { search });
    }, SEARCH_SAVE_MS);
    return () => window.clearTimeout(timer);
  }, [search, shown, mode]);

  /** A filter or the sort changed: with what the search box holds now. */
  const update = (patch: Partial<StudyMode>) => change({ ...mode, search }, patch);
  const all = terms ?? [];
  const topics = termTopics(all);
  const { rows, noMeaning } = vocabularyList(all, { ...mode, search });
  const topicLabel =
    mode.topic === 'none'
      ? 'No topic'
      : (topics.find((t) => t.id === mode.topic)?.title ?? (mode.topic ? 'Topic' : 'all'));
  const statusLabel = TERM_STATUSES.find((s) => s.value === mode.status)?.label ?? 'all';
  const sortLabel = SORTS.find((s) => s.sort === (mode.sort ?? 'newest'))!.label;

  const open = (id: string, how: OpenHow) => openTerm(id, how === 'replace' ? 'peek' : how);
  const saveMeaning = async (term: VocabularyTerm, value: string, next: boolean) => {
    const at = rows.findIndex((row) => row.id === term.id);
    const following = next ? rows[at + 1]?.id : undefined;
    setEditing(following ?? null);
    if (value.trim() !== (term.meaning ?? '')) await updateTerm(term.id, { meaning: value });
  };

  return (
    <div ref={frameRef} className={pageStyles.frame}>
      <div ref={scrollRef} className={pageStyles.scroll} data-testid="main-view" data-zoom-area>
        <div className={styles.vocab} data-testid="vocabulary-view">
          <div className={styles.title}>
            <h1>Vocabulary</h1>
            {terms && (
              <span data-testid="vocab-count">
                {terms.length === 1 ? '1 term' : `${terms.length} terms`}
              </span>
            )}
          </div>
          <div className={styles.tools}>
            <label className={styles.search}>
              <Icon name="search" size={14} />
              <input
                type="search"
                value={search}
                placeholder="Search phrases and meanings"
                aria-label="Search phrases and meanings"
                data-testid="vocab-search"
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && search) {
                    event.preventDefault();
                    setSearch('');
                  }
                }}
              />
            </label>
            <Menu
              label="Filter by topic"
              testId="vocab-topic"
              className={styles.filter}
              items={() => [
                {
                  label: 'All topics',
                  testId: 'vocab-topic-all',
                  ...(!mode.topic ? { hint: '✓' } : {}),
                  run: () => update({ topic: undefined }),
                },
                ...topics.map((topic) => ({
                  label: `${topic.icon ? `${topic.icon} ` : ''}${topic.title || 'Untitled'}`,
                  testId: `vocab-topic-${topic.id}`,
                  ...(mode.topic === topic.id ? { hint: '✓' } : {}),
                  run: () => update({ topic: topic.id }),
                })),
                {
                  label: 'No topic',
                  testId: 'vocab-topic-none',
                  separated: topics.length > 0,
                  ...(mode.topic === 'none' ? { hint: '✓' } : {}),
                  run: () => update({ topic: 'none' }),
                },
              ]}
            >
              Topic: {topicLabel}
              <Icon name="chev-down" size={11} />
            </Menu>
            <Menu
              label="Filter by status"
              testId="vocab-status"
              className={styles.filter}
              items={() => [
                {
                  label: 'All',
                  testId: 'vocab-status-all',
                  ...(!mode.status ? { hint: '✓' } : {}),
                  run: () => update({ status: undefined }),
                },
                ...TERM_STATUSES.map((status) => ({
                  label: status.label,
                  testId: `vocab-status-${status.value}`,
                  ...(mode.status === status.value ? { hint: '✓' } : {}),
                  run: () => update({ status: status.value }),
                })),
              ]}
            >
              Status: {statusLabel}
              <Icon name="chev-down" size={11} />
            </Menu>
            <button
              type="button"
              className={styles.filter}
              aria-pressed={mode.noMeaning === true}
              data-testid="vocab-no-meaning"
              onClick={() => update({ noMeaning: mode.noMeaning ? undefined : true })}
            >
              No meaning <span className={styles.n}>{noMeaning}</span>
            </button>
            <span className={styles.spacer} />
            <Menu
              label="Sort"
              testId="vocab-sort"
              className={styles.filter}
              items={() =>
                SORTS.map((s) => ({
                  label: s.label,
                  testId: `vocab-sort-${s.sort}`,
                  ...((mode.sort ?? 'newest') === s.sort ? { hint: '✓' } : {}),
                  run: () => update({ sort: s.sort }),
                }))
              }
            >
              <Icon name="sort" size={13} />
              {sortLabel}
            </Menu>
          </div>
          {failed ? (
            <p className={styles.empty}>The vocabulary could not be read.</p>
          ) : terms === null ? null : terms.length === 0 ? (
            <p className={styles.empty} data-testid="vocab-empty">
              No terms yet. Select a phrase on a page under English and{' '}
              {collectKey !== null
                ? `press ${collectKey}`
                : 'choose Collect in the right-click menu'}{' '}
              to collect it with its sentence.
            </p>
          ) : rows.length === 0 ? (
            <p className={styles.empty} data-testid="vocab-empty">
              No terms match.
            </p>
          ) : (
            <table className={styles.grid} data-testid="vocab-table">
              <thead>
                <tr>
                  <th style={{ width: '24%' }}>Phrase</th>
                  <th style={{ width: '28%' }}>Meaning</th>
                  <th>Status</th>
                  <th>Topic</th>
                  <th>Places</th>
                  <th>Collected</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((term) => (
                  <Row
                    key={term.id}
                    term={term}
                    peeked={term.id === peekId}
                    editing={editing === term.id}
                    onOpen={(how) => open(term.id, how)}
                    onEdit={() => setEditing(term.id)}
                    onSave={(value, next) => void saveMeaning(term, value, next)}
                    onCancel={() => setEditing(null)}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

function Row({
  term,
  peeked,
  editing,
  onOpen,
  onEdit,
  onSave,
  onCancel,
}: {
  term: VocabularyTerm;
  peeked: boolean;
  editing: boolean;
  onOpen(how: OpenHow): void;
  onEdit(): void;
  onSave(value: string, next: boolean): void;
  onCancel(): void;
}) {
  const status = TERM_STATUSES.find((s) => s.value === term.status)!;
  return (
    <tr
      tabIndex={0}
      data-testid="vocab-row"
      data-term-id={term.id}
      data-peeked={peeked || undefined}
      onClick={(event: ReactMouseEvent) => onOpen(howFromEvent(event))}
      onMouseDown={(event) => {
        // The middle button opens a tab, never the page's autoscroll.
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.button === 1) onOpen('newTab');
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          onOpen(event.ctrlKey ? 'newTab' : 'peek');
        }
      }}
    >
      <td className={styles.phrase} data-testid="vocab-phrase">
        {term.phrase}
      </td>
      <td
        className={styles.meaning}
        data-editing={editing || undefined}
        data-empty={!term.meaning || undefined}
        data-testid="vocab-meaning"
        onClick={(event) => {
          // A click in the meaning edits it; it does not open the term.
          event.stopPropagation();
          if (!editing && event.button === 0 && !event.ctrlKey) onEdit();
        }}
      >
        {editing ? (
          <MeaningInput term={term} onSave={onSave} onCancel={onCancel} />
        ) : (
          term.meaning || 'Add a meaning'
        )}
      </td>
      <td>
        <span className={styles.status} data-status={term.status} data-testid="vocab-status-cell">
          <i className={styles.dot} />
          {status.label}
        </span>
      </td>
      <td data-testid="vocab-topic-cell">
        {term.topic
          ? `${term.topic.icon ? `${term.topic.icon} ` : ''}${term.topic.title || 'Untitled'}`
          : ''}
      </td>
      <td className={styles.small} data-testid="vocab-places">
        {term.places}
      </td>
      <td className={styles.small}>{shortDate(term.createdAt)}</td>
    </tr>
  );
}

/**
 * The meaning cell while it is typed in: Enter saves and moves to the next row, a click elsewhere
 * saves, Escape takes the draft back. With translation on, the translate shortcut in an empty box
 * fills it with the phrase's translation, selected, as the collect card does.
 */
function MeaningInput({
  term,
  onSave,
  onCancel,
}: {
  term: VocabularyTerm;
  onSave(value: string, next: boolean): void;
  onCancel(): void;
}) {
  const [draft, setDraft] = useState(term.meaning ?? '');
  const ref = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const settle = (run: () => void) => {
    if (settled.current) return;
    settled.current = true;
    run();
  };
  const translate = async () => {
    try {
      const result = await call('translation.translate', { text: term.phrase });
      const text = result.text.trim();
      if (!text || settled.current || ref.current?.value) return;
      setDraft(text);
      requestAnimationFrame(() => ref.current?.select());
    } catch (error) {
      if (error instanceof BridgeFailure && error.error.code === 'translation-off') {
        openSettings('translation');
      }
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      settle(() => onSave(draft, true));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      settle(onCancel);
    } else if (isShortcut(event.nativeEvent, 'translate')) {
      event.preventDefault();
      if (!draft.trim()) void translate();
    }
  };
  return (
    <input
      ref={ref}
      className={styles.meaningInput}
      value={draft}
      maxLength={500}
      aria-label={`Meaning of ${term.phrase}`}
      placeholder="Add a meaning"
      data-testid="vocab-meaning-input"
      data-translates-itself
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => settle(() => onSave(draft, false))}
    />
  );
}
