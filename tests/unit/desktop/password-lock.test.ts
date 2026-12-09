// The password lock's rules outside the store (ARCHITECTURE.md §4.3): the growing delay after
// wrong passwords, what the bridge accepts, how a recovery key is typed, and the strength hint.
import { describe, expect, it } from 'vitest';
import { validateRequest } from '../../../apps/desktop/src/main/bridge-validation';
import { unlockDelayMs } from '../../../apps/desktop/src/main/unlock-delay';
import {
  formatRecoveryKey,
  isCompleteRecoveryKey,
  normalizeRecoveryKey,
} from '../../../apps/desktop/src/renderer/services/recovery-key';
import { passwordStrength } from '../../../apps/desktop/src/renderer/ui/field/strength';

const KEY = 'K7QM-2XD9-HP4R-W8TN-5VBC-J3LF';

describe('wrong passwords', () => {
  it('cost nothing twice, then 2 s, doubling up to a minute', () => {
    expect([0, 1, 2].map(unlockDelayMs)).toEqual([0, 0, 0]);
    expect([3, 4, 5, 6].map(unlockDelayMs)).toEqual([2000, 4000, 8000, 16000]);
    expect(unlockDelayMs(9)).toBe(60_000);
    expect(unlockDelayMs(50)).toBe(60_000);
  });
});

describe('lock operations on the bridge', () => {
  it('accept a password or a recovery key, not both and not neither', () => {
    expect(validateRequest('lock.unlock', { password: 'x' })).toMatchObject({ ok: true });
    expect(validateRequest('lock.unlock', { recoveryKey: KEY.toLowerCase() })).toMatchObject({
      ok: true,
    });
    expect(validateRequest('lock.unlock', { recoveryKey: 'K7QM-2XD9' })).toMatchObject({
      ok: false,
    });
    expect(validateRequest('lock.unlock', { password: '' })).toMatchObject({ ok: false });
    expect(validateRequest('lock.unlock', { password: 'x', recoveryKey: KEY })).toMatchObject({
      ok: false,
    });
    expect(validateRequest('lock.unlock', {})).toMatchObject({ ok: false });
  });

  it('refuse a new password shorter than 8 characters', () => {
    expect(validateRequest('lock.enable', { password: 'short', recoveryKey: KEY })).toMatchObject({
      ok: false,
    });
    expect(
      validateRequest('lock.enable', { password: 'long enough', recoveryKey: KEY }),
    ).toMatchObject({ ok: true });
    expect(
      validateRequest('lock.changePassword', { current: { password: 'a' }, next: '1234567' }),
    ).toMatchObject({ ok: false });
  });

  it('take only the idle times Settings offers', () => {
    expect(validateRequest('lock.settings', { idleMinutes: 15 })).toMatchObject({ ok: true });
    expect(validateRequest('lock.settings', { idleMinutes: null })).toMatchObject({ ok: true });
    expect(validateRequest('lock.settings', { idleMinutes: 7 })).toMatchObject({ ok: false });
    expect(validateRequest('lock.settings', { lockOnSleep: 'yes' })).toMatchObject({ ok: false });
  });
});

describe('typing a recovery key', () => {
  it('is upper-cased, grouped by four and stops at 24 characters', () => {
    expect(formatRecoveryKey('k7qm2xd9h')).toBe('K7QM-2XD9-H');
    expect(formatRecoveryKey(`${KEY}-EXTRA`)).toBe(KEY);
    expect(normalizeRecoveryKey('k7qm 2xd9')).toBe('K7QM2XD9');
    expect(isCompleteRecoveryKey(KEY)).toBe(true);
    expect(isCompleteRecoveryKey('K7QM-2XD9')).toBe(false);
  });
});

describe('password strength', () => {
  it('rates by length and kinds of characters', () => {
    expect(passwordStrength('')).toEqual({ level: 0, label: '' });
    expect(passwordStrength('abc')).toEqual({ level: 1, label: 'Too short' });
    expect(passwordStrength('abcdefgh').label).toBe('Weak');
    expect(passwordStrength('abcdefghijkl').label).toBe('Fair');
    expect(passwordStrength('Sổ tay 2026!').label).toBe('Strong');
  });
});
