// Pinch zoom of note pages on a touchpad (PLAN.md P13.4): a magnifier over the page area that
// does not lay the page out again. The pinch is Chromium's own synthesized touchpad pinch
// (`Input.synthesizePinchGesture`, source "mouse"), which reaches the page as Chrome sends a real
// one: `wheel` events with `ctrlKey` and fractions of a pixel. Web tabs: web-tabs.spec.ts.
import { rmSync } from 'node:fs';
import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { launchApp } from './helpers/app';
import { focusEnd, waitForWorkspace } from './helpers/editor';
import { addPage, expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (!found) throw new Error('not shown');
  return found;
}

/** The pinch the view is drawn at (`data-pinch` on the scroll area), 1 without one. */
async function pinchOf(view: Locator): Promise<number> {
  return Number((await view.getAttribute('data-pinch')) ?? 1);
}

/** The zoom the page column is drawn at (Ctrl +/−, P13.3). */
function columnZoom(view: Locator): Promise<number> {
  return view.evaluate(
    (element) =>
      (element.firstElementChild as HTMLElement & { currentCSSZoom: number }).currentCSSZoom,
  );
}

function pinch(cdp: CDPSession, x: number, y: number, scaleFactor: number): Promise<unknown> {
  return cdp.send('Input.synthesizePinchGesture', {
    x,
    y,
    scaleFactor,
    gestureSourceType: 'mouse',
  });
}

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

async function openPage(page: Page, title: string): Promise<Locator> {
  await waitForWorkspace(page);
  await sidebarRow(page, title).click();
  await expectMainPage(page, title);
  return mainView(page);
}

