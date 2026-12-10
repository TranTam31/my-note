// Settings › Spellcheck (PLAN.md P13.6): on or off, the languages to check, and the personal
// dictionary. Windows' own spell checker does the checking, for the languages Windows has
// installed; MyNote never downloads a dictionary (ARCHITECTURE.md §9.4).
import { useEffect, useState } from 'react';
import {
  MAX_SPELLCHECK_LANGUAGES,
  type SpellcheckLanguageStatus,
  type SpellcheckState,
} from '../../../shared/bridge';
import { call, errorMessage } from '../../services/bridge';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import styles from './SettingsDialog.module.css';
import own from './SpellcheckPane.module.css';

const names = new Intl.DisplayNames(['en'], { type: 'language' });

/** "English (United States)", "Vietnamese"; the code itself when the name is unknown. */
export function languageName(code: string): string {
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

const STATUS_TEXT: Record<SpellcheckLanguageStatus, string | null> = {
  ready: null,
  loading: 'Checking…',
  unavailable: 'Not installed in Windows',
};

export function SpellcheckPane() {
  const [state, setState] = useState<SpellcheckState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    call('spellcheck.get', {}).then(
      (value) => {
        if (live) setState(value);
      },
      (failure: unknown) => {
        if (live) setError(errorMessage(failure));
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const change = (payload: { enabled?: boolean; languages?: string[] }) => {
    if (state) setState({ ...state, ...payload });
    call('spellcheck.set', payload).then(setState, (failure: unknown) =>
      setError(errorMessage(failure)),
    );
  };
  const removeWord = (word: string) => {
    if (state) setState({ ...state, words: state.words.filter((w) => w !== word) });
    call('spellcheck.removeWord', { word }).catch((failure: unknown) =>
      setError(errorMessage(failure)),
    );
  };

  const unavailable = state?.languages.some((code) => state.status[code] === 'unavailable');
  const others = state
    ? state.available
        .filter((code) => !state.languages.includes(code))
        .map((code) => ({ code, name: languageName(code) }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];

  return (
    <div className={styles.pane} data-testid="settings-spellcheck-pane">
      <h3 className={styles.title}>Spellcheck</h3>
      <p className={styles.intro}>
        Words that may be misspelt are underlined while you write; right-click one for suggestions.
        Windows checks them on this computer, with the languages it has installed.
      </p>
      {error && (
        <div className={`${styles.callout} ${styles.calloutDanger}`} role="alert">
          <Icon name="warn" size={15} />
          {error}
        </div>
      )}
      {state && (
        <div className={styles.group}>
          <div className={styles.row}>
            <div className={styles.rowText}>
              <div className={styles.rowTitle}>Check spelling</div>
              <div className={styles.rowDesc}>
                Not in code, equations, addresses or search boxes.
              </div>
            </div>
            <button
              type="button"
              className={styles.toggle}
              role="switch"
              aria-checked={state.enabled}
              aria-label="Check spelling"
              data-testid="settings-spellcheck"
              onClick={() => change({ enabled: !state.enabled })}
            />
          </div>
          <div className={styles.block}>
            <div className={styles.rowTitle}>Languages</div>
            <ul className={own.list} data-testid="settings-spellcheck-languages">
              {state.languages.map((code) => {
                const status = state.enabled ? STATUS_TEXT[state.status[code] ?? 'loading'] : null;
                return (
                  <li
                    key={code}
                    className={own.item}
                    data-testid="settings-spellcheck-language"
                    data-code={code}
                    data-status={state.status[code] ?? 'loading'}
                  >
                    <span className={own.name}>{languageName(code)}</span>
                    {status && (
                      <span
                        className={
                          state.status[code] === 'unavailable' ? own.unavailable : own.status
                        }
                      >
                        {status}
                      </span>
                    )}
                    <IconButton
                      icon="x"
                      size="small"
                      label={`Remove ${languageName(code)}`}
                      data-testid="settings-spellcheck-remove-language"
                      disabled={state.languages.length === 1}
                      onClick={() =>
                        change({ languages: state.languages.filter((other) => other !== code) })
                      }
                    />
                  </li>
                );
              })}
            </ul>
            {state.languages.length < MAX_SPELLCHECK_LANGUAGES && (
              <select
                className={own.add}
                value=""
                aria-label="Add a language"
                data-testid="settings-spellcheck-add-language"
                onChange={(event) => {
                  const code = event.target.value;
                  if (code) change({ languages: [...state.languages, code] });
                }}
              >
                <option value="">Add a language…</option>
                {others.map(({ code, name }) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            )}
            {unavailable && state.enabled && (
              <p className={own.hint}>
                Windows has no spell checker for a language marked “Not installed”. Add the language
                in Windows Settings › Time &amp; language › Language &amp; region, then restart
                MyNote.
              </p>
            )}
          </div>
          <div className={styles.block}>
            <div className={styles.rowTitle}>Personal dictionary</div>
            {state.words.length === 0 ? (
              <p className={own.hint} data-testid="settings-spellcheck-no-words">
                Words you add with Add to dictionary in the right-click menu appear here.
              </p>
            ) : (
              <ul className={own.list} data-testid="settings-spellcheck-words">
                {state.words.map((word) => (
                  <li key={word} className={own.item} data-testid="settings-spellcheck-word">
                    <span className={own.name}>{word}</span>
                    <IconButton
                      icon="x"
                      size="small"
                      label={`Remove ${word}`}
                      data-testid="settings-spellcheck-remove-word"
                      onClick={() => removeWord(word)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
