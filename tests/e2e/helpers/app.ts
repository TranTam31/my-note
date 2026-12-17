import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

const desktopDir = resolve(import.meta.dirname, '../../../apps/desktop');
export const mainEntry = join(desktopDir, 'out/main/index.js');
export { desktopDir };
/** Output of `pnpm --filter @mynote/desktop package:dir`. */
export const packagedExecutable = join(desktopDir, 'release/win-unpacked/MyNote.exe');

export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  close(): Promise<void>;
}

export interface LaunchOptions {
  /** Reuse a profile from an earlier launch instead of a fresh temporary one. */
  userDataDir?: string;
  /** Show windows on screen (for debugging). Hidden by default (PLAN.md P1.3). */
  visible?: boolean;
  /** Launch the packaged executable instead of the built sources. */
  packaged?: boolean;
  /** Extra environment variables, e.g. `MYNOTE_E2E_FAIL_SAVES`. */
  env?: Record<string, string>;
  /** Extra command-line arguments, e.g. a `mynote://` link. */
  args?: string[];
  /**
   * Let `prefers-color-scheme` follow the app's own theme setting. By default Playwright pins it
   * to light in every window, which hides what `nativeTheme.themeSource` does.
   */
  realColorScheme?: boolean;
}

/** Launches the built app with a temporary profile and hidden windows. */
export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const ownsDir = !options.userDataDir;
  const userDataDir = options.userDataDir ?? mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && key !== 'ELECTRON_RUN_AS_NODE') env[key] = value;
  }
  if (!options.visible) env.MYNOTE_HIDDEN_WINDOW = '1';
  Object.assign(env, options.env);
  const colorScheme = options.realColorScheme ? { colorScheme: null } : {};

  const app = await electron.launch(
    options.packaged
      ? {
          executablePath: packagedExecutable,
          args: [`--user-data-dir=${userDataDir}`, ...(options.args ?? [])],
          env,
          ...colorScheme,
        }
      : {
          args: [mainEntry, `--user-data-dir=${userDataDir}`, ...(options.args ?? [])],
          cwd: desktopDir,
          env,
          ...colorScheme,
        },
  );
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');

  return {
    app,
    page,
    userDataDir,
    async close() {
      try {
        await app.close();
      } finally {
        // Even when closing fails; anything left goes with the run's folder (global-setup.ts).
        if (ownsDir) rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5 });
      }
    },
  };
}

/** Replaces native file dialogs in the main process with canned answers. */
export async function mockDialogs(
  app: ElectronApplication,
  answers: {
    open?: string[];
    save?: string;
    /** Answers for successive open dialogs (a file, then a folder); `open` after they run out. */
    openSequence?: string[][];
  },
): Promise<void> {
  await app.evaluate(({ dialog }, { open, save, openSequence }) => {
    const queue = [...(openSequence ?? [])];
    dialog.showOpenDialog = (async () => {
      const next = queue.shift() ?? open;
      return { canceled: !next, filePaths: next ?? [] };
    }) as never;
    dialog.showSaveDialog = (async () => ({ canceled: !save, filePath: save })) as never;
  }, answers);
}

/** URLs the main process refused since start (security.ts). */
export function blockedRequests(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(
    () =>
      (globalThis as unknown as { __mynote: { blockedRequests: string[] } }).__mynote
        .blockedRequests,
  );
}
