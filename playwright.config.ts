import { defineConfig } from '@playwright/test';

// End-to-end tests drive the built Electron app (run `pnpm build` first; `pnpm test:e2e` does).
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  // A temporary folder for the run, deleted when it ends (global-setup.ts).
  globalSetup: './tests/e2e/global-setup.ts',
  // The packaged-runtime check shows a window (packaged builds ignore hidden mode), so it runs
  // only through `pnpm test:e2e:packaged`. The typing benchmark runs only through `pnpm bench:e2e`.
  testIgnore: [
    ...(process.env.MYNOTE_E2E_PACKAGED === '1' ? [] : ['**/packaged.spec.ts']),
    ...(process.env.MYNOTE_E2E_PERF === '1' ? [] : ['**/perf.spec.ts']),
  ],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
  },
});
