// How a recovery key is typed (ARCHITECTURE.md §4.3): 24 characters without look-alikes, shown
// in groups of four. The store generates and checks keys; this only tidies what is typed.

const RECOVERY_CHARS = /[^ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/g;

/** What was typed, as recovery key characters: upper case, no dashes, spaces or look-alikes. */
export function normalizeRecoveryKey(typed: string): string {
  return typed.toUpperCase().replace(RECOVERY_CHARS, '').slice(0, 24);
}

/** `XXXX-XXXX-…` as the person types, at most 24 characters. */
export function formatRecoveryKey(typed: string): string {
  return normalizeRecoveryKey(typed).replace(/(.{4})(?=.)/g, '$1-');
}

export function isCompleteRecoveryKey(typed: string): boolean {
  return normalizeRecoveryKey(typed).length === 24;
}
