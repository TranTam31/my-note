// Settings → Password lock (ARCHITECTURE.md §4.3, design/ui-prototype.html). Off: what turning it
// on does. Turning on: a password, then the recovery key, shown once and confirmed, then the
// encryption with its progress. On: locking after inactivity and on sleep, Lock now, change the
// password, a new recovery key, and turning it off (with the password and a warning).
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { LOCK_IDLE_CHOICES, type LockProgress, type LockStatus } from '../../../shared/bridge';
import { bridge, call, errorMessage, request } from '../../services/bridge';
import { lockNow, MIN_PASSWORD_LENGTH } from '../../services/lock';
import { useShortcutLabel } from '../../services/shortcuts';
import { normalizeRecoveryKey } from '../../services/recovery-key';
import { notify } from '../../services/notices';
import { Button } from '../../ui/button/Button';
import fieldStyles from '../../ui/field/Field.module.css';
import { PasswordField, StrengthMeter } from '../../ui/field/PasswordField';
import { Icon } from '../../ui/icon/Icon';
import styles from './SettingsDialog.module.css';

type Flow =
  | { kind: 'create1' }
  | { kind: 'create2'; password: string; recoveryKey: string }
  | { kind: 'progress'; on: boolean }
  | { kind: 'change' }
  | { kind: 'newkey1' }
  | { kind: 'newkey2'; password: string; recoveryKey: string }
  | { kind: 'off' };

const CREATE_STEPS = ['Password', 'Recovery key', 'Encrypt'];

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function Steps({ current }: { current: number }) {
  return (
    <div className={styles.steps}>
      {CREATE_STEPS.map((label, index) => (
        <span key={label} className={styles.stepWrap}>
          {index > 0 && <span className={styles.bar} />}
          <span
            className={
              index + 1 < current ? styles.done : index + 1 === current ? styles.cur : undefined
            }
          >
            <i>{index + 1 < current ? '✓' : index + 1}</i>
            {label}
          </span>
        </span>
      ))}
    </div>
  );
}

function Message({ text, error, testId }: { text: string; error?: boolean; testId?: string }) {
  return (
    <div
      className={[fieldStyles.message, error ? fieldStyles.error : ''].join(' ')}
      role={error ? 'alert' : undefined}
      data-testid={testId}
    >
      {text}
    </div>
  );
}

