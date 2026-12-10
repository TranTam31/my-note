// The find bar (PLAN.md P13.5), like Chrome's: the box, "3/12", previous, next and close. Enter
// and Shift+Enter step through the matches; Escape closes it and leaves the current match
// selected; × closes it. What it searches is the caller's (a note page, a web tab's page).
import { useEffect, useRef } from 'react';
import type { FindOptions } from '../../../shared/bridge';
import { findOptionKey, type FindOption } from './find-options';
import { IconButton } from '../button/IconButton';
import { FindToggles } from './FindToggles';
import styles from './FindBar.module.css';

export interface FindBarProps {
  query: string;
  onQuery(query: string): void;
  /** The current match, from 1; 0 when there is none. */
  current: number;
  total: number;
  /** Bumped when the box should take the focus and select its text. */
  focus: number;
  onStep(direction: 1 | -1): void;
  /** `select`: Escape, which leaves the current match selected. */
  onClose(select: boolean): void;
  /** Match case, whole word, accents (PLAN.md P13.5b). */
  options: FindOptions;
  onToggle(option: FindOption): void;
  unavailable?: Partial<Record<FindOption, string>>;
  className?: string;
}

export function FindBar({
  query,
  onQuery,
  current,
  total,
  focus,
  onStep,
  onClose,
  options,
  onToggle,
  unavailable,
  className,
}: FindBarProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focus]);
  const none = query.trim() !== '' && total === 0;
  return (
    <div
      className={[styles.bar, className ?? ''].join(' ')}
      role="search"
      data-testid="find-bar"
      data-none={none || undefined}
    >
      <input
        ref={input}
        className={styles.input}
        value={query}
        placeholder="Find in page"
        aria-label="Find in page"
        spellCheck={false}
        data-testid="find-input"
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const option = findOptionKey(event);
          if (option) {
            event.preventDefault();
            if (!unavailable?.[option]) onToggle(option);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            onStep(event.shiftKey ? -1 : 1);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onClose(true);
          }
        }}
      />
      <FindToggles options={options} onToggle={onToggle} unavailable={unavailable} />
      <span className={styles.count} data-testid="find-count" aria-live="polite">
        {query.trim() === '' ? '' : `${current}/${total}`}
      </span>
      <span className={styles.divider} />
      <IconButton
        icon="arrow-up"
        label="Previous match"
        title="Previous match (Shift+Enter)"
        size="small"
        disabled={total === 0}
        data-testid="find-previous"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onStep(-1)}
      />
      <IconButton
        icon="arrow-down"
        label="Next match"
        title="Next match (Enter)"
        size="small"
        disabled={total === 0}
        data-testid="find-next"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => onStep(1)}
      />
      <IconButton
        icon="x"
        label="Close find bar"
        title="Close (Esc)"
        size="small"
        data-testid="find-close"
        onClick={() => onClose(false)}
      />
    </div>
  );
}
