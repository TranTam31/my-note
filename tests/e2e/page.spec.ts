// Page layout (docs/UI-REDESIGN.md stage 5): the header with its icon and created / edited line,
// the content column that widens for a database, and the collapsible "Linked from".
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile } from './helpers/pages';

const DAY = 24 * 60 * 60 * 1000;

test('the page header shows when the page was created and edited; a database widens the page', async () => {
  let notesId = '';
  const profile = preparedProfile((ws) => {
    notesId = addPage(ws, ws.rootId, 'Sổ tay');
    const threeDaysAgo = Date.now() - 3 * DAY;
    ws.sqlite
      .prepare('UPDATE blocks SET created_at = ?, updated_at = ? WHERE id = ?')
      .run(threeDaysAgo, threeDaysAgo, notesId);
  });
  const launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await page.getByTestId('sidebar-link').filter({ hasText: 'Sổ tay' }).click();
    await expectMainPage(page, 'Sổ tay');
    const view = mainView(page);
    const meta = view.getByTestId('page-meta');
    await expect(meta).toContainText('Created 3 days ago');
    await expect(view.getByTestId('page-edited')).toHaveCount(0);

    // No icon yet: the header offers one; a picked icon replaces the offer.
    await view.locator('header').hover();
    await view.getByTestId('page-icon').click();
    await page.getByTestId('icon-picker').getByRole('button').first().click();
    await expect(view.getByTestId('page-icon')).toHaveAttribute('aria-label', 'Change icon');

    // Typing moves "Edited" to now once it is saved.
    await view.locator('.bn-editor .bn-inline-content').first().click();
    await page.keyboard.type('Dòng đầu tiên');
    await expect(view.getByTestId('page-edited')).toHaveText('Edited just now');

    // The text column is narrow; a database makes room for its columns.
    const width = async () => (await view.locator('.bn-editor').boundingBox())?.width ?? 0;
    expect(await width()).toBeLessThan(761);
    await page.keyboard.press('Enter');
    await page.keyboard.type('/table view');
    await page.keyboard.press('Enter');
    await expect(view.getByTestId('database')).toHaveCount(1);
    await expect.poll(width).toBeGreaterThan(800);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
