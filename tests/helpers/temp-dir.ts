import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Creates a temporary folder for one test and returns it with a cleanup function. */
export function makeTempDir(prefix = 'mynote-test-'): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  return {
    dir,
    cleanup: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }),
  };
}

/** Folder of the store's drizzle-kit migrations. */
export const STORE_MIGRATIONS = join(import.meta.dirname, '../../packages/store/migrations');
