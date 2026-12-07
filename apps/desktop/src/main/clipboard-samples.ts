// Development builds only: sanitized clipboard samples for the Notion fixtures and the A17 check
// (PLAN.md P4.7). The renderer sanitizes before sending; files go to `<profile>/clipboard-samples/`.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ClipboardSampleFile } from '../shared/bridge';

export class ClipboardSampleStore {
  constructor(private readonly dir: string) {}

  /** Writes the sample to a new file named by the time; returns its path. */
  save(sample: ClipboardSampleFile): string {
    mkdirSync(this.dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = join(this.dir, `sample-${stamp}.json`);
    writeFileSync(path, `${JSON.stringify(sample, null, 2)}\n`, { flag: 'wx' });
    return path;
  }
}
