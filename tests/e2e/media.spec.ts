// Media (PLAN.md P6): screenshots, files and drops stored as assets (P6.1, P6.2); the link menu,
// previews, bookmarks, embeds and web mentions (P6.3–P6.5); A10: a YouTube mention keeps its
// metadata and reads offline. The web is a local server the app is pointed at in test builds.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, mockDialogs, type LaunchedApp } from './helpers/app';
import { endUndoStep, waitForSaved, waitForWorkspace } from './helpers/editor';
import { mainView } from './helpers/pages';

/** 1×1 PNGs that the browser can decode. */
const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const GRAY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const ARTICLE = 'https://news.example/bai-viet';

let launched: LaunchedApp | null = null;
let scratch: string | null = null;
let web: { server: Server; origin: string; requests: string[] } | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  if (web) {
    web.server.closeAllConnections();
    await new Promise<void>((resolve) => web!.server.close(() => resolve()));
  }
  web = null;
  if (scratch) rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  scratch = null;
});

/** A stand-in for the web: YouTube's oEmbed, a thumbnail, an article page with an image. */
async function startWeb(): Promise<{ server: Server; origin: string; requests: string[] }> {
  const requests: string[] = [];
  const oembed = new URL('https://www.youtube.com/oembed');
  oembed.searchParams.set('format', 'json');
  oembed.searchParams.set('url', VIDEO);
  const server = createServer((request, response) => {
    const original = decodeURIComponent((request.url ?? '/').slice(1));
    requests.push(original);
    if (original === oembed.href) {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          title: 'Never Gonna Give You Up',
          author_name: 'Rick Astley',
          provider_name: 'YouTube',
          thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        }),
      );
    } else if (original.endsWith('.jpg') || original.endsWith('.png')) {
      response.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(RED_PNG);
    } else if (original === ARTICLE) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(
        '<html><head><meta property="og:title" content="Bài viết hay">' +
          '<meta property="og:description" content="Mô tả ngắn">' +
          '<meta property="og:site_name" content="Tin tức">' +
          '<meta property="og:image" content="/cover.png"></head><body></body></html>',
      );
    } else {
      response.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}`, requests };
}

async function start(options: { web?: boolean; userDataDir?: string } = {}): Promise<Page> {
  if (options.web) web = await startWeb();
  launched = await launchApp({
    ...(options.userDataDir ? { userDataDir: options.userDataDir } : {}),
    env: web ? { MYNOTE_E2E_FAKE_WEB: web.origin } : {},
  });
  await waitForWorkspace(launched.page);
  return launched.page;
}

/** Restarts with the same profile, without the stand-in web: nothing remote is reachable. */
async function restartOffline(): Promise<Page> {
  const userDataDir = launched!.userDataDir;
  await launched!.app.close();
  scratch ??= userDataDir;
  launched = await launchApp({ userDataDir });
  await waitForWorkspace(launched.page);
  return launched.page;
}

/** A paste event carrying files and text, as a screenshot tool or a browser would. */
async function paste(
  page: Page,
  data: { files?: { name: string; type: string; bytes: number[] }[]; text?: string },
): Promise<void> {
  await page.evaluate(({ files, text }) => {
    const transfer = new DataTransfer();
    for (const f of files ?? []) {
      transfer.items.add(new File([new Uint8Array(f.bytes)], f.name, { type: f.type }));
    }
    if (text !== undefined) transfer.setData('text/plain', text);
    (document.activeElement ?? document.body).dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  }, data);
}

const png = (name: string, bytes: Buffer) => ({ name, type: 'image/png', bytes: [...bytes] });

async function expectLoaded(image: Locator): Promise<void> {
  await expect
    .poll(() => image.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0)))
    .toBeGreaterThan(0);
}

function assetFiles(userDataDir: string): string[] {
  const root = join(userDataDir, 'workspace', 'assets');
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((d) => d !== '.staging')
    .flatMap((d) => readdirSync(join(root, d)));
}

async function blockedRequests(): Promise<string[]> {
  return launched!.app.evaluate(
    () =>
      (globalThis as unknown as { __mynote: { blockedRequests: string[] } }).__mynote
        .blockedRequests,
  );
}

/** A new line after the last block that holds text (media blocks have no caret). */
async function newLine(page: Page): Promise<void> {
  await mainView(page)
    .locator('.bn-editor [data-node-type="blockOuter"]')
    .filter({ has: page.locator('.bn-inline-content') })
    .last()
    .locator('.bn-inline-content')
    .first()
    .click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
}

test('a pasted screenshot is stored once, undone in one step, and shown after a restart', async () => {
  const page = await start();
  await newLine(page);
  await paste(page, { files: [png('', RED_PNG)] });
  const images = mainView(page).getByTestId('image-block');
  await expect(images).toHaveCount(1);
  await expectLoaded(images.locator('img'));
  await waitForSaved(page);
  expect(assetFiles(launched!.userDataDir)).toEqual([
    createHash('sha256').update(RED_PNG).digest('hex'),
  ]);

  // The same bytes again: a second block, the same stored file.
  await endUndoStep(page);
  await newLine(page);
  await paste(page, { files: [png('again.png', RED_PNG)] });
  await expect(images).toHaveCount(2);
  await waitForSaved(page);
  expect(assetFiles(launched!.userDataDir)).toHaveLength(1);

  // Two files in one paste are one undo step.
  await endUndoStep(page);
  await paste(page, { files: [png('a.png', GRAY_PNG), png('b.png', RED_PNG)] });
  await expect(images).toHaveCount(4);
  await endUndoStep(page);
  await page.keyboard.press('Control+z');
  await expect(images).toHaveCount(2);
  await waitForSaved(page);

  // Text that comes with a picture of itself (Word, browsers) pastes as text.
  await newLine(page);
  await paste(page, { files: [png('render.png', GRAY_PNG)], text: 'Chỉ là chữ' });
  await expect(mainView(page).getByText('Chỉ là chữ')).toBeVisible();
  await expect(images).toHaveCount(2);
  await waitForSaved(page);

  const after = await restartOffline();
  const restored = mainView(after).getByTestId('image-block');
  await expect(restored).toHaveCount(2);
  await expectLoaded(restored.first().locator('img'));
  expect(await blockedRequests()).toEqual([]);
});

test('/image, /file, Save a copy… and Show in folder', async () => {
  const page = await start();
  scratch = mkdtempSync(join(tmpdir(), 'mynote-e2e-files-'));
  const imagePath = join(scratch, 'Ảnh.png');
  writeFileSync(imagePath, GRAY_PNG);
  const filePath = join(scratch, 'Báo cáo.pdf');
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 1)]);
  writeFileSync(filePath, pdf);

  await mockDialogs(launched!.app, { open: [imagePath] });
  await newLine(page);
  await page.keyboard.type('/image');
  await page.keyboard.press('Enter');
  const image = mainView(page).getByTestId('image-block');
  await expect(image).toHaveCount(1);
  await expectLoaded(image.locator('img'));

  // Captions are added from the hover button and saved like any change (images.spec.ts).
  // A 1×1 picture: the resize bar covers it, so the hover goes through.
  await image.locator('img').hover({ force: true });
  await image.getByTestId('image-add-caption').click();
  await page.getByTestId('caption-input').fill('Biểu đồ quý 3');
  await page.keyboard.press('Enter');
  await expect(image.getByTestId('image-caption')).toHaveText('Biểu đồ quý 3');

  await mockDialogs(launched!.app, { open: [filePath] });
  await newLine(page);
  await page.keyboard.type('/file');
  await page.keyboard.press('Enter');
  const file = mainView(page).getByTestId('file-block');
  await expect(file).toContainText('Báo cáo.pdf');
  await expect(file).toContainText('2.0 KB');
  await waitForSaved(page);

  const copy = join(scratch, 'copy.pdf');
  await mockDialogs(launched!.app, { save: copy });
  await file.getByTestId('file-save-copy').click();
  await expect.poll(() => existsSync(copy)).toBe(true);
  expect(readFileSync(copy).equals(pdf)).toBe(true);

  await launched!.app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { shown: string[] };
    g.shown = [];
    shell.showItemInFolder = (path: string) => void g.shown.push(path);
  });
  await file.getByTestId('file-show-in-folder').click();
  const shown = await launched!.app.evaluate(
    () => (globalThis as unknown as { shown: string[] }).shown,
  );
  expect(shown).toHaveLength(1);
  expect(shown[0]).toContain(createHash('sha256').update(pdf).digest('hex'));

  // A cancelled dialog adds nothing.
  await mockDialogs(launched!.app, {});
  await newLine(page);
  await page.keyboard.type('/file');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  await expect(file).toHaveCount(1);
});

test('an image is copied from its hover button and pastes back as an image', async () => {
  const page = await start();
  scratch = mkdtempSync(join(tmpdir(), 'mynote-e2e-files-'));
  const imagePath = join(scratch, 'Sơ đồ.png');
  writeFileSync(imagePath, GRAY_PNG);
  await mockDialogs(launched!.app, { open: [imagePath] });
  await newLine(page);
  await page.keyboard.type('/image');
  await page.keyboard.press('Enter');
  const images = mainView(page).getByTestId('image-block');
  await expect(images).toHaveCount(1);
  await expectLoaded(images.locator('img'));
  await waitForSaved(page);

  // Copy image puts the picture on the clipboard: pasting it makes a second image.
  await images.locator('img').hover({ force: true });
  await images.getByTestId('image-copy').click();
  await expect(images.getByTestId('image-copy')).toHaveAttribute('data-copied', 'true');
  await newLine(page);
  await page.keyboard.press('Control+v');
  await expect(images).toHaveCount(2);
  await expectLoaded(images.nth(1).locator('img'));
  await waitForSaved(page);
});

test('Ctrl+C on an image copies the picture, and MyNote pastes the block back', async () => {
  const page = await start();
  // A picture big enough to click without landing on its resize bar.
  const picture = Buffer.from(
    await launched!.app.evaluate(({ nativeImage }) => {
      const pixels = Buffer.alloc(120 * 80 * 4, 0x80);
      return nativeImage
        .createFromBitmap(pixels, { width: 120, height: 80 })
        .toPNG()
        .toString('base64');
    }),
    'base64',
  );
  scratch = mkdtempSync(join(tmpdir(), 'mynote-e2e-files-'));
  const imagePath = join(scratch, 'Sơ đồ.png');
  writeFileSync(imagePath, picture);
  await mockDialogs(launched!.app, { open: [imagePath] });
  await newLine(page);
  await page.keyboard.type('/image');
  await page.keyboard.press('Enter');
  const images = mainView(page).getByTestId('image-block');
  await expect(images).toHaveCount(1);
  await expectLoaded(images.locator('img'));
  await images.locator('img').hover();
  await images.getByTestId('image-add-caption').click();
  await page.getByTestId('caption-input').fill('Biểu đồ');
  await page.keyboard.press('Enter');
  await waitForSaved(page);

  /** The formats on the system clipboard, read from the main process. */
  const clipboardTypes = () =>
    launched!.app.evaluate(async ({ clipboard }) =>
      (await clipboard.read()).flatMap((item) => item.types),
    );
  /** The picture arrives a moment after the key (the main process writes it); never text. */
  const expectPicture = async () => {
    await expect.poll(async () => (await clipboardTypes()).includes('image/png')).toBe(true);
    expect(await clipboardTypes()).not.toContain('text/plain');
  };

  // A clicked image: the picture for other apps.
  await images.locator('img').click();
  await page.keyboard.press('Control+c');
  await expectPicture();
  await launched!.app.evaluate(({ clipboard }) => clipboard.writeText('-'));

  // Selected as a block: the same, and MyNote pastes the block back, caption included.
  await images.locator('img').click();
  await page.keyboard.press('Escape');
  const id = await images.evaluate((figure) =>
    figure.closest('.bn-block-outer')!.getAttribute('data-id')!,
  );
  await expect(page.locator('[data-role="main"]')).toHaveAttribute('data-block-selection', id);
  await page.keyboard.press('Control+c');
  await expectPicture();
  await page.keyboard.press('Escape');
  await newLine(page);
  await page.keyboard.press('Control+v');
  await expect(images).toHaveCount(2);
  await expect(images.nth(1).getByTestId('image-caption')).toHaveText('Biểu đồ');
  await expectLoaded(images.nth(1).locator('img'));
  await waitForSaved(page);
});

test('an image opens over the window, zooms at the pointer, moves and closes', async () => {
  const page = await start();
  // Larger than the window, so it opens fitted below its own size.
  const picture = Buffer.from(
    await launched!.app.evaluate(({ nativeImage }) => {
      const width = 3000;
      const height = 2000;
      const pixels = Buffer.alloc(width * height * 4);
      // Opaque: blue on the left third, red on the rest (Electron's bitmaps are BGRA).
      for (let i = 0; i < width * height; i++) {
        pixels[i * 4 + ((i % width) * 3 >= width ? 2 : 0)] = 0xc0;
        pixels[i * 4 + 3] = 0xff;
      }
      return nativeImage.createFromBitmap(pixels, { width, height }).toPNG().toString('base64');
    }),
    'base64',
  );
  scratch = mkdtempSync(join(tmpdir(), 'mynote-e2e-files-'));
  const imagePath = join(scratch, 'Bản đồ.png');
  writeFileSync(imagePath, picture);
  await mockDialogs(launched!.app, { open: [imagePath] });
  await newLine(page);
  await page.keyboard.type('/image');
  await page.keyboard.press('Enter');
  const image = mainView(page).getByTestId('image-block');
  await expectLoaded(image.locator('img'));

  // The hover button opens it fitted: the whole picture, below its own size.
  await image.locator('img').hover();
  await image.getByTestId('image-view').click();
  const viewer = page.getByTestId('image-viewer');
  const shown = viewer.getByTestId('image-viewer-picture');
  await expect(shown).toHaveAttribute('data-scale', /./);
  // The dialog opens with a short scale-in: measured during it, every box is a little off.
  await viewer.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((animation) => animation.finished)),
  );
  const scale = async () => Number(await shown.getAttribute('data-scale'));
  const fitted = await scale();
  expect(fitted).toBeLessThan(1);
  await expect(viewer.getByTestId('image-viewer-percent')).toHaveText(
    `${Math.round(fitted * 100)} %`,
  );
  const box = (await shown.boundingBox())!;
  const viewport =
    page.viewportSize() ??
    (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })));
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);

  // The wheel zooms at the pointer: the picture's point under it stays there.
  const at = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.5 };
  await page.mouse.move(at.x, at.y);
  const before = { x: (at.x - box.x) / box.width, y: (at.y - box.y) / box.height };
  await page.mouse.wheel(0, -400);
  await expect.poll(scale).toBeGreaterThan(fitted * 1.5);
  const zoomed = (await shown.boundingBox())!;
  expect((at.x - zoomed.x) / zoomed.width).toBeCloseTo(before.x, 2);
  expect((at.y - zoomed.y) / zoomed.height).toBeCloseTo(before.y, 2);

  // A drag moves it; a click on the picture does not close it.
  await page.mouse.down();
  await page.mouse.move(at.x - 120, at.y, { steps: 6 });
  await page.mouse.up();
  const moved = (await shown.boundingBox())!;
  // Its edges never come inside the window, so this drags towards the hidden part.
  expect(moved.x).toBeCloseTo(zoomed.x - 120, 0);
  await expect(viewer).toBeVisible();

  // The percentage puts it back to fitted; Escape closes and gives the focus back.
  await viewer.getByTestId('image-viewer-percent').click();
  await expect.poll(scale).toBeCloseTo(fitted, 3);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);

  // A double-click opens it too; a click on the dark area closes it.
  await image.locator('img').dblclick();
  await expect(viewer).toBeVisible();
  await expect(shown).toHaveAttribute('data-scale', /./);
  await page.mouse.click(viewport.width - 10, viewport.height - 10);
  await expect(viewer).toHaveCount(0);
});

test('files dropped on a block are inserted after it', async () => {
  const page = await start();
  const first = mainView(page).locator('.bn-editor [data-node-type="blockOuter"]').first();
  await first.locator('.bn-inline-content').click();
  await page.keyboard.type('Before');
  const box = (await first.boundingBox())!;
  await page.evaluate(
    ({ x, y, bytes }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], 'notes.txt', { type: 'text/plain' }));
      const target = document.elementFromPoint(x, y)!;
      for (const type of ['dragover', 'drop']) {
        target.dispatchEvent(
          new DragEvent(type, {
            dataTransfer: transfer,
            clientX: x,
            clientY: y,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    },
    { x: box.x + 20, y: box.y + box.height / 2, bytes: [...Buffer.from('Ghi chú\n')] },
  );
  const file = mainView(page).getByTestId('file-block');
  await expect(file).toContainText('notes.txt');
  const order = await mainView(page)
    .locator('.bn-editor [data-node-type="blockOuter"]')
    .evaluateAll((outers) =>
      outers.map((o) => (o.querySelector('[data-testid="file-block"]') ? 'file' : o.textContent)),
    );
  expect(order.slice(0, 2)).toEqual(['Before', 'file']);
  await waitForSaved(page);
});

test('A10: a pasted link offers a menu; previews are stored and read offline', async () => {
  const page = await start({ web: true });

  // Nothing is fetched before a choice, and typing closes the menu, keeping the link.
  await newLine(page);
  await paste(page, { text: ARTICLE });
  const menu = page.getByTestId('link-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('link-menu-embed')).toHaveCount(0);
  await page.keyboard.type(' ok');
  await expect(menu).toHaveCount(0);
  await expect(mainView(page).locator(`a[href="${ARTICLE}"]`)).toHaveCount(1);
  expect(web!.requests).toEqual([]);

  // Mention: the link becomes a web mention with YouTube's title.
  await newLine(page);
  await page.keyboard.type('Xem ');
  await paste(page, { text: VIDEO });
  await menu.getByTestId('link-menu-mention').click();
  const mention = mainView(page).getByTestId('web-mention');
  await expect(mention).toContainText('Never Gonna Give You Up');
  // A video mention shows YouTube's mark (drawn, not fetched); the thumbnail is in its card.
  await expect(mention.getByTestId('web-mention-icon').locator('svg')).toHaveCount(1);

  // Embed: a line holding only the link becomes the embed block.
  await newLine(page);
  await paste(page, { text: VIDEO });
  await menu.getByTestId('link-menu-embed').click();
  const embed = mainView(page).getByTestId('embed-block');
  await expect(embed.getByTestId('embed-title')).toHaveText('Never Gonna Give You Up');
  await expect(embed).toContainText('Rick Astley · YouTube');

  // Bookmark: title, description, site and image from the page.
  await newLine(page);
  await paste(page, { text: ARTICLE });
  await menu.getByTestId('link-menu-bookmark').click();
  const bookmark = mainView(page).getByTestId('bookmark-block');
  await expect(bookmark.getByTestId('bookmark-title')).toHaveText('Bài viết hay');
  await expect(bookmark).toContainText('Mô tả ngắn');
  await expect(bookmark).toContainText('Tin tức');
  await expectLoaded(bookmark.locator('img'));
  // ↻ fetches again only when asked.
  const before = web!.requests.length;
  await bookmark.getByTestId('preview-refresh').click();
  await expect.poll(() => web!.requests.length).toBeGreaterThan(before);
  await expect(bookmark.getByTestId('bookmark-title')).toHaveText('Bài viết hay');

  // A failed preview keeps the link and says why.
  const broken = 'https://broken.example/page';
  await newLine(page);
  await paste(page, { text: broken });
  await menu.getByTestId('link-menu-bookmark').click();
  await expect(page.getByText(/No preview: .*The link was kept\./)).toBeVisible();
  await expect(mainView(page).locator(`a[href="${broken}"]`)).toHaveCount(1);
  await waitForSaved(page);

  // Play opens the privacy-enhanced player in its own in-memory session (offline in tests).
  await embed.getByTestId('embed-play').click();
  await expect
    .poll(() =>
      launched!.app.evaluate(
        () =>
          (
            globalThis as unknown as {
              __mynote: { openedPlayers: { url: string; persistent: boolean }[] };
            }
          ).__mynote.openedPlayers,
      ),
    )
    .toEqual([
      {
        url: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1',
        partition: expect.stringMatching(/^player-/),
        persistent: false,
      },
    ]);
  const preload = await launched!.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .filter((w) => w.webContents.session.getStoragePath() === null)
      .map((w) => w.webContents.session.getPreloads().length),
  );
  expect(preload).toEqual([0]);

  // After a restart with the web gone, everything still reads from the workspace.
  const seen = web!.requests.length;
  const after = await restartOffline();
  await expect(mainView(after).getByTestId('web-mention')).toContainText('Never Gonna Give You Up');
  await expect(mainView(after).getByTestId('web-mention-source')).toHaveText('Rick Astley');
  await expect(mainView(after).getByTestId('embed-title')).toHaveText('Never Gonna Give You Up');
  await expectLoaded(mainView(after).getByTestId('embed-block').locator('img'));
  await expectLoaded(mainView(after).getByTestId('bookmark-block').locator('img'));
  expect(web!.requests.length).toBe(seen);
  expect(await blockedRequests()).toEqual([]);
});