test('a pinch magnifies the page area only, pans, and goes with Ctrl+0 or pinching back', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Pinched');
  });
  const launched = await launchApp({ userDataDir: profile });
  try {
    const { page } = launched;
    const view = await openPage(page, 'Pinched');
    await focusEnd(page);
    for (let i = 1; i <= 40; i += 1) {
      await page.keyboard.type(`Line ${i}`);
      await page.keyboard.press('Enter');
    }
    await view.evaluate((element) => (element.scrollTop = 0));
    const cdp = await launched.app.context().newCDPSession(page);
    const sidebarBefore = await box(page.getByTestId('sidebar'));
    const tabRowBefore = await box(page.getByTestId('title-bar'));
    const barBefore = await box(page.getByTestId('view-bar'));
    const frame = await box(view);
    const title = view.getByTestId('page-title');
    const titleBefore = await box(title);

    // Spreading two fingers over the title: the page is drawn larger around them, nothing else is.
    const at = { x: titleBefore.x + 40, y: titleBefore.y + titleBefore.height / 2 };
    await pinch(cdp, at.x, at.y, 2);
    await expect.poll(() => pinchOf(view)).toBeGreaterThan(1.8);
    const scale = await pinchOf(view);
    const titleAfter = await box(title);
    expect(titleAfter.height).toBeCloseTo(titleBefore.height * scale, 0);
    // What was under the fingers is still there.
    expect(Math.abs(titleAfter.x + 40 * scale - at.x)).toBeLessThan(3);
    expect(Math.abs(titleAfter.y + (titleBefore.height / 2) * scale - at.y)).toBeLessThan(3);
    // Not the layout: the page zoom is untouched and no indicator shows.
    expect(await columnZoom(view)).toBe(1);
    await expect(page.getByTestId('zoom-indicator')).toHaveCount(0);
    // Only the page area.
    expect(await box(page.getByTestId('sidebar'))).toEqual(sidebarBefore);
    expect(await box(page.getByTestId('title-bar'))).toEqual(tabRowBefore);
    expect(await box(page.getByTestId('view-bar'))).toEqual(barBefore);
    expect(await box(view.locator('xpath=..'))).toEqual(frame);

    // Scrolling moves the magnifier first, then the page.
    const scrolled = () => view.evaluate((element) => element.scrollTop);
    await page.mouse.move(frame.x + frame.width / 2, frame.y + frame.height / 2);
    const before = await box(title);
    await page.mouse.wheel(0, 100);
    await expect.poll(async () => (await box(title)).y).toBeCloseTo(before.y - 100, 0);
    expect(await scrolled()).toBe(0);
    for (let i = 0; i < 12; i += 1) await page.mouse.wheel(0, 100);
    await expect.poll(scrolled).toBeGreaterThan(0);
    expect(await pinchOf(view)).toBe(scale);

    // Ctrl+scroll is still the page zoom, magnified or not.
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect(page.getByTestId('zoom-indicator')).toHaveAttribute('data-zoom', '110');
    expect(await pinchOf(view)).toBe(scale);

    // Ctrl+0 takes both away.
    await page.keyboard.press('Control+0');
    await expect(view).not.toHaveAttribute('data-pinch');
    expect(await columnZoom(view)).toBe(1);
    expect(await view.evaluate((element) => element.style.transform)).toBe('');

    // Pinching back to 100 % takes it away too; a pinch over the sidebar does nothing.
    await pinch(cdp, at.x, frame.y + 100, 1.5);
    await expect.poll(() => pinchOf(view)).toBeGreaterThan(1.3);
    await pinch(cdp, at.x, frame.y + 100, 0.4);
    await expect(view).not.toHaveAttribute('data-pinch');
    await pinch(cdp, sidebarBefore.x + 40, sidebarBefore.y + 200, 2);
    await page.waitForTimeout(300);
    await expect(view).not.toHaveAttribute('data-pinch');
    expect(await box(page.getByTestId('sidebar'))).toEqual(sidebarBefore);
    expect(await columnZoom(view)).toBe(1);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('magnified, clicks, selections, menus and selected blocks land where they should', async () => {
  const profile = preparedProfile((ws) => {
    addPage(ws, ws.rootId, 'Pinched');
  });
  const launched = await launchApp({ userDataDir: profile });
  try {
    const { page } = launched;
    const view = await openPage(page, 'Pinched');
    await focusEnd(page);
    await page.keyboard.type('Alpha beta gamma');
    const cdp = await launched.app.context().newCDPSession(page);
    const first = await textRect(view, 0, 1);
    await pinch(cdp, first.left, first.top, 1.8);
    await expect.poll(() => pinchOf(view)).toBeGreaterThan(1.6);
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

    // The slash menu opens under the "/".
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    const menu = page.locator('.bn-suggestion-menu');
    await expect(menu).toBeVisible();
    const slash = await box(page.locator('.bn-suggestion-decorator'));
    const menuBox = await box(menu);
    expect(Math.abs(menuBox.x - slash.x)).toBeLessThan(6);
    expect(menuBox.y).toBeGreaterThan(slash.y + slash.height);
    expect(menuBox.y).toBeLessThan(slash.y + slash.height + 40);
    expect(menuBox.width).toBeLessThan(900);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Backspace');

    // A selected block's tint covers the block.
    await line.click();
    await page.keyboard.press('Escape');
    await expect(view.getByTestId('selection-tint')).toHaveCount(1);
    const tint = await box(view.getByTestId('selection-tint'));
    const block = await box(view.locator('.bn-block-outer').first().locator('.bn-block').first());
    expect(tint.x).toBeLessThan(block.x);
    expect(tint.x).toBeGreaterThan(block.x - 20);
    expect(tint.x + tint.width).toBeGreaterThan(block.x + block.width);
    expect(tint.x + tint.width).toBeLessThan(block.x + block.width + 20);
    expect(tint.y).toBeGreaterThan(block.y);
    expect(tint.y + tint.height).toBeLessThan(block.y + block.height);

    // A box dragged from empty space selects the block it crosses, drawn where the mouse went.
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    const frame = await box(view.locator('xpath=..'));
    const lineBox = await box(line);
    const startX = Math.max(frame.x + 4, block.x - 30);
    await page.mouse.move(startX, lineBox.y - 30);
    await page.mouse.down();
    await page.mouse.move(lineBox.x + 40, lineBox.y + lineBox.height / 2, { steps: 6 });
    const drawn = await box(page.getByTestId('selection-box'));
    expect(Math.abs(drawn.x - startX)).toBeLessThan(3);
    expect(Math.abs(drawn.y - (lineBox.y - 30))).toBeLessThan(3);
    expect(Math.abs(drawn.x + drawn.width - (lineBox.x + 40))).toBeLessThan(3);
    await page.mouse.up();
    await expect(view.getByTestId('selection-tint')).toHaveCount(1);

    // A popover opened inside the page (a code block's language) opens at its button, magnified
    // with the page, and moved up as far as it must to stay in the window.
    await focusEnd(page);
    await page.keyboard.press('Enter');
    await page.keyboard.type('```');
    await page.keyboard.type('let a = 1;');
    const language = page.getByTestId('code-language');
    await view.locator('pre').last().hover();
    await language.click();
    const picker = page.getByTestId('code-language-picker');
    await expect(picker).toBeVisible();
    const button = await box(language);
    const pickerBox = await box(picker);
    expect(Math.abs(pickerBox.x - button.x)).toBeLessThan(3);
    const windowHeight = await page.evaluate(() => window.innerHeight);
    expect(pickerBox.y).toBeGreaterThan(0);
    expect(pickerBox.y + pickerBox.height).toBeLessThan(windowHeight);
  } finally {
    await launched.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
