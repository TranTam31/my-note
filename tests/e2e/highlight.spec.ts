// Ctrl+Shift+H applies the last text or highlight colour used, as in Notion; before any, yellow.
import { expect, test } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { focusEnd, waitForWorkspace } from './helpers/editor';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

test('Ctrl+Shift+H highlights the selected text', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('nổi bật');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('Control+Shift+H');
  await expect(
    page.locator('.bn-editor [data-style-type="backgroundColor"][data-value="yellow"]'),
  ).toHaveText('nổi bật');
});
