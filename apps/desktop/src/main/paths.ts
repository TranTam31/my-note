import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { app } from 'electron';
import { z } from 'zod';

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
