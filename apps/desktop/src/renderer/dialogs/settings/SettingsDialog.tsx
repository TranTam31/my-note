// Settings (design/ui-prototype.html): one dialog for every setting, sections on the left.
// Appearance holds the theme; Shortcuts the app-wide keys (§9.5); Spellcheck its setting, languages and personal dictionary (PLAN.md
// P13.6); Translation turns translating selected text on and picks its languages (ARCHITECTURE.md
// §14.6); Password lock turns encryption on and off (ARCHITECTURE.md §4.3).
// While the workspace is being encrypted or decrypted the dialog cannot be closed.
import { useState } from 'react';
import type { ThemeChoice } from '../../../shared/bridge';
import { setTheme, useTheme } from '../../services/theme';
import { Dialog } from '../../ui/dialog/Dialog';
import { IconButton } from '../../ui/button/IconButton';
import { Icon } from '../../ui/icon/Icon';
import type { IconName } from '../../ui/icon/icons';
import { LockPane } from './LockPane';
import { ShortcutsPane } from './ShortcutsPane';
import { SpellcheckPane } from './SpellcheckPane';
import { TranslationPane } from './TranslationPane';
import { closeSettings, showSection, useSettings, type SettingsSection } from './settings';
import styles from './SettingsDialog.module.css';

const SECTIONS: { id: SettingsSection; label: string; icon: IconName }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'keyboard' },
  { id: 'spellcheck', label: 'Spellcheck', icon: 'text' },
  { id: 'translation', label: 'Translation', icon: 'translate' },
  { id: 'lock', label: 'Password lock', icon: 'lock' },
];

const THEMES: { theme: ThemeChoice; label: string }[] = [
  { theme: 'light', label: 'Light' },
  { theme: 'dark', label: 'Dark' },
  { theme: 'system', label: 'Match Windows' },
];

function Appearance() {
  const current = useTheme();
  return (
    <div className={styles.pane}>
      <h3 className={styles.title}>Appearance</h3>
      <p className={styles.intro}>How MyNote looks on this computer.</p>
      <div className={styles.group}>
        <div className={styles.block}>
          <div className={styles.rowTitle}>Theme</div>
          <div className={styles.themes} role="group" aria-label="Theme">
            {THEMES.map(({ theme, label }) => (
              <button
                key={theme}
                type="button"
                aria-pressed={current === theme}
                data-testid={`settings-theme-${theme}`}
                onClick={() => void setTheme(theme)}
              >
                <span className={`${styles.swatch} ${styles[theme]}`} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsDialog() {
  const section = useSettings();
  const [busy, setBusy] = useState(false);
  if (section === null) return null;
  const close = () => {
    if (!busy) closeSettings();
  };
  return (
    <Dialog label="Settings" onClose={close} testId="settings" width={780}>
      <div className={styles.layout}>
        <nav className={styles.nav} aria-label="Settings sections">
          <h2>Settings</h2>
          {SECTIONS.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? 'page' : undefined}
              data-testid={`settings-section-${id}`}
              disabled={busy}
              onClick={() => showSection(id)}
            >
              <Icon name={icon} size={15} />
              {label}
            </button>
          ))}
        </nav>
        <div className={styles.main}>
          {!busy && (
            <IconButton
              icon="x"
              label="Close settings"
              title="Close (Esc)"
              className={styles.close}
              onClick={close}
            />
          )}
          {section === 'appearance' && <Appearance />}
          {section === 'shortcuts' && <ShortcutsPane />}
          {section === 'spellcheck' && <SpellcheckPane />}
          {section === 'translation' && <TranslationPane />}
          {section === 'lock' && <LockPane onBusy={setBusy} />}
        </div>
      </div>
    </Dialog>
  );
}
