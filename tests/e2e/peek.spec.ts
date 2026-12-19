// Side peek (docs/UI-REDESIGN.md stage 6): its bar with its own save status and page menu, and
// the separator that resizes it with the pointer or the keyboard while the page makes room.
import { rmSync } from 'node:fs';
import { expect, test, type Locator } from '@playwright/test';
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

test('a page has the same width in a tab and in the side peek; Page layout sets width and alignment', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Tuần 2');
  });
  const launched = await launchApp({ userDataDir: profile });
  const { page } = launched;
  // The page's column: the first element in the view's scroll area.
  const column = async (view: Locator) =>
    (await view.locator(':scope > div').first().boundingBox())?.width ?? 0;
  const inner = (view: Locator) => view.evaluate((el) => el.clientWidth);
  try {
    await waitForWorkspace(page);
    // Room for a side peek wider than the page's column (the page keeps at least 420 px).
    await launched.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.setContentSize(1800, 900),
    );
    // Windows may give a scaled window a pixel or two more than asked (125 %, 175 %).
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeGreaterThanOrEqual(1800);
    await expectMainPage(page, 'Getting started');
    const link = page.getByTestId('sidebar-link').filter({ hasText: 'Tuần 2' });

    // In a tab: the reading column.
    await link.click();
    await expectMainPage(page, 'Tuần 2');
    const inTab = await column(mainView(page));
    // Boxes are read in fractions of a pixel at a scaled display (760.00006).
    expect(inTab).toBeLessThanOrEqual(760.5);
    expect(inTab).toBeLessThan(await inner(mainView(page)));

    // In a side peek wider than that column: the same column, not the whole panel.
    await page.getByTestId('sidebar-link').filter({ hasText: 'Getting started' }).click();
    await expectMainPage(page, 'Getting started');
    await link.click({ modifiers: ['Shift'] });
    const peek = page.getByTestId('side-peek');
    await expect(peekView(page).getByTestId('page-title')).toHaveValue('Tuần 2');
    const separator = peek.getByTestId('peek-resize');
    await separator.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => inner(peekView(page))).toBeGreaterThan(inTab + 40);
    expect(Math.abs((await column(peekView(page))) - inTab)).toBeLessThanOrEqual(1);

    // Page layout, from the peek's menu: the default, then 80 % of the panel, centred.
    const panel = page.getByTestId('page-layout');
    await peek.getByTestId('peek-menu').click();
    await page.getByTestId('page-layout-open').click();
    await expect(panel.getByTestId('page-layout-width-value')).toHaveText('Default');
    await expect(panel.getByTestId('page-layout-default')).toBeDisabled();
    await expect(panel.getByTestId('page-layout-align-center')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await panel.getByTestId('page-layout-width').fill('80');
    await expect(panel.getByTestId('page-layout-width-value')).toHaveText('80 %');
    await expect(peekView(page)).toHaveAttribute('data-page-width', '80');
    const gaps = async (view: Locator) => {
      const outer = (await view.boundingBox())!;
      const box = (await view.locator(':scope > div').first().boundingBox())!;
      const scrollbar = outer.width - (await inner(view));
      return {
        width: box.width / (outer.width - scrollbar),
        left: box.x - outer.x,
        right: outer.x + outer.width - scrollbar - (box.x + box.width),
      };
    };
    let shape = await gaps(peekView(page));
    expect(shape.width).toBeCloseTo(0.8, 2);
    expect(Math.abs(shape.left - shape.right)).toBeLessThanOrEqual(1);

    // Left and right move the column to that side.
    await panel.getByTestId('page-layout-align-left').click();
    await expect(peekView(page)).toHaveAttribute('data-page-align', 'left');
    shape = await gaps(peekView(page));
    expect(shape.left).toBeLessThanOrEqual(1);
    await panel.getByTestId('page-layout-align-right').click();
    await expect(peekView(page)).toHaveAttribute('data-page-align', 'right');
    shape = await gaps(peekView(page));
    expect(shape.right).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);

    // It belongs to the page: in a tab too, in percent of that view.
    await peek.getByTestId('peek-menu').click();
    await page.getByRole('menuitem', { name: 'Open in new tab' }).click();
    await expectMainPage(page, 'Tuần 2');
    await expect(mainView(page)).toHaveAttribute('data-page-width', '80');
    await expect(mainView(page)).toHaveAttribute('data-page-align', 'right');
    shape = await gaps(mainView(page));
    expect(shape.width).toBeCloseTo(0.8, 2);
    expect(shape.right).toBeLessThanOrEqual(1);

    // The main view's panel shows it; Default brings back the reading column, centred.
    await page.getByTestId('page-menu').click();
    await page.getByTestId('page-layout-open').click();
    await expect(panel.getByTestId('page-layout-width-value')).toHaveText('80 %');
    await expect(panel.getByTestId('page-layout-align-right')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await panel.getByTestId('page-layout-default').click();
    await expect(panel.getByTestId('page-layout-width-value')).toHaveText('Default');
    await expect(mainView(page)).not.toHaveAttribute('data-page-width');
    await expect(mainView(page)).not.toHaveAttribute('data-page-align');
    expect(Math.abs((await column(mainView(page))) - inTab)).toBeLessThanOrEqual(1);
    shape = await gaps(mainView(page));
    expect(Math.abs(shape.left - shape.right)).toBeLessThanOrEqual(1);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
