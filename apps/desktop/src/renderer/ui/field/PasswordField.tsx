// A password field with a show/hide button, and the strength meter shown under new passwords
// (design/ui-prototype.html). Caps Lock is reported so the form can say so.
import { useState, type InputHTMLAttributes } from 'react';
import { IconButton } from '../button/IconButton';
import styles from './Field.module.css';
import { passwordStrength } from './strength';

export interface PasswordFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'onChange' | 'value'
> {
  value: string;
  onChange(value: string): void;
  invalid?: boolean;
  /** Called with the Caps Lock state as keys are pressed. */
  onCapsLock?(on: boolean): void;
  testId?: string;
}

export function PasswordField({
  value,
  onChange,
  invalid = false,
  onCapsLock,
  testId,
  className,
  ...rest
}: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  return (
    <div className={[styles.field, invalid ? styles.invalid : '', className ?? ''].join(' ')}>
      <input
        {...rest}
        className={styles.input}
        type={shown ? 'text' : 'password'}
        value={value}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        onChange={(event) => onChange(event.target.value)}
        onKeyUp={(event) => onCapsLock?.(event.getModifierState('CapsLock'))}
      />
      <IconButton
        icon={shown ? 'eye-off' : 'eye'}
        label={shown ? 'Hide password' : 'Show password'}
        className={styles.reveal}
        tabIndex={-1}
        onClick={() => setShown((s) => !s)}
      />
    </div>
  );
}

export function StrengthMeter({ password, testId }: { password: string; testId?: string }) {
  const { level, label } = passwordStrength(password);
  return (
    <div className={styles.meter} data-level={level} data-testid={testId} aria-live="polite">
      <b />
      <b />
      <b />
      <span>{label}</span>
    </div>
  );
}
