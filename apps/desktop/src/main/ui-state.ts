// Tab sessions per workspace, in `<userData>/ui-state.json` (ARCHITECTURE.md §9.2). UI state for
// this device only: never in the workspace database, backups or exports.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { TabSession } from '../shared/bridge';
import { tabSessionSchema } from './bridge-validation';

const fileSchema = z.record(z.string(), z.unknown());

export class UiStateStore {
  constructor(private readonly file: string) {}

  private readAll(): Record<string, unknown> {
    try {
      const parsed = fileSchema.safeParse(JSON.parse(readFileSync(this.file, 'utf8')));
      return parsed.success ? parsed.data : {};
    } catch {
      return {};
    }
  }

  /** The saved session of a workspace, or null when there is none or it no longer validates. */
  load(workspaceId: string): TabSession | null {
    const parsed = tabSessionSchema.safeParse(this.readAll()[workspaceId]);
    return parsed.success ? (parsed.data as TabSession) : null;
  }

  /** Replaces one workspace's session atomically (temporary file, then rename). */
  save(workspaceId: string, session: TabSession): void {
    const all = this.readAll();
    all[workspaceId] = session;
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = join(dirname(this.file), `.ui-state-${randomUUID()}.tmp`);
    writeFileSync(temporary, JSON.stringify(all), { flush: true });
    renameSync(temporary, this.file);
  }
}
