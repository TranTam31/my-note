// The window's title bar (PLAN.md P13.1): the sidebar's head and the tab row are the top row,
// whose empty space moves the window while tabs and buttons keep the mouse; the window comes back
// with the size it had. Windows' own hit testing (drag, double-click to maximize) needs a visible
// window and a real mouse: it is a manual check (docs/RELEASE-CHECKLIST.md). Here, the regions.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator } from '@playwright/test';
import { launchApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { addPage, preparedProfile, sidebarRow, tabTitles } from './helpers/pages';

const region = (locator: Locator) =>
  locator.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'));

test('the top row is the title bar: its gaps move the window, tabs and buttons keep the mouse', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Alpha');
    addPage(ws, ws.rootId, 'Beta');
  });
  const launched = await launchApp({ userDataDir: profile });
  try {
    const { page } = launched;
    await waitForWorkspace(page);

    // The tab row and the sidebar's head are drag regions; what is in them is not.
    expect(await region(page.getByTestId('title-bar'))).toBe('drag');
    expect(await region(page.getByTestId('tab').first())).toBe('no-drag');
    expect(await region(page.getByTestId('new-tab'))).toBe('no-drag');
    const toggle = page.getByTestId('sidebar-toggle');
    expect(await region(toggle)).toBe('no-drag');
    expect(
      await toggle.evaluate((el) =>
        getComputedStyle(el.parentElement!).getPropertyValue('-webkit-app-region'),
      ),
    ).toBe('drag');
    expect(await region(page.getByTestId('workspace-menu'))).toBe('no-drag');

    // Tabs still reorder by dragging.
    for (const title of ['Alpha', 'Beta']) {
      await sidebarRow(page, title)
        .getByTestId('sidebar-link')
        .click({ modifiers: ['Control'] });
    }
    await expect(page.getByTestId('tab')).toHaveCount(3);
    // A tab opened behind goes right after the active one.
    await expect.poll(() => tabTitles(page)).toEqual(['Getting started', 'Beta', 'Alpha']);
    await page.getByTestId('tab').nth(2).dragTo(page.getByTestId('tab').nth(0));
    await expect.poll(() => tabTitles(page)).toEqual(['Alpha', 'Getting started', 'Beta']);

    // Layers drawn over the row take the mouse there: a tab's menu and a dialog's scrim.
    await page.getByTestId('tab').first().click({ button: 'right' });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    expect(await region(menu)).toBe('no-drag');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+k');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    expect(
      await dialog.evaluate((el) =>
        getComputedStyle(el.parentElement!).getPropertyValue('-webkit-app-region'),
      ),
    ).toBe('no-drag');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // Closed, the sidebar's head is no title bar any more; its open button in the row is a button.
    await page.keyboard.press('Control+\\');
    await expect(page.getByTestId('sidebar')).toHaveAttribute('data-state', 'closed');
    expect(await region(page.getByTestId('sidebar-open'))).toBe('no-drag');
    // (`none`, which Chromium reports as "no-drag", its initial value.)
    expect(
      await toggle.evaluate((el) =>
        getComputedStyle(el.parentElement!).getPropertyValue('-webkit-app-region'),
      ),
    ).not.toBe('drag');
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true });
  }
});

test('the window comes back with the size it had', async () => {
  const first = await launchApp();
  const profile = first.userDataDir;
  const settings = () =>
    JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')) as {
      window?: { width: number; height: number; maximized: boolean; x?: number };
    };
  let saved: ReturnType<typeof settings>['window'];
  try {
    await waitForWorkspace(first.page);
    await first.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.setSize(900, 650);
    });
    // Saved shortly after the change (as the window reports it: Electron may round it by a pixel
    // or two). Hidden test windows keep no position: they sit off-screen.
    await expect.poll(() => settings().window?.width ?? 0).toBeGreaterThanOrEqual(900);
    saved = settings().window;
    expect(saved).toMatchObject({ maximized: false });
    expect(saved).not.toHaveProperty('x');
    expect(saved!.width).toBeLessThanOrEqual(904);
    expect(saved!.height).toBeGreaterThanOrEqual(650);
    expect(saved!.height).toBeLessThanOrEqual(654);
  } finally {
    await first.app.close();
  }
  const again = await launchApp({ userDataDir: profile });
  try {
    await waitForWorkspace(again.page);
    const size = await again.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.getSize(),
    );
    expect(size[0]).toBeGreaterThanOrEqual(saved!.width);
    expect(size[0]).toBeLessThanOrEqual(saved!.width + 8);
    expect(size[1]).toBeGreaterThanOrEqual(saved!.height);
    expect(size[1]).toBeLessThanOrEqual(saved!.height + 8);
  } finally {
    await again.close();
  }
  // Opening and closing without a change does not grow it (Electron rounds sizes up at a
  // fractional display scale).
  expect(settings().window).toEqual(saved);
  rmSync(profile, { recursive: true, force: true });
});
