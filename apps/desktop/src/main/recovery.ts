// Recovery files: the editor's document, written when a save fails for good (ARCHITECTURE.md
// §8.4). The main process writes them, so they work even when the data worker cannot.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { RecoveryEntry } from '../shared/bridge';
import { MAX_RECOVERY_BYTES } from './bridge-validation';

const FILE_PATTERN = /^[0-9a-f-]{36}\.json$/;

const entrySchema = z.object({
  pageId: z.uuid(),
  savedAt: z.number(),
  blocks: z.array(z.unknown()),
});

export class RecoveryStore {
  constructor(private readonly dir: string) {}

  private file(pageId: string): string {
    // pageId is a validated UUID, so it can never name another path.
    return join(this.dir, `${pageId}.json`);
  }

  /** Writes atomically (temporary file, then rename), replacing an older entry for the page. */
  save(entry: RecoveryEntry): void {
    const json = JSON.stringify(entry);
    if (Buffer.byteLength(json) > MAX_RECOVERY_BYTES)
      throw new Error('Recovery document too large.');
    mkdirSync(this.dir, { recursive: true });
    const temporary = join(this.dir, `.${randomUUID()}.tmp`);
    writeFileSync(temporary, json, { flush: true });
    renameSync(temporary, this.file(entry.pageId));
  }

  list(): RecoveryEntry[] {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return [];
    }
    const entries: RecoveryEntry[] = [];
    for (const name of names) {
      if (!FILE_PATTERN.test(name)) continue;
      try {
        const parsed = entrySchema.safeParse(
          JSON.parse(readFileSync(join(this.dir, name), 'utf8')),
        );
        if (parsed.success) entries.push(parsed.data);
        else console.error(`[main] ignoring unreadable recovery file ${name}`);
      } catch (error) {
        console.error(`[main] ignoring unreadable recovery file ${name}`, error);
      }
    }
    return entries.sort((a, b) => b.savedAt - a.savedAt);
  }

  discard(pageId: string): void {
    rmSync(this.file(pageId), { force: true });
  }
}
