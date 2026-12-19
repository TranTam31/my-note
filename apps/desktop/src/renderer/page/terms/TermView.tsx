// A collected term in the side peek or a tab (ARCHITECTURE.md §14.6, design/english.html state 7):
// the phrase (renaming changes its key; a key another term has is refused), the meaning, the
// status, the topic it came from, the places it was met (each sentence with the phrase in bold
// and Go to, which opens the page and reveals the block; a gone block keeps its sentence), and an
// editor rooted at the term for its free note, which writes nothing until something is typed.
import type { BlockRow } from '@mynote/model';
import { useEffect, useState, type KeyboardEvent } from 'react';
import type { RecoveryEntry, TermDetails, TermStatus } from '../../../shared/bridge';
import { PageEditor } from '../../editor/PageEditor';
import { call, errorMessage } from '../../services/bridge';
import { howFromEvent, nav } from '../../services/navigation';
import { TERM_STATUSES, updateTerm } from '../../services/terms';
import { useRevision } from '../../services/workspace';
import { Icon } from '../../ui/icon/Icon';
import { exactTime } from '../../ui/when';
import { EditorBoundary } from '../EditorBoundary';
import { Sentence } from './Sentence';
import styles from './TermView.module.css';

/** "19 Dec", with the year when it is not this year's. */
export function shortDate(at: number, now = Date.now()): string {
  const date = new Date(at);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export interface TermViewProps {
  termId: string;
  role: 'main' | 'peek';
  /** The note's blocks, loaded with the term. */
  rows: BlockRow[];
  generation: number;
  recovery: RecoveryEntry | null;
  onRecoveryHandled(): void;
  onReady(): void;
}

export function TermView(props: TermViewProps) {
  const { termId, role } = props;
  const revision = useRevision();
  const [details, setDetails] = useState<TermDetails | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void call('terms.get', { id: termId })
      .then((next) => {
        if (cancelled) return;
        setDetails(next);
        setFailed(null);
      })
      .catch((error: unknown) => {
        if (!cancelled) setFailed(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [termId, revision]);

  if (!details) {
    return failed ? (
      <div className={styles.notice} role="alert">
        {failed}
      </div>
    ) : (
      <div className={styles.placeholder}>Loading…</div>
    );
  }

  return (
    <div className={styles.term} data-testid="term-view" data-term-id={termId}>
      <div className={styles.kind} title={exactTime(details.createdAt)}>
        <Icon name="collect" size={13} />
        Term · collected {shortDate(details.createdAt)}
      </div>
      <TermField
        key={`phrase:${details.phrase}`}
        className={styles.phrase}
        stored={details.phrase}
        label="Phrase"
        testId="term-phrase"
        required
        onSave={(phrase) => updateTerm(termId, { phrase })}
      />
      <div className={styles.props}>
        <div className={styles.key}>Meaning</div>
        <div className={styles.value}>
          <TermField
            key={`meaning:${details.meaning ?? ''}`}
            className={styles.meaning}
            stored={details.meaning ?? ''}
            label="Meaning"
            placeholder="Add a meaning"
            testId="term-meaning"
            onSave={(meaning) => updateTerm(termId, { meaning })}
          />
        </div>
        <div className={styles.key}>Status</div>
        <div className={styles.value}>
          <StatusSwitch
            status={details.status}
            onChange={(status) => void updateTerm(termId, { status })}
          />
        </div>
        {details.topic && (
          <>
            <div className={styles.key}>Topic</div>
            <div className={styles.value}>
              <button
                type="button"
                className={styles.topic}
                data-testid="term-topic"
                onClick={(event) => nav.openPage(details.topic!.id, howFromEvent(event))}
              >
                {details.topic.icon && <span aria-hidden="true">{details.topic.icon}</span>}
                {details.topic.title || 'Untitled'}
              </button>
            </div>
          </>
        )}
      </div>
      <h2 className={styles.section}>Where you met it · {details.places.length}</h2>
      <ul className={styles.places} data-testid="term-places">
        {details.places.map((place) => (
          <li
            key={place.blockId}
            className={styles.place}
            data-testid="term-place"
            data-gone={place.blockLive ? undefined : ''}
          >
            <Sentence sentence={place.sentence} start={place.start} end={place.end} />
            <div className={styles.from}>
              {place.blockLive && place.page ? (
                <>
                  {place.page.icon && <span aria-hidden="true">{place.page.icon}</span>}
                  <span>
                    {place.page.title || 'Untitled'} · {shortDate(place.at)}
                  </span>
                  <button
                    type="button"
                    className={styles.go}
                    data-testid="term-place-go"
                    title="Open the page at this line"
                    onClick={(event) => nav.openBlock(place.blockId, howFromEvent(event))}
                  >
                    <Icon name="external" size={12} />
                    Go to
                  </button>
                </>
              ) : (
                <>
                  <Icon name="warn" size={12} />
                  <span>
                    {place.page
                      ? `${place.page.title || 'Untitled'} · the line was deleted; its sentence is kept`
                      : 'The page was deleted; its sentence is kept'}
                  </span>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <h2 className={styles.section}>Notes</h2>
      <div className={styles.note} data-testid="term-note">
        <EditorBoundary key={`${termId}:${props.generation}`}>
          <PageEditor
            pageId={termId}
            rows={props.rows}
            role={role}
            reveal={null}
            recovery={props.recovery}
            onRecoveryHandled={props.onRecoveryHandled}
            onReady={props.onReady}
            noPages
          />
        </EditorBoundary>
      </div>
    </div>
  );
}

/**
 * A one-line field saved on Enter or when it loses the focus; Escape takes the draft back. A
 * refused save (another term's key) goes back to the stored value.
 */
function TermField({
  stored,
  label,
  placeholder,
  className,
  testId,
  required = false,
  onSave,
}: {
  stored: string;
  label: string;
  placeholder?: string;
  className: string | undefined;
  testId: string;
  required?: boolean;
  onSave(value: string): Promise<boolean>;
}) {
  const [draft, setDraft] = useState(stored);
  const save = () => {
    const value = draft.trim();
    if (value === stored.trim()) return;
    if (required && !value) {
      setDraft(stored);
      return;
    }
    void onSave(value).then((ok) => {
      if (!ok) setDraft(stored);
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      // Not the peek or a popover: the draft goes back first.
      event.preventDefault();
      setDraft(stored);
      const input = event.currentTarget;
      queueMicrotask(() => input.blur());
    }
  };
  return (
    <input
      className={className}
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      spellCheck
      data-testid={testId}
      maxLength={500}
      onChange={(event) => setDraft(event.target.value.replace(/[\r\n]+/g, ' '))}
      onBlur={save}
      onKeyDown={onKeyDown}
    />
  );
}

function StatusSwitch({
  status,
  onChange,
}: {
  status: TermStatus;
  onChange(status: TermStatus): void;
}) {
  return (
    <div className={styles.status} role="radiogroup" aria-label="Status" data-testid="term-status">
      {TERM_STATUSES.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === status}
          data-status={option.value}
          data-testid={`term-status-${option.value}`}
          onClick={() => option.value !== status && onChange(option.value)}
        >
          <span className={styles.dot} aria-hidden="true" />
          {option.label}
        </button>
      ))}
    </div>
  );
}
