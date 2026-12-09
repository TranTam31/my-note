// Images as Notion shows them (PLAN.md P11.9): a bar on the right edge resizes the image and the
// width is kept; the caption line shows only once a caption is added from the hover button, and is
// edited in place.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, waitForSaved, waitForWorkspace } from './helpers/editor';
import { mainView } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

async function start(userDataDir?: string): Promise<Page> {
  launched = await launchApp(userDataDir ? { userDataDir } : {});
  await waitForWorkspace(launched.page);
  return launched.page;
}

async function restart(): Promise<Page> {
  const userDataDir = launched!.userDataDir;
  await launched!.app.close();
  launched = await launchApp({ userDataDir });
  await waitForWorkspace(launched.page);
  return launched.page;
}

/** A new line after the last block that holds text, then a pasted 600×300 picture there. */
async function pasteImage(page: Page): Promise<Locator> {
  await mainView(page)
    .locator('.bn-editor [data-node-type="blockOuter"]')
    .filter({ has: page.locator('.bn-inline-content') })
    .last()
    .locator('.bn-inline-content')
    .first()
    .click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 600;
    canvas.height = 300;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#4a90d9';
    context.fillRect(0, 0, 600, 300);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b!), 'image/png'),
    );
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'hinh.png', { type: 'image/png' }));
    (document.activeElement ?? document.body).dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  });
  const image = mainView(page).getByTestId('image-block').last();
  await expect
    .poll(() => image.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth))
    .toBe(600);
  return image;
}

/** Hovers an image near its bottom-left corner, clear of the controls at its top right. */
async function hoverImage(image: Locator): Promise<void> {
  const box = (await image.locator('img').boundingBox())!;
  await image.page().mouse.move(box.x + 4, box.y + box.height - 4);
}

/** Moves the mouse off every block. */
const mouseAway = (page: Page) => page.mouse.move(2, 2);

const frameWidth = (image: Locator) =>
  image.locator('img').evaluate((i) => Math.round(i.getBoundingClientRect().width));

/** Drags the resize bar of an image by `dx` pixels, in steps. */
async function dragBar(page: Page, image: Locator, dx: number): Promise<void> {
  await hoverImage(image);
  const bar = image.getByTestId('image-resize');
  const box = (await bar.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}

test('the bar on the right edge resizes an image, within limits, kept after a restart', async () => {
  let page = await start();
  let image = await pasteImage(page);
  await waitForSaved(page);
  expect(await frameWidth(image)).toBe(600);

  // The bar shows on hover, with the resize cursor.
  const bar = image.getByTestId('image-resize');
  await mouseAway(page);
  await expect(bar).toHaveCSS('opacity', '0');
  await hoverImage(image);
  await expect(bar).toHaveCSS('opacity', '1');
  await expect(bar).toHaveCSS('cursor', 'col-resize');

  await endUndoStep(page);
  await dragBar(page, image, -250);
  await expect.poll(() => frameWidth(image)).toBe(350);
  // Pressing the bar starts no box selection and selects nothing.
  await expect(page.locator('[data-role="main"]')).not.toHaveAttribute('data-block-selection');
  await waitForSaved(page);

  // Never narrower than the minimum, never wider than the text column.
  await endUndoStep(page);
  await dragBar(page, image, -600);
  await expect.poll(() => frameWidth(image)).toBe(40);
  await endUndoStep(page);
  await dragBar(page, image, 2_000);
  const column = await image.evaluate((figure) => Math.round(figure.getBoundingClientRect().width));
  await expect.poll(() => frameWidth(image)).toBe(column);
  expect(column).toBeGreaterThan(600);

  // Each drag is one undo step.
  await endUndoStep(page);
  await mainView(page).locator('.bn-inline-content').first().click();
  await page.keyboard.press('Control+z');
  await expect.poll(() => frameWidth(image)).toBe(40);
  await page.keyboard.press('Control+z');
  await expect.poll(() => frameWidth(image)).toBe(350);
  await waitForSaved(page);

  page = await restart();
  image = mainView(page).getByTestId('image-block');
  await expect.poll(() => frameWidth(image)).toBe(350);
});

test('a resized image inside a narrow column shrinks to fit and keeps its width', async () => {
  const page = await start();
  const image = await pasteImage(page);
  await endUndoStep(page);
  await dragBar(page, image, -100);
  await expect.poll(() => frameWidth(image)).toBe(500);
  await waitForSaved(page);

  // A narrower page column: the image fits it, and is back at its width when there is room.
  const view = mainView(page).locator('.bn-editor');
  await view.evaluate((editor: HTMLElement) => (editor.style.maxWidth = '300px'));
  await expect.poll(() => frameWidth(image)).toBeLessThanOrEqual(300);
  await view.evaluate((editor: HTMLElement) => (editor.style.maxWidth = ''));
  await expect.poll(() => frameWidth(image)).toBe(500);
});

test('the caption line shows only once a caption is added, and is edited in place', async () => {
  let page = await start();
  let image = await pasteImage(page);
  await waitForSaved(page);

  // No caption, no line; hovering offers one.
  await expect(image.getByTestId('image-caption')).toHaveCount(0);
  const add = image.getByTestId('image-add-caption');
  const tools = add.locator('..');
  await mouseAway(page);
  await expect(tools).toHaveCSS('opacity', '0');
  await hoverImage(image);
  await expect(tools).toHaveCSS('opacity', '1');
  await add.click();
  const input = image.getByTestId('caption-input');
  await expect(input).toBeFocused();

  // Typing goes to the caption, not the editor: Backspace and letters leave the image alone.
  await page.keyboard.type('Biểu đồ quý 3x');
  await page.keyboard.press('Backspace');
  await expect(mainView(page).getByTestId('image-block')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(image.getByTestId('image-caption')).toHaveText('Biểu đồ quý 3');
  await expect(add).toHaveCount(0);
  await waitForSaved(page);

  page = await restart();
  image = mainView(page).getByTestId('image-block');
  await expect(image.getByTestId('image-caption')).toHaveText('Biểu đồ quý 3');

  // Escape gives back what was there.
  await image.getByTestId('image-caption').click();
  await expect(image.getByTestId('caption-input')).toBeFocused();
  await page.keyboard.type('khác');
  await page.keyboard.press('Escape');
  await expect(image.getByTestId('image-caption')).toHaveText('Biểu đồ quý 3');

  // Cleared, the line goes away again; a click elsewhere also finishes.
  await image.getByTestId('image-caption').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await mainView(page).locator('.bn-inline-content').first().click();
  await expect(image.getByTestId('image-caption')).toHaveCount(0);
  await waitForSaved(page);

  page = await restart();
  await expect(mainView(page).getByTestId('image-block').getByTestId('image-caption')).toHaveCount(
    0,
  );
});
