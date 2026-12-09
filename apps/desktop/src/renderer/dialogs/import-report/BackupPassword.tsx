// Restore a backup → an encrypted backup (ARCHITECTURE.md §4.3, §11.4) made with another key asks
// for the password it was made with. A wrong password can be tried again.
import { useState, type FormEvent } from 'react';
import { Button } from '../../ui/button/Button';
import { Dialog } from '../../ui/dialog/Dialog';
import dialogStyles from '../../ui/dialog/Dialog.module.css';
import fieldStyles from '../../ui/field/Field.module.css';
import { PasswordField } from '../../ui/field/PasswordField';
import { cancelBackupPassword, restoreWithPassword, useBackupWaiting } from './archive';

function PasswordForm({ name }: { name: string }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    void restoreWithPassword(password)
      .then((refused) => setError(refused ?? ''))
      .finally(() => setBusy(false));
  };
  return (
    <form onSubmit={submit}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 16px 6px' }}>
        <p style={{ margin: 0, color: 'var(--text-2)' }}>
          “{name}” is encrypted. Enter the password the workspace had when the backup was made, or
          its recovery key.
        </p>
        <PasswordField
          value={password}
          onChange={(value) => {
            setPassword(value);
            setError('');
          }}
          placeholder="Password"
          aria-label="Backup password"
          invalid={error !== ''}
          testId="backup-password"
          autoFocus
        />
        <div
          className={[fieldStyles.message, error ? fieldStyles.error : ''].join(' ')}
          role={error ? 'alert' : undefined}
        >
          {error}
        </div>
      </div>
      <div className={dialogStyles.footer}>
        <Button onClick={cancelBackupPassword}>Cancel</Button>
        <Button
          variant="primary"
          type="submit"
          disabled={!password || busy}
          data-testid="backup-password-submit"
        >
          Restore
        </Button>
      </div>
    </form>
  );
}

export function BackupPassword() {
  const waiting = useBackupWaiting();
  if (!waiting) return null;
  return (
    <Dialog
      label="Restore an encrypted backup"
      heading
      onClose={cancelBackupPassword}
      testId="backup-password-dialog"
      width={440}
    >
      <PasswordForm key={waiting.token} name={waiting.name} />
    </Dialog>
  );
}
