// Side peek (docs/UI-REDESIGN.md stage 6): its bar with its own save status and page menu, and
// the separator that resizes it with the pointer or the keyboard while the page makes room.
import { rmSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, mainView, peekView, preparedProfile } from './helpers/pages';

test('the side peek has its own bar and a separator that resizes it', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Ghi chú họp');
  });
  const launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  try {
    await waitForWorkspace(page);
    await expectMainPage(page, 'Getting started');
    await page
      .getByTestId('sidebar-link')
      .filter({ hasText: 'Ghi chú họp' })
      .click({ modifiers: ['Shift'] });
    const peek = page.getByTestId('side-peek');
    await expect(peekView(page).getByTestId('page-title')).toHaveValue('Ghi chú họp');

    // Typing in the peek shows the peek's own save status.
    await expect(peek.getByTestId('peek-save-status')).toHaveAttribute('data-state', 'idle');
    await peekView(page).locator('.bn-editor').click();
    await page.keyboard.type('Việc cần làm');
    await expect(peek.getByTestId('peek-save-status')).toHaveText('Saved');

    // The separator: arrows move it, double-click resets it; the page makes room.
    const separator = peek.getByTestId('peek-resize');
    await expect(separator).toHaveAttribute('aria-valuenow', '520');
    const mainWidth = async () => (await mainView(page).boundingBox())?.width ?? 0;
    const before = await mainWidth();
    await separator.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(separator).toHaveAttribute('aria-valuenow', '536');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect(separator).toHaveAttribute('aria-valuenow', '600');
    await expect.poll(mainWidth).toBeLessThan(before - 70);
    await page.keyboard.press('ArrowRight');
    await expect(separator).toHaveAttribute('aria-valuenow', '584');
    await separator.dblclick();
    await expect(separator).toHaveAttribute('aria-valuenow', '520');

    // Dragging shows the width and changes it.
    const box = (await separator.boundingBox())!;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 100, y, { steps: 5 });
    await expect(peek.getByTestId('peek-size')).toHaveText('620 px');
    await page.mouse.up();
    await expect(separator).toHaveAttribute('aria-valuenow', '620');

    // The peek's page menu acts on the peek's page.
    await peek.getByTestId('peek-menu').click();
    await page.getByRole('menuitem', { name: 'Open in new tab' }).click();
    await expect(page.getByTestId('tab')).toHaveCount(2);
    await expectMainPage(page, 'Ghi chú họp');
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