function Labelled({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label className={fieldStyles.label} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

/** A new password typed twice, with the strength meter and what is still wrong with it. */
function useNewPassword() {
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const long = [...next].length >= MIN_PASSWORD_LENGTH;
  const hint =
    next && !long
      ? `Use at least ${MIN_PASSWORD_LENGTH} characters.`
      : repeat && next !== repeat
        ? 'The two passwords are not the same yet.'
        : '';
  return { next, setNext, repeat, setRepeat, valid: long && next === repeat, hint };
}

function NewPasswordFields({ state }: { state: ReturnType<typeof useNewPassword> }) {
  return (
    <>
      <Labelled label="New password" htmlFor="new-password">
        <PasswordField
          id="new-password"
          value={state.next}
          onChange={state.setNext}
          placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
          testId="settings-new-password"
        />
      </Labelled>
      <StrengthMeter password={state.next} />
      <Labelled label="Repeat the password" htmlFor="repeat-password">
        <PasswordField
          id="repeat-password"
          value={state.repeat}
          onChange={state.setRepeat}
          testId="settings-repeat-password"
        />
      </Labelled>
    </>
  );
}

/** The recovery key, shown once: copy or save it, then confirm it was kept. */
function KeyStep({
  recoveryKey,
  submitLabel,
  backLabel,
  onBack,
  onConfirm,
}: {
  recoveryKey: string;
  submitLabel: string;
  backLabel: string;
  onBack(): void;
  onConfirm(): void;
}) {
  const [saved, setSaved] = useState(false);
  const [check, setCheck] = useState('');
  const lastGroup = normalizeRecoveryKey(recoveryKey).slice(-4);
  const ok = saved && check === lastGroup;
  const copy = () => {
    navigator.clipboard
      .writeText(recoveryKey)
      .then(() =>
        notify({
          message: 'Recovery key copied. Paste it somewhere safe, then clear the clipboard.',
        }),
      )
      .catch(() => notify({ message: 'The key could not be copied.', tone: 'error' }));
  };
  const save = () => {
    call('lock.saveRecoveryKey', { recoveryKey })
      .then((result) => {
        if (result.saved) notify({ message: 'Recovery key saved.' });
      })
      .catch((error: unknown) =>
        notify({ message: `The key could not be saved: ${errorMessage(error)}`, tone: 'error' }),
      );
  };
  return (
    <form
      className={styles.flow}
      onSubmit={(event) => {
        event.preventDefault();
        if (ok) onConfirm();
      }}
    >
      <p className={styles.intro} style={{ margin: 0 }}>
        If you forget your password, this key is the only way to open your notes. It is shown only
        now.
      </p>
      <div className={styles.recoveryKey} data-testid="settings-recovery-key">
        {recoveryKey}
      </div>
      <div className={styles.keyActions}>
        <Button icon="copy" onClick={copy}>
          Copy
        </Button>
        <Button icon="download" onClick={save}>
          Save as a text file
        </Button>
      </div>
      <label className={styles.checkRow}>
        <input
          type="checkbox"
          checked={saved}
          data-testid="settings-key-saved"
          onChange={(event) => setSaved(event.target.checked)}
        />
        I have saved the key somewhere safe, not only on this computer.
      </label>
      <Labelled label="Type the last group of the key to confirm" htmlFor="key-check">
        <div className={fieldStyles.field} style={{ width: 120 }}>
          <input
            id="key-check"
            className={[fieldStyles.input, fieldStyles.mono].join(' ')}
            style={{ paddingRight: 11 }}
            value={check}
            maxLength={4}
            placeholder="XXXX"
            autoComplete="off"
            spellCheck={false}
            data-testid="settings-key-check"
            onChange={(event) => setCheck(normalizeRecoveryKey(event.target.value).slice(0, 4))}
          />
        </div>
      </Labelled>
      <div className={styles.actions}>
        <Button onClick={onBack}>{backLabel}</Button>
        <Button variant="primary" type="submit" disabled={!ok} data-testid="settings-key-confirm">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

const STEP_TEXT = {
  on: {
    files: 'Encrypting stored files',
    database: 'Encrypting the database and search index',
    check: 'Checking it opens with the key',
    cleanup: 'Removing the unencrypted copies',
  },
  off: {
    files: 'Decrypting stored files',
    database: 'Decrypting the database and search index',
    check: 'Checking the decrypted copy',
    cleanup: 'Removing the encrypted copies',
  },
} as const;

/** Share of the bar each step fills: files take most of the time. */
const STEP_RANGE: Record<LockProgress['step'], [number, number]> = {
  files: [0, 70],
  database: [70, 85],
  check: [85, 95],
  cleanup: [95, 100],
};

function ProgressView({ on, progress }: { on: boolean; progress: LockProgress | null }) {
  const [from, to] = progress ? STEP_RANGE[progress.step] : [0, 0];
  const fraction = progress && progress.total > 0 ? progress.done / progress.total : 0;
  const percent = Math.round(from + (to - from) * fraction);
  const text = progress
    ? progress.step === 'files' && progress.total > 0
      ? `${STEP_TEXT[on ? 'on' : 'off'].files} (${progress.done} of ${progress.total})`
      : STEP_TEXT[on ? 'on' : 'off'][progress.step]
    : 'Starting…';
  return (
    <div className={styles.flow} data-testid="settings-lock-progress">
      <div className={styles.rowTitle} style={{ fontWeight: 600 }}>
        {on ? 'Encrypting your workspace…' : 'Decrypting your workspace…'}
      </div>
      <div className={styles.progress}>
        <b style={{ width: `${percent}%` }} />
      </div>
      <div className={styles.progressText}>
        <span>{text}</span>
        <span>{percent}%</span>
      </div>
      <p className={styles.note} style={{ marginTop: 4 }}>
        <Icon name="shield" size={13} /> Keep MyNote open. Nothing is removed until every file is{' '}
        {on ? 'encrypted' : 'decrypted'} and checked.
      </p>
    </div>
  );
}

/** One form that asks for the current password, for the flows that need only that. */
function CurrentPasswordForm({
  title,
  intro,
  warning,
  submitLabel,
  danger = false,
  onSubmit,
  onCancel,
}: {
  title: string;
  intro?: string;
  warning?: string;
  submitLabel: string;
  danger?: boolean;
  onSubmit(password: string): Promise<string | null>;
  onCancel(): void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    void onSubmit(password)
      .then((refused) => setError(refused ?? ''))
      .finally(() => setBusy(false));
  };
  return (
    <form className={styles.flow} onSubmit={submit}>
      <div className={styles.rowTitle} style={{ fontWeight: 600 }}>
        {title}
      </div>
      {intro && (
        <p className={styles.intro} style={{ margin: 0 }}>
          {intro}
        </p>
      )}
      {warning && (
        <div className={`${styles.callout} ${styles.calloutDanger}`}>
          <Icon name="warn" size={15} />
          <span>{warning}</span>
        </div>
      )}
      <Labelled label={danger ? 'Password' : 'Current password'} htmlFor="current-password">
        <PasswordField
          id="current-password"
          value={password}
          onChange={(value) => {
            setPassword(value);
            setError('');
          }}
          invalid={error !== ''}
          testId="settings-current-password"
          autoFocus
        />
      </Labelled>
      <Message text={error} error testId="settings-flow-message" />
      <div className={styles.actions}>
        <Button onClick={onCancel}>Cancel</Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          type="submit"
          disabled={!password || busy}
          data-testid="settings-flow-submit"
        >
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export function LockPane({ onBusy }: { onBusy(busy: boolean): void }) {
  const [status, setStatus] = useState<LockStatus | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [progress, setProgress] = useState<LockProgress | null>(null);
  const create = useNewPassword();
  const change = useNewPassword();
  const [current, setCurrent] = useState('');
  const [changeError, setChangeError] = useState('');

  const refresh = useCallback(() => {
    void request('lock.status', {}).then((result) => {
      if (result.ok) setStatus(result.value);
    });
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    bridge?.onLockProgress(setProgress);
  }, []);

  const busy = flow?.kind === 'progress';
  useEffect(() => onBusy(busy), [busy, onBusy]);

  const cancel = () => setFlow(null);

  const turnOn = async (password: string, recoveryKey: string) => {
    setProgress(null);
    setFlow({ kind: 'progress', on: true });
    try {
      const result = await call('lock.enable', { password, recoveryKey });
      notify(
        {
          message:
            'Password lock is on. MyNote will ask for the password next time it starts.' +
            (result.skippedFiles > 0
              ? ` ${plural(result.skippedFiles, 'stored file')} could not be found, so ${result.skippedFiles === 1 ? 'it was' : 'they were'} left as ${result.skippedFiles === 1 ? 'it was' : 'they were'}.`
              : ''),
        },
        10_000,
      );
      setFlow(null);
    } catch (error) {
      notify(
        { message: `The lock could not be turned on: ${errorMessage(error)}`, tone: 'error' },
        15_000,
      );
      setFlow({ kind: 'create1' });
    }
    refresh();
  };

  const turnOff = async (password: string): Promise<string | null> => {
    const checked = await request('lock.checkPassword', { password });
    if (!checked.ok) return checked.error.message;
    if (!checked.value.ok) return 'That password is not right.';
    setProgress(null);
    setFlow({ kind: 'progress', on: false });
    try {
      await call('lock.disable', { password });
      notify({ message: 'Password lock is off. The workspace is stored unencrypted.' }, 10_000);
      setFlow(null);
    } catch (error) {
      notify(
        { message: `The lock could not be turned off: ${errorMessage(error)}`, tone: 'error' },
        15_000,
      );
      setFlow(null);
    }
    refresh();
    return null;
  };

  const newKey = async (password: string): Promise<string | null> => {
    const checked = await request('lock.checkPassword', { password });
    if (!checked.ok) return checked.error.message;
    if (!checked.value.ok) return 'That password is not right.';
    const { recoveryKey } = await call('lock.newRecoveryKey', {});
    setFlow({ kind: 'newkey2', password, recoveryKey });
    return null;
  };

  const submitChange = (event: FormEvent) => {
    event.preventDefault();
    if (!current || !change.valid) return;
    void request('lock.changePassword', { current: { password: current }, next: change.next }).then(
      (result) => {
        if (!result.ok) {
          setChangeError(
            result.error.code === 'wrong-password'
              ? 'That password is not right.'
              : result.error.message,
          );
          return;
        }
        setCurrent('');
        change.setNext('');
        change.setRepeat('');
        setFlow(null);
        notify({ message: 'Password changed. The old password no longer opens this workspace.' });
      },
    );
  };

  const head = (
    <>
      <h3 className={styles.title}>Password lock</h3>
      <p className={styles.intro}>
        Keeps your notes unreadable without your password: in MyNote, in the database file and in
        backups.
      </p>
    </>
  );

  if (!status) return <div className={styles.pane}>{head}</div>;

  let body: ReactNode;
  switch (flow?.kind) {
    case 'create1':
      body = (
        <>
          <Steps current={1} />
          <form
            className={styles.flow}
            onSubmit={(event) => {
              event.preventDefault();
              if (!create.valid) return;
              void call('lock.newRecoveryKey', {}).then(({ recoveryKey }) =>
                setFlow({ kind: 'create2', password: create.next, recoveryKey }),
              );
            }}
          >
            <div className={styles.callout}>
              <Icon name="warn" size={15} />
              <span>
                If you forget the password and lose the recovery key, nobody can open these notes
                again, not even with help.
              </span>
            </div>
            <NewPasswordFields state={create} />
            <Message text={create.hint} />
            <div className={styles.actions}>
              <Button onClick={cancel}>Cancel</Button>
              <Button
                variant="primary"
                type="submit"
                disabled={!create.valid}
                data-testid="settings-flow-submit"
              >
                Continue
              </Button>
            </div>
          </form>
        </>
      );
      break;
    case 'create2': {
      const { password, recoveryKey } = flow;
      body = (
        <>
          <Steps current={2} />
          <KeyStep
            recoveryKey={recoveryKey}
            submitLabel="Turn on password lock"
            backLabel="Back"
            onBack={() => setFlow({ kind: 'create1' })}
            onConfirm={() => void turnOn(password, recoveryKey)}
          />
        </>
      );
      break;
    }
    case 'progress':
      body = (
        <>
          {flow.on && <Steps current={3} />}
          <ProgressView on={flow.on} progress={progress} />
        </>
      );
      break;
    case 'change':
      body = (
        <form className={styles.flow} onSubmit={submitChange}>
          <div className={styles.rowTitle} style={{ fontWeight: 600 }}>
            Change password
          </div>
          <Labelled label="Current password" htmlFor="current-password">
            <PasswordField
              id="current-password"
              value={current}
              onChange={(value) => {
                setCurrent(value);
                setChangeError('');
              }}
              invalid={changeError !== ''}
              testId="settings-current-password"
              autoFocus
            />
          </Labelled>
          <NewPasswordFields state={change} />
          <Message
            text={
              changeError || change.hint || 'Takes effect at once. Your recovery key keeps working.'
            }
            error={changeError !== ''}
            testId="settings-flow-message"
          />
          <div className={styles.actions}>
            <Button onClick={cancel}>Cancel</Button>
            <Button
              variant="primary"
              type="submit"
              disabled={!current || !change.valid}
              data-testid="settings-flow-submit"
            >
              Change password
            </Button>
          </div>
        </form>
      );
      break;
    case 'newkey1':
      body = (
        <CurrentPasswordForm
          title="New recovery key"
          intro="The old key stops working as soon as you confirm the new one."
          submitLabel="Make a new key"
          onSubmit={newKey}
          onCancel={cancel}
        />
      );
      break;
    case 'newkey2': {
      const { password, recoveryKey } = flow;
      body = (
        <>
          <div className={styles.rowTitle} style={{ fontWeight: 600, marginBottom: 12 }}>
            Your new recovery key
          </div>
          <KeyStep
            recoveryKey={recoveryKey}
            submitLabel="Use this key"
            backLabel="Cancel"
            onBack={cancel}
            onConfirm={() =>
              void call('lock.setRecoveryKey', { password, recoveryKey })
                .then(() => {
                  setFlow(null);
                  notify({ message: 'New recovery key in use. The old key no longer works.' });
                })
                .catch((error: unknown) =>
                  notify({ message: errorMessage(error), tone: 'error' }, 12_000),
                )
            }
          />
        </>
      );
      break;
    }
    case 'off':
      body = (
        <CurrentPasswordForm
          title="Turn off password lock"
          warning="Your notes and stored files will be kept unencrypted. Anyone who can use this computer account can read them, and so can backups made from now on. Backups made while the lock was on stay encrypted."
          submitLabel="Turn off and decrypt"
          danger
          onSubmit={turnOff}
          onCancel={cancel}
        />
      );
      break;
    default:
      body = status.enabled ? (
        <EnabledView
          status={status}
          onChange={() => setFlow({ kind: 'change' })}
          onNewKey={() => setFlow({ kind: 'newkey1' })}
          onTurnOff={() => setFlow({ kind: 'off' })}
          onSettings={refresh}
        />
      ) : (
        <>
          <div className={`${styles.status} ${styles.statusOff}`} data-testid="settings-lock-off">
            <div className={styles.statusIcon}>
              <Icon name="lock" size={17} />
            </div>
            <div>
              <div className={styles.statusTitle}>Password lock is off</div>
              <div className={styles.statusDesc}>
                Anyone who can use this Windows account can open MyNote and read the workspace
                folder.
              </div>
            </div>
            <Button
              variant="primary"
              data-testid="settings-turn-on"
              onClick={() => {
                create.setNext('');
                create.setRepeat('');
                setFlow({ kind: 'create1' });
              }}
            >
              Turn on…
            </Button>
          </div>
          <div className={styles.group}>
            <div className={styles.row}>
              <div className={styles.rowText}>
                <div className={styles.rowTitle}>What turning it on does</div>
                <div className={styles.rowDesc}>
                  Encrypts the database, its search index and every stored file with your password.
                  MyNote asks for it when it starts, and locks after a while without use. Changing
                  the password later is instant.
                </div>
              </div>
            </div>
          </div>
        </>
      );
  }

  return (
    <div className={styles.pane}>
      {head}
      {body}
    </div>
  );
}

function EnabledView({
  status,
  onChange,
  onNewKey,
  onTurnOff,
  onSettings,
}: {
  status: LockStatus;
  onChange(): void;
  onNewKey(): void;
  onTurnOff(): void;
  onSettings(): void;
}) {
  const lockKey = useShortcutLabel('lockNow');
  const save = (change: { idleMinutes?: number | null; lockOnSleep?: boolean }) => {
    void call('lock.settings', change)
      .then(() => {
        if (change.idleMinutes !== undefined) {
          notify({
            message:
              change.idleMinutes === null
                ? 'MyNote will not lock by itself.'
                : `MyNote locks after ${idleLabel(change.idleMinutes)} without use.`,
          });
        }
        onSettings();
      })
      .catch((error: unknown) => notify({ message: errorMessage(error), tone: 'error' }));
  };
  return (
    <>
      <div className={`${styles.status} ${styles.statusOn}`} data-testid="settings-lock-on">
        <div className={styles.statusIcon}>
          <Icon name="shield" size={17} />
        </div>
        <div>
          <div className={styles.statusTitle}>Password lock is on</div>
          <div className={styles.statusDesc}>
            {status.workspaceName} is encrypted. MyNote asks for the password when it starts and
            after it locks.
          </div>
        </div>
      </div>
      <div className={styles.group}>
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div className={styles.rowTitle}>Lock after inactivity</div>
            <div className={styles.rowDesc}>When the computer has not been used for this long.</div>
          </div>
          <select
            aria-label="Lock after inactivity"
            data-testid="settings-idle"
            value={status.idleMinutes === null ? 'never' : String(status.idleMinutes)}
            onChange={(event) =>
              save({
                idleMinutes: event.target.value === 'never' ? null : Number(event.target.value),
              })
            }
          >
            {LOCK_IDLE_CHOICES.map((minutes) => (
              <option key={minutes} value={minutes}>
                {idleLabel(minutes)}
              </option>
            ))}
            <option value="never">Never</option>
          </select>
        </div>
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div className={styles.rowTitle}>Lock when the computer sleeps or the screen locks</div>
            <div className={styles.rowDesc}>Also when you press Windows+L.</div>
          </div>
          <button
            type="button"
            className={styles.toggle}
            role="switch"
            aria-checked={status.lockOnSleep}
            aria-label="Lock when the computer sleeps"
            data-testid="settings-lock-on-sleep"
            onClick={() => save({ lockOnSleep: !status.lockOnSleep })}
          />
        </div>
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div className={styles.rowTitle}>Lock now</div>
            <div className={styles.rowDesc}>
              {lockKey !== null ? `${lockKey} locks at any time. ` : ''}Nothing you typed is lost.
            </div>
          </div>
          <Button data-testid="settings-lock-now" onClick={lockNow}>
            Lock now
          </Button>
        </div>
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div className={styles.rowTitle}>Password</div>
            <div className={styles.rowDesc}>
              Takes effect at once. Your recovery key keeps working.
            </div>
          </div>
          <Button data-testid="settings-change-password" onClick={onChange}>
            Change password…
          </Button>
        </div>
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div className={styles.rowTitle}>Recovery key</div>
            <div className={styles.rowDesc}>
              Make a new key if the old one may be lost. The old key stops working.
            </div>
          </div>
          <Button data-testid="settings-new-key" onClick={onNewKey}>
            New recovery key…
          </Button>
        </div>
        <div className={styles.row}>
          <div className={styles.rowText}>
            <div className={styles.rowTitle}>Turn off password lock</div>
            <div className={styles.rowDesc}>
              Decrypts the workspace and keeps it as plain files again.
            </div>
          </div>
          <Button variant="danger" data-testid="settings-turn-off" onClick={onTurnOff}>
            Turn off…
          </Button>
        </div>
      </div>
      <p className={styles.note}>
        <Icon name="shield" size={13} /> Backups made while the lock is on stay encrypted and open
        with the same password or recovery key. Exports (MyNote archives) are not encrypted.
      </p>
    </>
  );
}

function idleLabel(minutes: number): string {
  return minutes === 60 ? '1 hour' : plural(minutes, 'minute');
}
