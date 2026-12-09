// The password lock on the renderer's side (ARCHITECTURE.md §4.3): Lock now and the password
// rule. The keys themselves never reach the renderer.
import { request } from './bridge';

/** Shortest password the lock accepts (the main process checks it again). */
export const MIN_PASSWORD_LENGTH = 8;

/** Saves what is pending and locks; the window reloads onto the password screen. */
export function lockNow(): void {
  void request('lock.lockNow', {});
}
