// Shell layout (docs/UI-REDESIGN.md stage 3): the tab strip on top, the main view's bar with
// back/forward, breadcrumb, save status and page menu, and a page in the trash shown in its tab.
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import {
  addPage,
  expectMainPage,
  mainView,
  peekView,
  preparedProfile,
  tabTitles,
} from './helpers/pages';

test('the view bar shows where the page is; its menu and the gone view act on the page', async () => {
  let projectId = '';
  const profile = preparedProfile((ws) => {
    const work = addPage(ws, ws.rootId, 'Công việc');
    projectId = addPage(ws, work, 'Dự án');
  });
  const launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');
    const bar = page.getByTestId('view-bar');
    const crumbs = bar.getByTestId('breadcrumb');
    await expect(crumbs).toHaveText(/Getting started/);
    await expect(bar.getByTestId('history-back')).toBeDisabled();

    // A nested page: its ancestors, then itself; an ancestor's crumb opens it.
    await page.keyboard.press('Control+p');
    await page.getByTestId('search-input').fill('du an');
    await expect(page.getByTestId('search-result').first()).toContainText('Dự án');
    await page.keyboard.press('Enter');
    await expectMainPage(page, 'Dự án');
    await expect(crumbs.getByRole('button')).toHaveText(['Công việc']);
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText(/Dự án/);
    await crumbs.getByRole('button', { name: 'Công việc' }).click();
    await expectMainPage(page, 'Công việc');
    await bar.getByTestId('history-back').click();
    await expectMainPage(page, 'Dự án');
    await expect(bar.getByTestId('history-forward')).toBeEnabled();

    // Typing shows the save status in the bar.
    await mainView(page).locator('.bn-editor').click();
    await page.keyboard.type('Ghi chú');
    await expect(bar.getByTestId('save-status')).toHaveAttribute('data-state', 'saved');
    await expect(bar.getByTestId('save-status')).toHaveText('Saved');

    // A side peek marks its tab.
    await page
      .getByTestId('sidebar-link')
      .filter({ hasText: 'Getting started' })
      .click({
        modifiers: ['Shift'],
      });
    await expect(peekView(page).getByTestId('page-title')).toHaveValue('Getting started');
    await expect(page.getByTestId('tab').first().getByTestId('tab-peek')).toBeVisible();
    await page.getByTestId('peek-close').click();
    await expect(page.getByTestId('tab-peek')).toHaveCount(0);

    // The page menu moves the page to the trash; the tab stays and says so.
    await page.getByTestId('page-menu').click();
    await page.getByRole('menuitem', { name: 'Move to trash' }).click();
    const gone = mainView(page).getByTestId('page-gone');
    await expect(gone).toHaveAttribute('data-reason', 'trash');
    await expect(gone).toContainText('“Dự án” is in the trash');
    await expect(crumbs).toContainText('Trash');
    await expect(page.getByTestId('tab').first()).toHaveAttribute('data-page-id', projectId);
    await gone.getByRole('button', { name: 'Restore' }).click();
    await expectMainPage(page, 'Dự án');

    // Close tab from the gone view.
    await page.keyboard.press('Control+t');
    await page.getByTestId('search-input').fill('cong viec');
    await expect(page.getByTestId('search-result').first()).toContainText('Công việc');
    await page.keyboard.press('Enter');
    await expect.poll(() => tabTitles(page)).toEqual(['Dự án', 'Công việc']);
    await page.getByTestId('page-menu').click();
    await page.getByRole('menuitem', { name: 'Move to trash' }).click();
    await mainView(page)
      .getByTestId('page-gone')
      .getByRole('button', { name: 'Close tab' })
      .click();
    await expect.poll(() => tabTitles(page)).toEqual(['Dự án']);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
