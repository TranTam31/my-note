import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';
import { shortcutOverridesSchema } from './shortcuts';
import { spellcheckSettingsSchema } from './spellcheck';
import { translationSettingsSchema } from './translate';
import { windowStateSchema } from './window-state';

/**
 * Honors `--user-data-dir=<path>` so tests and side-by-side runs use their own profile.
 * Must run before the app is ready.
 */
export function applyUserDataOverride(argv: readonly string[] = process.argv): void {
  const prefix = '--user-data-dir=';
  const arg = argv.find((a) => a.startsWith(prefix));
  if (arg) {
    const dir = arg.slice(prefix.length);
    if (dir && isAbsolute(dir)) app.setPath('userData', dir);
  }
}

const settingsSchema = z
  .object({
    /** Absolute path of the workspace folder; defaults to `<userData>/workspace`. */
    workspaceDir: z.string().refine(isAbsolute, 'workspaceDir must be an absolute path').optional(),
    /** Workspaces opened on this device, most recent first (the workspace menu, §11.4). */
    recentWorkspaces: z
      .array(
        z.object({
          dir: z.string().refine(isAbsolute, 'a recent workspace must be an absolute path'),
          workspaceId: z.string(),
        }),
      )
      .optional(),
    /** Password lock (§4.3): minutes without use before it locks; null never. */
    lockIdleMinutes: z.number().int().positive().nullable().optional(),
    /** Password lock: lock when the computer sleeps or the session is locked. */
    lockOnSleep: z.boolean().optional(),
    /** The main window's bounds and maximized state on this device (PLAN.md P13.1); a broken
     * value is dropped rather than stopping the app. */
    window: windowStateSchema.optional().catch(undefined),
    /** Spellcheck on this device (PLAN.md P13.6); a broken value means the defaults. */
    spellcheck: spellcheckSettingsSchema.optional().catch(undefined),
    /** Translation on this device (§14.6); off by default, and a broken value means the defaults. */
    translation: translationSettingsSchema.optional().catch(undefined),
    /** Keyboard shortcuts changed on this device (§9.5); a broken value means the defaults. */
    shortcuts: shortcutOverridesSchema.optional().catch(undefined),
  })
  .loose();

export type Settings = z.infer<typeof settingsSchema>;

/** Reads `settings.json` from the user data folder. A missing file means defaults. */
export function readSettings(): Settings {
  const path = join(app.getPath('userData'), 'settings.json');
  if (!existsSync(path)) return {};
  const parsed = settingsSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.success) {
    throw new Error(`settings.json is not valid: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
  }
  return parsed.data;
}

/**
 * Changes keys in `settings.json`, keeping every other key as it is (`undefined` removes one).
 * Written to a temporary file first, so a crash never leaves half a file.
 */
export function updateSettings(change: {
  [K in keyof Settings]?: Settings[K] | undefined;
}): void {
  const path = join(app.getPath('userData'), 'settings.json');
  const current = existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>)
    : {};
  const next = { ...current, ...change };
  const temporary = `${path}.tmp`;
  writeFileSync(
    temporary,
    `${JSON.stringify(next, null, 2)}
`,
  );
  renameSync(temporary, path);
}

export function workspaceDir(settings: Settings): string {
  return settings.workspaceDir ?? join(app.getPath('userData'), 'workspace');
}

/** Where drizzle-kit's migrations live: shipped as a resource, or in the repository in development. */
export function migrationsFolder(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'migrations')
    : // Built main lives in apps/desktop/out/main; resolve from there, not from the launch folder.
      resolve(import.meta.dirname, '../../../../packages/store/migrations');
}
