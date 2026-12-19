// Settings › Translation (ARCHITECTURE.md §14.6, PLAN.md P15.2): translating selected text on or
// off, from and to which language, and plainly what is sent where. Per device; off by default, so
// nothing leaves the computer until the person turns it on.
import { useEffect, useState } from 'react';
import {
  TRANSLATION_LANGUAGES,
  type TranslationLanguage,
  type TranslationSettings,
} from '../../../shared/translation';
import { call, errorMessage, request } from '../../services/bridge';
import { Icon } from '../../ui/icon/Icon';
import styles from './SettingsDialog.module.css';

const names = new Intl.DisplayNames(['en'], { type: 'language' });

/** Chinese is offered twice; its names say which script. */
const OWN_NAMES: Partial<Record<TranslationLanguage, string>> = {
  'zh-CN': 'Chinese (Simplified)',
  'zh-TW': 'Chinese (Traditional)',
};

export function translationLanguageName(code: TranslationLanguage): string {
  const own = OWN_NAMES[code];
  if (own) return own;
  try {
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

const LANGUAGES = TRANSLATION_LANGUAGES.map((code) => ({
  code,
  name: translationLanguageName(code),
})).sort((a, b) => a.name.localeCompare(b.name));

export function TranslationPane() {
  const [settings, setSettings] = useState<TranslationSettings | null>(null);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    call('translation.get', {}).then(
      (value) => {
        if (live) setSettings(value);
      },
      (failure: unknown) => {
        if (live) setError(errorMessage(failure));
      },
    );
    void request('lock.status', {}).then((result) => {
      if (live && result.ok) setLocked(result.value.enabled);
    });
    return () => {
      live = false;
    };
  }, []);

  const change = (payload: Partial<TranslationSettings>) => {
    if (settings) setSettings({ ...settings, ...payload });
    call('translation.set', payload).then(setSettings, (failure: unknown) =>
      setError(errorMessage(failure)),
    );
  };

  return (
    <div className={styles.pane} data-testid="settings-translation-pane">
      <h3 className={styles.title}>Translation</h3>
      <p className={styles.intro}>This computer only. Off until you turn it on.</p>
      {error && (
        <div className={`${styles.callout} ${styles.calloutDanger}`} role="alert">
          <Icon name="warn" size={15} />
          {error}
        </div>
      )}
      {settings && (
        <>
          <div className={styles.group}>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <div className={styles.rowTitle}>Translate selected text</div>
                <div className={styles.rowDesc}>
                  Ctrl+Shift+X, or Translate in the right-click menu.
                </div>
              </div>
              <button
                type="button"
                className={styles.toggle}
                role="switch"
                aria-checked={settings.enabled}
                aria-label="Translate selected text"
                data-testid="settings-translation"
                onClick={() => change({ enabled: !settings.enabled })}
              />
            </div>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <div className={styles.rowTitle}>From</div>
              </div>
              <select
                value={settings.from}
                aria-label="Translate from"
                data-testid="settings-translation-from"
                onChange={(event) =>
                  change({ from: event.target.value as TranslationSettings['from'] })
                }
              >
                <option value="auto">Detect language</option>
                {LANGUAGES.map(({ code, name }) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <div className={styles.rowTitle}>To</div>
              </div>
              <select
                value={settings.to}
                aria-label="Translate to"
                data-testid="settings-translation-to"
                onChange={(event) => change({ to: event.target.value as TranslationLanguage })}
              >
                {LANGUAGES.map(({ code, name }) => (
                  <option key={code} value={code}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <div className={styles.rowTitle}>Service</div>
                <div className={styles.rowDesc}>
                  Google Translate&apos;s public web address, with no key or account. It is
                  unofficial: Google may limit or change it at any time.
                </div>
              </div>
              <span data-testid="settings-translation-service">Google Translate</span>
            </div>
          </div>
          <p className={styles.note} data-testid="settings-translation-sent">
            <span>
              <b>What is sent:</b> only the text you selected, only when you ask, over https to
              translate.googleapis.com, without cookies. Never the page, never while you type.
            </span>
          </p>
          {locked && (
            <div className={styles.callout} data-testid="settings-translation-locked">
              <Icon name="lock" size={15} />
              This workspace has the password lock on. Text you translate leaves this computer and
              is not encrypted at Google&apos;s end.
            </div>
          )}
        </>
      )}
    </div>
  );
}
