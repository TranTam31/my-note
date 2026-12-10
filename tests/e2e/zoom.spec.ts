// Zoom of note pages (PLAN.md P13.3): Ctrl +/−/0 and Ctrl+scroll zoom the page column only, with
// Chrome's indicator in the bar; the level is kept for this device. Under zoom, clicks, selection,
// the slash menu and block selection land where they should. Web tabs: web-tabs.spec.ts.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp } from './helpers/app';
import { focusEnd, waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

const indicator = (page: Page) => page.getByTestId('zoom-indicator');

/** The zoom the page column is drawn at. */
function columnZoom(view: Locator): Promise<number> {
  return view.evaluate(
    (element) =>
      (element.firstElementChild as HTMLElement & { currentCSSZoom: number }).currentCSSZoom,
  );
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error('not shown');
  return found;
}

function savedZoom(profile: string): unknown {
  try {
    return (
      JSON.parse(readFileSync(join(profile, 'ui-state.json'), 'utf8')) as Record<string, unknown>
    ).pageZoom;
  } catch {
    return undefined;
  }
}

test('Ctrl +/−/0, Ctrl+scroll and the indicator zoom note pages only; the level is kept', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Zoomed');
  });
  let launched = await launchApp({ userDataDir: profile });
  try {
    let page = launched.page;
    await waitForWorkspace(page);
    await sidebarRow(page, 'Zoomed').click();
    await expectMainPage(page, 'Zoomed');
    const view = mainView(page);
    const sidebarBefore = await box(page.getByTestId('sidebar'));
    const tabRowBefore = await box(page.getByTestId('title-bar'));
    const barBefore = await box(page.getByTestId('view-bar'));
    const titleBefore = await box(view.getByTestId('page-title'));
    await expect(indicator(page)).toHaveCount(0);

    // A key zooms in one step; the indicator opens with the level, then folds to the magnifier.
    await page.keyboard.press('Control+=');
    expect(await columnZoom(view)).toBeCloseTo(1.1);
    await expect(indicator(page)).toHaveAttribute('data-zoom', '110');
    await expect(indicator(page)).toHaveAttribute('data-open', 'true');
    await expect(indicator(page)).toContainText('110 %');
    await expect(indicator(page)).not.toHaveAttribute('data-open', /.*/, { timeout: 4000 });
    await expect(page.getByTestId('zoom-pill')).toBeVisible();

    // Only the page area: the sidebar, the tab row and the bar keep their size; the page grows.
    expect(await box(page.getByTestId('sidebar'))).toEqual(sidebarBefore);
    expect(await box(page.getByTestId('title-bar'))).toEqual(tabRowBefore);
    expect((await box(page.getByTestId('view-bar'))).height).toBe(barBefore.height);
    expect((await box(view.getByTestId('page-title'))).height).toBeCloseTo(
      titleBefore.height * 1.1,
      0,
    );

    // Out two steps, and Ctrl+0 back to 100 %: the indicator goes once it folds.
    await page.keyboard.press('Control+-');
    await page.keyboard.press('Control+-');
    await expect(indicator(page)).toHaveAttribute('data-zoom', '90');
    await page.keyboard.press('Control+0');
    expect(await columnZoom(view)).toBe(1);
    await expect(indicator(page)).toHaveCount(0, { timeout: 4000 });

    // Ctrl+scroll over the page: one notch, one step. Over the sidebar it does nothing.
    const title = await box(view.getByTestId('page-title'));
    await page.mouse.move(title.x + 20, title.y + title.height + 60);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await expect(indicator(page)).toHaveAttribute('data-zoom', '110');
    await page.mouse.wheel(0, -100);
    await expect(indicator(page)).toHaveAttribute('data-zoom', '125');
    await page.mouse.wheel(0, 100);
    await expect(indicator(page)).toHaveAttribute('data-zoom', '110');
    const sidebar = await box(page.getByTestId('sidebar'));
    await page.mouse.move(sidebar.x + 40, sidebar.y + sidebar.height / 2);
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect(indicator(page)).toHaveAttribute('data-zoom', '110');

    // A click on the pill keeps the controls open; −, + and Reset work; a click away closes them.
    await expect(indicator(page)).not.toHaveAttribute('data-open', /.*/, { timeout: 4000 });
    await page.getByTestId('zoom-pill').click();
    await page.mouse.move(sidebar.x + 40, sidebar.y + 40);
    await page.waitForTimeout(1800);
    await expect(indicator(page)).toHaveAttribute('data-open', 'true');
    await page.getByTestId('zoom-in').click();
    await expect(indicator(page)).toHaveAttribute('data-zoom', '125');
    await page.getByTestId('zoom-out').click();
    await page.getByTestId('zoom-out').click();
    await expect(indicator(page)).toHaveAttribute('data-zoom', '100');
    await page.getByTestId('zoom-in').click();
    await page.getByTestId('zoom-reset').click();
    expect(await columnZoom(view)).toBe(1);
    await view.getByTestId('page-title').click();
    await expect(indicator(page)).toHaveCount(0, { timeout: 4000 });

    // The page menu has the same controls.
    await page.getByTestId('page-menu').click();
    await page.getByTestId('page-zoom-in').click();
    await page.getByTestId('page-menu').click();
    await page.getByTestId('page-zoom-in').click();
    await page.getByTestId('page-menu').click();
    await page.getByTestId('page-zoom-in').click();
    await expect(indicator(page)).toHaveAttribute('data-zoom', '150');
    await page.getByTestId('page-menu').click();
    await expect(page.getByTestId('page-zoom-reset')).toContainText('150 %');
    await page.keyboard.press('Escape');

    // Kept for this device: the next start shows pages at 150 %.
    await expect.poll(() => savedZoom(profile)).toBe(1.5);
    await launched.close();
    launched = await launchApp({ userDataDir: profile });
    page = launched.page;
    await waitForWorkspace(page);
    await expectMainPage(page, 'Zoomed');
    expect(await columnZoom(mainView(page))).toBe(1.5);
    await expect(indicator(page)).toHaveAttribute('data-zoom', '150');
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** Where a run of characters of the first line is on screen. */
function textRect(view: Locator, start: number, end: number) {
  return view.evaluate(
    (element, [from, to]) => {
      const text = element.querySelector('.bn-editor .bn-inline-content')!.firstChild!;
      const range = document.createRange();
      range.setStart(text, from!);
      range.setEnd(text, to!);
      const rect = range.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    },
    [start, end],
  );
}

test('at 150 % clicks, selections, the slash menu and selected blocks land where they should', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Zoomed');
  });
  const launched = await launchApp({ userDataDir: profile });
  try {
    const { page } = launched;
    await waitForWorkspace(page);
    await sidebarRow(page, 'Zoomed').click();
    await expectMainPage(page, 'Zoomed');
    const view = mainView(page);
    await focusEnd(page);
    await page.keyboard.type('Alpha beta gamma');
    for (let i = 0; i < 3; i += 1) await page.keyboard.press('Control+=');
    expect(await columnZoom(view)).toBe(1.5);
    const line = view.locator('.bn-editor .bn-inline-content').first();

    // A click between "b" and "eta" puts the caret there.
    const b = await textRect(view, 6, 7);
    await page.mouse.click(b.right, (b.top + b.bottom) / 2);
    await page.keyboard.type('X');
    await expect(line).toHaveText('Alpha bXeta gamma');

    // A drag over "gamma" selects it.
    const gamma = await textRect(view, 12, 17);
    await page.mouse.move(gamma.left + 1, (gamma.top + gamma.bottom) / 2);
    await page.mouse.down();
    await page.mouse.move((gamma.left + gamma.right) / 2, (gamma.top + gamma.bottom) / 2, {
      steps: 4,
    });
    await page.mouse.move(gamma.right + 2, (gamma.top + gamma.bottom) / 2, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.type('Z');
    await expect(line).toHaveText('Alpha bXeta Z');

    // The slash menu opens under the "/", at its usual width.
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    const menu = page.locator('.bn-suggestion-menu');
    await expect(menu).toBeVisible();
    const slash = await box(page.locator('.bn-suggestion-decorator'));
    const menuBox = await box(menu);
    expect(Math.abs(menuBox.x - slash.x)).toBeLessThan(4);
    expect(menuBox.y).toBeGreaterThan(slash.y + slash.height);
    expect(menuBox.y).toBeLessThan(slash.y + slash.height + 30);
    expect(menuBox.width).toBeLessThan(700);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');

    // A selected block's tint covers the block (it reaches 4 pixels past each side, zoomed).
    await line.click();
    await page.keyboard.press('Escape');
    await expect(view.getByTestId('selection-tint')).toHaveCount(1);
    const tint = await box(view.getByTestId('selection-tint'));
    const block = await box(view.locator('.bn-block-outer').first().locator('.bn-block').first());
    expect(Math.abs(tint.x - (block.x - 6))).toBeLessThan(2);
    expect(Math.abs(tint.width - (block.width + 12))).toBeLessThan(2);
    expect(tint.y).toBeGreaterThan(block.y);
    expect(tint.y + tint.height).toBeLessThan(block.y + block.height);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
