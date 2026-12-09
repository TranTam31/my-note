// Recovery files: the editor's document, written when a save fails for good (ARCHITECTURE.md
// §8.4). The main process writes them, so they work even when the data worker cannot. While an
// encrypted workspace is unlocked (§4.3), they are sealed with AES-256-GCM under a key the worker
// derives from the data key; the key is dropped when the workspace locks.
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { RecoveryEntry } from '../shared/bridge';
import { MAX_RECOVERY_BYTES } from './bridge-validation';

const FILE_PATTERN = /^[0-9a-f-]{36}\.json$/;
/** First characters of a sealed file; a plain one starts with `{`. */
const SEALED = 'mynote-sealed:';

const entrySchema = z.object({
  pageId: z.uuid(),
  savedAt: z.number(),
  blocks: z.array(z.unknown()),
});

function seal(text: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return SEALED + Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64');
}

/** The text of a sealed file, or null when this key does not open it. */
function unseal(content: string, key: Buffer): string | null {
  const bytes = Buffer.from(content.slice(SEALED.length), 'base64');
  if (bytes.length < 28) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(bytes.length - 16));
    return Buffer.concat([
      decipher.update(bytes.subarray(12, bytes.length - 16)),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return null;
  }
}

export class RecoveryStore {
  private key: Buffer | null = null;

  constructor(private readonly dir: string) {}

  private file(pageId: string): string {
    // pageId is a validated UUID, so it can never name another path.
    return join(this.dir, `${pageId}.json`);
  }

  /**
   * Sets the key recovery files are sealed with (null: plain files). With `rewrite`, files are
   * converted (turning the lock on seals them, turning it off opens them); otherwise unlocking
   * and locking just start or stop using the key.
   */
  setKey(key: Uint8Array | null, options: { rewrite?: boolean } = {}): void {
    const previous = this.key;
    const entries = options.rewrite ? this.list() : [];
    previous?.fill(0);
    this.key = key ? Buffer.from(key) : null;
    for (const entry of entries) this.save(entry);
  }

  /** Writes atomically (temporary file, then rename), replacing an older entry for the page. */
  save(entry: RecoveryEntry): void {
    const json = JSON.stringify(entry);
    if (Buffer.byteLength(json) > MAX_RECOVERY_BYTES)
      throw new Error('Recovery document too large.');
    mkdirSync(this.dir, { recursive: true });
    const temporary = join(this.dir, `.${randomUUID()}.tmp`);
    writeFileSync(temporary, this.key ? seal(json, this.key) : json, { flush: true });
    renameSync(temporary, this.file(entry.pageId));
  }

  /** The entries this store can read now: plain ones, and sealed ones when the key fits. */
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
        let text = readFileSync(join(this.dir, name), 'utf8');
        if (text.startsWith(SEALED)) {
          // Another workspace's, or locked: left for when its key is here.
          const opened = this.key ? unseal(text, this.key) : null;
          if (opened === null) continue;
          text = opened;
        }
        const parsed = entrySchema.safeParse(JSON.parse(text));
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
