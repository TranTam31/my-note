// Shared building blocks (docs/UI-REDESIGN.md stage 2): dialogs keep the focus inside and give it
// back when they close; menus move with the arrow keys.
import { expect, test } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { expectMainPage } from './helpers/pages';

test('dialogs trap Tab and return the focus; menus move with the arrow keys', async () => {
  const launched = await launchApp();
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');

    // The trash dialog: Tab and Shift+Tab never leave it; Escape gives the focus back.
    const opener = page.getByTestId('open-trash');
    await opener.focus();
    await opener.press('Enter');
    const trash = page.getByTestId('trash');
    await expect(trash).toBeVisible();
    await expect(trash).toHaveAttribute('aria-modal', 'true');
    for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      expect(await trash.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(trash).toHaveCount(0);
    await expect(opener).toBeFocused();

    // A click on the scrim closes it too.
    await opener.click();
    await page.mouse.click(5, 790);
    await expect(trash).toHaveCount(0);

    // The sidebar's page menu: the first item has the focus; arrows move and wrap.
    await page.getByTestId('sidebar-link').first().hover();
    await page.getByTestId('sidebar-menu').first().click();
    const items = page.getByRole('menuitem');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(items.last()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  } finally {
    await launched.close();
  }
});
