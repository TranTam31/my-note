import { defineConfig } from '@playwright/test';

// End-to-end tests drive the built Electron app (run `pnpm build` first; `pnpm test:e2e` does).
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  // The packaged-runtime check shows a window (packaged builds ignore hidden mode), so it runs
  // only through `pnpm test:e2e:packaged`.
  testIgnore: process.env.MYNOTE_E2E_PACKAGED === '1' ? [] : ['**/packaged.spec.ts'],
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
