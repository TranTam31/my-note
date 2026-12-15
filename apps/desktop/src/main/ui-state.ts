// UI state for this device in `<userData>/ui-state.json`: tab sessions per workspace ID
// (ARCHITECTURE.md §9.2), the theme setting under `theme` (§9.3) and the zoom of note pages under
// `pageZoom` (§9.2), the toggles of find and search under `findOptions` (PLAN.md P13.5b) and the
// Journal's Edited pages switch under `editedPages` (§14.3). Never in the workspace database,
// backups or exports.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import {
  NO_FIND_OPTIONS,
  THEME_CHOICES,
  type FindOptions,
  type TabSession,
  type ThemeChoice,
} from '../shared/bridge';
import { isZoomStep, nearestZoom } from '../shared/zoom';
import { findOptions, tabSessionSchema } from './bridge-validation';

const fileSchema = z.record(z.string(), z.unknown());
const themeSchema = z.enum(THEME_CHOICES);
/** Workspace IDs are UUIDs, so this key never names a workspace. */
const THEME_KEY = 'theme';
const PAGE_ZOOM_KEY = 'pageZoom';
const pageZoomSchema = z.number().refine(isZoomStep);
const FIND_OPTIONS_KEY = 'findOptions';
const EDITED_PAGES_KEY = 'editedPages';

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

  /** Replaces one workspace's session. */
  save(workspaceId: string, session: TabSession): void {
    this.write(workspaceId, session);
  }

  /** The theme setting; `system` when none is saved or it no longer validates. */
  loadTheme(): ThemeChoice {
    const parsed = themeSchema.safeParse(this.readAll()[THEME_KEY]);
    return parsed.success ? parsed.data : 'system';
  }

  saveTheme(theme: ThemeChoice): void {
    this.write(THEME_KEY, theme);
  }

  /** The zoom of note pages; 100 % when none is saved or it no longer validates. */
  loadPageZoom(): number {
    const parsed = pageZoomSchema.safeParse(this.readAll()[PAGE_ZOOM_KEY]);
    return parsed.success ? nearestZoom(parsed.data) : 1;
  }

  savePageZoom(zoom: number): void {
    this.write(PAGE_ZOOM_KEY, nearestZoom(zoom));
  }

  /** The toggles of find and search; all off when none are saved or they no longer validate. */
  loadFindOptions(): FindOptions {
    const parsed = findOptions.safeParse(this.readAll()[FIND_OPTIONS_KEY]);
    return parsed.success ? parsed.data : NO_FIND_OPTIONS;
  }

  saveFindOptions(options: FindOptions): void {
    this.write(FIND_OPTIONS_KEY, options);
  }

  /** The Journal's Edited pages switch; off when none is saved. */
  loadEditedPages(): boolean {
    return this.readAll()[EDITED_PAGES_KEY] === true;
  }

  saveEditedPages(on: boolean): void {
    this.write(EDITED_PAGES_KEY, on);
  }

  /** Replaces one key atomically (temporary file, then rename), keeping the others. */
  private write(key: string, value: unknown): void {
    const all = this.readAll();
    all[key] = value;
    mkdirSync(dirname(this.file), { recursive: true });
    const temporary = join(dirname(this.file), `.ui-state-${randomUUID()}.tmp`);
    writeFileSync(temporary, JSON.stringify(all), { flush: true });
    renameSync(temporary, this.file);
  }
}
