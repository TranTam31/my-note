// Light / Dark / System, at the foot of the sidebar (design/ui-prototype.html).
import type { ThemeChoice } from '../../../shared/bridge';
import { setTheme, useTheme } from '../../services/theme';
import { Icon } from '../../ui/icon/Icon';
import type { IconName } from '../../ui/icon/icons';
import styles from './ThemeSwitch.module.css';

const OPTIONS: { theme: ThemeChoice; label: string; icon: IconName }[] = [
  { theme: 'light', label: 'Light', icon: 'sun' },
  { theme: 'dark', label: 'Dark', icon: 'moon' },
  { theme: 'system', label: 'System', icon: 'monitor' },
];

export function ThemeSwitch() {
  const current = useTheme();
  return (
    <div className={styles.row}>
      <span className={styles.label}>Theme</span>
      <div className={styles.switch} role="group" aria-label="Theme" data-testid="theme-switch">
        {OPTIONS.map(({ theme, label, icon }) => (
          <button
            key={theme}
            type="button"
            title={label}
            aria-label={label}
            aria-pressed={current === theme}
            data-testid={`theme-${theme}`}
            onClick={() => void setTheme(theme)}
          >
            <Icon name={icon} size={13} />
          </button>
        ))}
      </div>
    </div>
  );
}
