// The delay after wrong passwords on the password screen (ARCHITECTURE.md §4.3). Pure, so it is
// unit-tested without Electron. scrypt is the real defence against guessing; this slows a person
// trying passwords at the screen.

/** Wrong passwords allowed before each try must wait. */
const FREE_ATTEMPTS = 2;
const MAX_WAIT_MS = 60_000;

/** The wait after `failures` wrong passwords in a row: 2 s after the third, doubling, at most 60 s. */
export function unlockDelayMs(failures: number): number {
  if (failures <= FREE_ATTEMPTS) return 0;
  return Math.min(MAX_WAIT_MS, 2 ** (failures - FREE_ATTEMPTS) * 1000);
}
