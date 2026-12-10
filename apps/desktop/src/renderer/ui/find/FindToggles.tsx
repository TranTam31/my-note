// The toggles of find and search (PLAN.md P13.5b), as in VS Code: "Aa" Match case, "ab" Match
// whole word, "ă" Match accents. One setting for this device (services/find.ts); Alt+C, Alt+W and
// Alt+A toggle them from the box they sit in. They never take the focus from that box.
import type { ReactNode } from 'react';
import type { FindOptions } from '../../../shared/bridge';
import type { FindOption } from './find-options';
import styles from './FindToggles.module.css';

const TOGGLES: { option: FindOption; label: string; key: string; face: ReactNode }[] = [
  { option: 'matchCase', label: 'Match case', key: 'Alt+C', face: 'Aa' },
  { option: 'wholeWord', label: 'Match whole word', key: 'Alt+W', face: <u>ab</u> },
  { option: 'matchAccents', label: 'Match accents', key: 'Alt+A', face: 'ă' },
];

export interface FindTogglesProps {
  options: FindOptions;
  onToggle(option: FindOption): void;
  /** Toggles that cannot apply here, with the reason shown as their tooltip. */
  unavailable?: Partial<Record<FindOption, string>>;
}

export function FindToggles({ options, onToggle, unavailable = {} }: FindTogglesProps) {
  return (
    <div className={styles.toggles} role="group" aria-label="Find options">
      {TOGGLES.map(({ option, label, key, face }) => {
        const reason = unavailable[option];
        return (
          <button
            key={option}
            type="button"
            className={styles.toggle}
            aria-label={label}
            aria-pressed={options[option] && !reason}
            title={reason ? `${label}: ${reason}` : `${label} (${key})`}
            disabled={reason !== undefined}
            data-testid={`find-option-${option}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onToggle(option)}
          >
            {face}
          </button>
        );
      })}
    </div>
  );
}
