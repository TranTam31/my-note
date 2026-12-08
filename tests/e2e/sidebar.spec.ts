// Sidebar (docs/UI-REDESIGN.md stage 4): close and reopen with the buttons and Ctrl+\, the
// floating sidebar at the left edge, the state kept across a restart, and the trash count.
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, preparedProfile, sidebarMenu, sidebarRow } from './helpers/pages';

test('the sidebar closes, floats at the left edge, and stays closed after a restart', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Ghi chú');
    addPage(ws, ws.rootId, 'Nháp');
  });
  try {
    const first = await launchApp({ userDataDir: profile });
    try {
      const { page } = first;
      await waitForWorkspace(page);
      const sidebar = page.getByTestId('sidebar');
      await expect(sidebar).toHaveAttribute('data-state', 'open');
      await expect(page.getByTestId('trash-count')).toHaveCount(0);

      // The trash shows how many pages it holds.
      await sidebarMenu(page, 'Nháp', 'Move to trash');
      await expect(page.getByTestId('trash-count')).toHaveText('1');

      // Close with the header button: the column folds away and the tab row offers to reopen.
      await page.getByTestId('sidebar-toggle').click();
      await expect(sidebar).toHaveAttribute('data-state', 'closed');
      await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeLessThan(2);
      await expect(page.getByTestId('sidebar-open')).toBeVisible();

      // The left edge shows it floating; a page opens from there; leaving hides it again.
      await page.mouse.move(400, 300);
      await page.mouse.move(3, 300);
      await expect(sidebar).toHaveAttribute('data-state', 'floating');
      await sidebarRow(page, 'Ghi chú').getByTestId('sidebar-link').click();
      await expectMainPage(page, 'Ghi chú');
      await page.mouse.move(600, 300);
      await expect(sidebar).toHaveAttribute('data-state', 'closed');

      // Ctrl+\ opens and closes it.
      await page.keyboard.press('Control+\\');
      await expect(sidebar).toHaveAttribute('data-state', 'open');
      await expect(page.getByTestId('sidebar-open')).toHaveCount(0);
      await page.keyboard.press('Control+\\');
      await expect(sidebar).toHaveAttribute('data-state', 'closed');
    } finally {
      await first.close();
    }

    const second = await launchApp({ userDataDir: profile });
    try {
      const { page } = second;
      await waitForWorkspace(page);
      await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'closed');
      await page.getByTestId('sidebar-open').click();
      await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'open');
      await expect(page.getByTestId('trash-count')).toHaveText('1');
    } finally {
      await second.close();
    }
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
