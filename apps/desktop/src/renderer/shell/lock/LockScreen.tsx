// The password screen (ARCHITECTURE.md §4.3, design/ui-prototype.html): the app mark, the
// workspace picker, the password field and Unlock, and the recovery key for a forgotten password,
// after which a new password is chosen. Nothing of the notes is loaded until it unlocks.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { LockStatus, WorkspaceList } from '../../../shared/bridge';
import { switchWorkspace } from '../../dialogs/import-report/archive';
import { call, errorMessage, request } from '../../services/bridge';
import { MIN_PASSWORD_LENGTH } from '../../services/lock';
import { formatRecoveryKey, isCompleteRecoveryKey } from '../../services/recovery-key';
import { notify } from '../../services/notices';
import fieldStyles from '../../ui/field/Field.module.css';
import { PasswordField, StrengthMeter } from '../../ui/field/PasswordField';
import { Icon } from '../../ui/icon/Icon';
import { Menu, type MenuItem } from '../../ui/menu/Menu';
import styles from './LockScreen.module.css';

type Mode = 'password' | 'recovery' | 'reset';

interface Message {
  text: string;
  error: boolean;
}

const NONE: Message = { text: '', error: false };

export function LockScreen({
  status: initial,
  onUnlocked,
}: {
  status: LockStatus;
  onUnlocked(): void;
}) {
  const [status, setStatus] = useState(initial);
  const [mode, setMode] = useState<Mode>('password');
  const [password, setPassword] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState<Message>(NONE);
  const [invalid, setInvalid] = useState<'password' | 'key' | 'next' | 'repeat' | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [waitUntil, setWaitUntil] = useState(() => Date.now() + initial.waitMs);
  const [shake, setShake] = useState(0);
  const [list, setList] = useState<WorkspaceList | null>(null);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    call('workspace.list', {})
      .then((value) => !cancelled && setList(value))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // The countdown after several wrong passwords.
  const waiting = waitUntil > now;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [waiting]);

  useEffect(() => {
    const first = card.current?.querySelector<HTMLInputElement>('input');
    first?.focus();
  }, [mode]);

  // A refused try shakes the card; the class is taken off and put back to play it again.
  useEffect(() => {
    const element = card.current;
    if (!element || shake === 0) return;
    element.classList.remove(styles.shake!);
    void element.offsetWidth;
    element.classList.add(styles.shake!);
    element.querySelector<HTMLInputElement>('input[aria-invalid]')?.select();
  }, [shake]);

  const refused = (field: typeof invalid, text: string) => {
    setInvalid(field);
    setMessage({ text, error: true });
    setShake((n) => n + 1);
  };

  const refreshStatus = async () => {
    const result = await request('lock.status', {});
    if (!result.ok) return null;
    setStatus(result.value);
    setNow(Date.now());
    setWaitUntil(Date.now() + result.value.waitMs);
    return result.value;
  };

  const submitPassword = async () => {
    if (!password || waiting) return;
    const result = await request('lock.unlock', { password });
    if (result.ok) return onUnlocked();
    const fresh = await refreshStatus();
    if (result.error.code === 'wrong-password') {
      const tries = fresh?.failedAttempts ?? 0;
      refused(
        'password',
        tries >= 3
          ? `That password is not right. ${tries} wrong tries in a row.`
          : 'That password is not right.',
      );
    } else if (result.error.code !== 'wait') {
      refused('password', result.error.message);
    }
  };

  const submitKey = async () => {
    if (waiting) return;
    if (!isCompleteRecoveryKey(recoveryKey)) {
      refused('key', 'The recovery key has 24 characters.');
      return;
    }
    const result = await request('lock.unlock', { recoveryKey });
    if (!result.ok) {
      await refreshStatus();
      refused('key', result.error.message);
      return;
    }
    // Unlocked; the old password stays until a new one is chosen here.
    setMessage(NONE);
    setInvalid(null);
    setMode('reset');
  };

  const submitReset = async () => {
    if ([...next].length < MIN_PASSWORD_LENGTH) {
      refused('next', `Use at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (next !== repeat) {
      refused('repeat', 'The two passwords are not the same.');
      return;
    }
    try {
      await call('lock.changePassword', { current: { recoveryKey }, next });
    } catch (error) {
      refused('next', errorMessage(error));
      return;
    }
    setRecoveryKey('');
    onUnlocked();
    notify({ message: 'Password changed. Use the new password from now on.' }, 8_000);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const run =
      mode === 'password' ? submitPassword : mode === 'recovery' ? submitKey : submitReset;
    void run().finally(() => setBusy(false));
  };

  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setInvalid(null);
    if (message.error) setMessage(NONE);
  };

  const showMode = (value: Mode) => {
    setMode(value);
    setMessage(NONE);
    setInvalid(null);
  };

  const workspaces = (): MenuItem[] => {
    const items: MenuItem[] = [
      {
        label: status.workspaceName,
        icon: 'tick',
        disabled: true,
        run: () => undefined,
      },
    ];
    for (const [index, other] of (list?.others ?? []).entries()) {
      items.push({
        label: `${other.isDefault ? `${other.name} (default)` : other.name}${other.locked ? '' : ' (no password)'}`,
        icon: other.locked ? 'lock' : 'db',
        separated: index === 0,
        run: () => switchWorkspace(other.token),
      });
    }
    if (!list || list.others.length === 0) {
      items.push({
        label: 'No other workspaces yet',
        disabled: true,
        separated: true,
        run: () => undefined,
      });
    }
    return items;
  };

  const seconds = Math.ceil((waitUntil - now) / 1000);
  const heading =
    mode === 'recovery'
      ? {
          title: 'Use your recovery key',
          sub: 'The 24-character key you saved when you turned the lock on.',
        }
      : mode === 'reset'
        ? {
            title: 'Choose a new password',
            sub: 'Your recovery key stays the same and keeps working.',
          }
        : null;

  return (
    <div className={styles.lock} data-testid="lock-screen">
      <div ref={card} className={styles.card} role="dialog" aria-label="MyNote is locked">
        <div className={styles.mark} aria-hidden="true">
          <Icon name="lock" size={26} />
        </div>
        {heading && (
          <>
            <h1 className={styles.title}>{heading.title}</h1>
            <p className={styles.sub}>{heading.sub}</p>
          </>
        )}
        {mode !== 'reset' && (
          <Menu
            label="Choose a workspace"
            testId="lock-workspace"
            className={styles.workspace}
            items={workspaces}
          >
            <span className={styles.avatar} aria-hidden="true">
              {status.workspaceName.slice(0, 1).toUpperCase() || 'M'}
            </span>
            <span className={styles.workspaceName}>{status.workspaceName}</span>
            <span className={styles.badge}>
              <Icon name="lock" size={13} />
            </span>
            <span className={styles.badge}>
              <Icon name="chev-down" size={14} />
            </span>
          </Menu>
        )}
        <form className={styles.form} onSubmit={submit}>
          {mode === 'password' && (
            <PasswordField
              value={password}
              onChange={edit(setPassword)}
              placeholder="Password"
              aria-label="Password"
              invalid={invalid === 'password'}
              testId="lock-password"
              onCapsLock={(on) => {
                if (!message.error)
                  setMessage(on ? { text: 'Caps Lock is on.', error: false } : NONE);
              }}
            />
          )}
          {mode === 'recovery' && (
            <div
              className={[fieldStyles.field, invalid === 'key' ? fieldStyles.invalid : ''].join(
                ' ',
              )}
            >
              <input
                className={[fieldStyles.input, fieldStyles.mono].join(' ')}
                value={recoveryKey}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                aria-label="Recovery key"
                aria-invalid={invalid === 'key' || undefined}
                autoComplete="off"
                spellCheck={false}
                maxLength={29}
                data-testid="lock-recovery-key"
                onChange={(event) => edit(setRecoveryKey)(formatRecoveryKey(event.target.value))}
              />
            </div>
          )}
          {mode === 'reset' && (
            <>
              <PasswordField
                value={next}
                onChange={edit(setNext)}
                placeholder="New password"
                aria-label="New password"
                invalid={invalid === 'next'}
                testId="lock-new-password"
              />
              <PasswordField
                value={repeat}
                onChange={edit(setRepeat)}
                placeholder="Repeat the new password"
                aria-label="Repeat the new password"
                invalid={invalid === 'repeat'}
                testId="lock-repeat-password"
              />
              <StrengthMeter password={next} />
            </>
          )}
          <div
            className={[fieldStyles.message, message.error ? fieldStyles.error : ''].join(' ')}
            role={message.error ? 'alert' : undefined}
            data-testid="lock-message"
          >
            {message.text}
          </div>
          <button
            className={styles.primary}
            type="submit"
            disabled={busy || (mode !== 'reset' && waiting)}
            data-testid="lock-submit"
          >
            {mode !== 'reset' && waiting
              ? `Try again in ${seconds} s`
              : mode === 'password'
                ? 'Unlock'
                : mode === 'recovery'
                  ? 'Continue'
                  : 'Save and unlock'}
          </button>
        </form>
        {mode === 'password' && (
          <button
            type="button"
            className={styles.link}
            data-testid="lock-use-recovery"
            onClick={() => showMode('recovery')}
          >
            Forgot your password? Use your recovery key
          </button>
        )}
        {mode === 'recovery' && (
          <button type="button" className={styles.link} onClick={() => showMode('password')}>
            Back to password
          </button>
        )}
      </div>
    </div>
  );
}
