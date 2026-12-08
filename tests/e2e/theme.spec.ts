// Theme setting (ARCHITECTURE.md §9.3, docs/UI-REDESIGN.md stage 1): Light / Dark / System in the
// sidebar drive `prefers-color-scheme` through the main process, so the app's colours and
// BlockNote follow, and the choice survives a restart.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView } from './helpers/pages';

const prefersDark = (page: Page) =>
  page.evaluate(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
const background = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const themeSource = (launched: Awaited<ReturnType<typeof launchApp>>) =>
  launched.app.evaluate(({ nativeTheme }) => nativeTheme.themeSource);

test('the theme switch changes the colours of the app and the editor, and is kept', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  const first = await launchApp({ userDataDir: profile, realColorScheme: true });
  try {
    const { page } = first;
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');
    // A new profile follows Windows.
    await expect(page.getByTestId('theme-system')).toHaveAttribute('aria-pressed', 'true');
    expect(await themeSource(first)).toBe('system');

    await page.getByTestId('theme-dark').click();
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('theme-system')).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => prefersDark(page)).toBe(true);
    await expect.poll(() => background(page)).toBe('rgb(25, 25, 25)');
    await expect(mainView(page).locator('.bn-root').first()).toHaveAttribute(
      'data-color-scheme',
      'dark',
    );
    // BlockNote's editor takes the app's background, not its own dark grey.
    await expect(mainView(page).locator('.bn-editor').first()).toHaveCSS(
      'background-color',
      'rgb(25, 25, 25)',
    );

    await page.getByTestId('theme-light').click();
    await expect.poll(() => prefersDark(page)).toBe(false);
    await expect.poll(() => background(page)).toBe('rgb(255, 255, 255)');
    await expect(mainView(page).locator('.bn-root').first()).toHaveAttribute(
      'data-color-scheme',
      'light',
    );
    await page.getByTestId('theme-dark').click();
    await expect.poll(() => prefersDark(page)).toBe(true);
  } finally {
    await first.close();
  }

  const second = await launchApp({ userDataDir: profile, realColorScheme: true });
  try {
    const { page } = second;
    await waitForWorkspace(page);
    expect(await themeSource(second)).toBe('dark');
    expect(await prefersDark(page)).toBe(true);
    await expect(page.getByTestId('theme-dark')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await second.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
