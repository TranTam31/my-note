// Web tabs (PLAN.md P12.2): a click on a link opens a private web tab in MyNote's tab strip.
// Test builds never reach the web: every request of a web tab goes to the local stand-in below
// (`MYNOTE_E2E_FAKE_WEB`), which gets the original address URL-encoded in its path. Addresses are
// made up; none is a video site. Pages are driven from the main process (`executeJavaScript`),
// since the page is a native view the test's window cannot reach.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeImport } from '@mynote/store';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

const LESSON = 'https://lessons.example/bai-giang-1';
const LESSON_2 = 'https://lessons.example/bai-giang-2';
const ARTICLE = 'https://news.example/bai-viet';
const DOWN = 'https://down.example/';
const FIND_PAGE = 'https://lessons.example/tim';
const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

const page1 = `<!doctype html><html><head><meta charset="utf-8"><title>Bài giảng đầu tiên</title>
<link rel="icon" href="/favicon.png"></head><body>
<h1>Bài giảng đầu tiên</h1>
<a id="next" href="/bai-giang-2">Tiếp</a>
<a id="popup" href="${ARTICLE}" target="_blank">Bài viết</a>
<a id="file" href="file:///C:/Windows/win.ini">Tệp</a>
<a id="app" href="zoommtg://zoom.example/join">Ứng dụng</a>
<a id="download" href="/tai-lieu.zip">Tải về</a>
<script>document.cookie = 'seen=1; path=/';</script>
</body></html>`;

interface Web {
  server: Server;
  origin: string;
  requests: string[];
}

let launched: LaunchedApp | null = null;
let web: Web | null = null;
const profiles: string[] = [];

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  web?.server.close();
  web = null;
  for (const dir of profiles.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

async function startWeb(): Promise<Web> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const original = decodeURIComponent((request.url ?? '/').slice(1));
    requests.push(original);
    const html = (body: string) =>
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(body);
    if (original === LESSON) html(page1);
    else if (original === LESSON_2) html('<title>Bài giảng thứ hai</title><h1>Hai</h1>');
    else if (original === ARTICLE) html('<title>Bài viết hay</title><p>Nội dung</p>');
    else if (original === FIND_PAGE) {
      html('<title>Tìm trong trang</title><p>Một hai ba. Hai lần hai.</p><p>HAI</p>');
    } else if (original.startsWith('https://www.google.com/search?q=')) {
      html('<title>Kết quả tìm kiếm</title>');
    } else if (original.endsWith('/favicon.png')) {
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(RED_PNG);
    } else if (original.endsWith('/tai-lieu.zip')) {
      response
        .writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="tai-lieu.zip"',
        })
        .end('PK');
    } else if (original === DOWN) {
      // A site that does not answer: the connection drops.
      request.socket.destroy();
    } else {
      response.writeHead(404, { 'Content-Type': 'text/html' }).end('<title>Not found</title>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}`, requests };
}

/** A page "Links" with a mention of the first lesson. */
function linksProfile(): string {
  const profile = preparedProfile((ws) => {
    writeImport(ws.db, {
      runId: randomUUID(),
      source: 'notion-html',
      name: 'Export.zip',
      parentId: ws.rootId,
      roots: [
        {
          id: randomUUID(),
          type: 'page',
          props: { title: 'Links' },
          content: null,
          children: [
            {
              id: randomUUID(),
              type: 'paragraph',
              props: {},
              content: [
                { type: 'text', text: 'Xem ', styles: {} },
                {
                  type: 'webMention',
                  url: LESSON,
                  title: 'Bài giảng đầu tiên',
                  provider: 'Lessons',
                },
              ],
              children: [],
            },
          ],
        },
      ],
      origins: [],
      report: {},
    });
  });
  profiles.push(profile);
  return profile;
}

/** A stand-in for `%LOCALAPPDATA%` with two Chrome profiles; nothing of a real profile. */
function fakeBrowsers(): string {
  const root = mkdtempSync(join(tmpdir(), 'mynote-e2e-browsers-'));
  profiles.push(root);
  const userData = join(root, 'Google', 'Chrome', 'User Data');
  mkdirSync(userData, { recursive: true });
  writeFileSync(
    join(userData, 'Local State'),
    JSON.stringify({
      profile: {
        info_cache: {
          Default: { name: 'Personal', profile_highlight_color: 0xffe0453a | 0 },
          'Profile 1': { name: 'Work', profile_highlight_color: 0xffd48a1c | 0 },
        },
      },
    }),
  );
  return root;
}

async function start(
  userDataDir = linksProfile(),
  env: Record<string, string> = {},
): Promise<Page> {
  web ??= await startWeb();
  launched = await launchApp({ userDataDir, env: { MYNOTE_E2E_FAKE_WEB: web.origin, ...env } });
  const page = launched.page;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Links').click();
  await expectMainPage(page, 'Links');
  return page;
}

function mention(page: Page): Locator {
  return mainView(page).getByTestId('web-mention').getByTestId('web-mention-title');
}

const activeTab = (page: Page) => page.locator('[data-testid="tab"][aria-selected="true"]');
const webView = (page: Page) => page.getByTestId('web-tab-view');

/** Runs script in the web page whose address starts with `prefix` (main process side). */
function inWebPage(prefix: string, script: string): Promise<unknown> {
  return launched!.app.evaluate(
    async ({ webContents }, { prefix, script }) => {
      const contents = webContents.getAllWebContents().find((c) => c.getURL().startsWith(prefix));
      if (!contents) throw new Error(`no web page at ${prefix}`);
      return contents.executeJavaScript(script, true);
    },
    { prefix, script },
  );
}

/** What web tabs refused, and the browser links recorded instead of opened. */
function records(): Promise<{
  refusedPermissions: string[];
  cancelledDownloads: string[];
  refusedNavigations: string[];
  openedLinks: string[];
}> {
  return launched!.app.evaluate(() => {
    const mynote = (
      globalThis as unknown as {
        __mynote: {
          openedLinks: string[];
          webTabs: {
            refusedPermissions: string[];
            cancelledDownloads: string[];
            refusedNavigations: string[];
          };
        };
      }
    ).__mynote;
    return { ...mynote.webTabs, openedLinks: mynote.openedLinks };
  });
}

interface ShownMenuItem {
  label: string;
  heading?: string;
  color?: string;
}

/** Native menus test builds were asked to show; `answers` are the ids they answer with, in turn. */
function nativeMenus(answers?: (string | null)[]): Promise<ShownMenuItem[][]> {
  return launched!.app.evaluate((_electron, answers) => {
    const menus = (
      globalThis as unknown as {
        __mynote: { nativeMenus: { shown: ShownMenuItem[][]; answers: (string | null)[] } };
      }
    ).__mynote.nativeMenus;
    if (answers) menus.answers.push(...answers);
    return menus.shown;
  }, answers);
}

/** How many web pages are alive in the main process. */
function webPageCount(): Promise<number> {
  return launched!.app.evaluate(
    ({ webContents }) =>
      webContents.getAllWebContents().filter((c) => /^https?:\/\/(?!127\.0\.0\.1)/.test(c.getURL()))
        .length,
  );
}

async function expectWebTab(page: Page, title: string, url: string): Promise<void> {
  await expect(activeTab(page)).toHaveAttribute('data-kind', 'web');
  await expect(activeTab(page)).toHaveAttribute('title', title);
  await expect(page.getByTestId('web-address')).toHaveAttribute('data-url', url);
  await expect(webView(page)).toHaveAttribute('data-state', 'page');
}

test('a click on a mention opens a web tab; its bar goes back, forward and to typed addresses', async () => {
  const page = await start();

  // A plain click: a web tab in front with the page's title and icon.
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  await expect(activeTab(page).getByTestId('tab-favicon')).toBeVisible();
  await expect(page.getByTestId('web-address')).toContainText('lessons.example');
  await expect(page.getByTestId('web-back')).toBeDisabled();

  // A link inside the page, then back and forward.
  await inWebPage(LESSON, "document.getElementById('next').click()");
  await expectWebTab(page, 'Bài giảng thứ hai', LESSON_2);
  await page.getByTestId('web-back').click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  await expect(page.getByTestId('web-forward')).toBeEnabled();
  await page.keyboard.press('Alt+ArrowRight');
  await expectWebTab(page, 'Bài giảng thứ hai', LESSON_2);

  // A typed address (https is added), then words (a web search, answered by the stand-in).
  await page.getByTestId('web-address').click();
  const input = page.getByTestId('web-address-input');
  await expect(input).toBeFocused();
  await input.fill('news.example/bai-viet');
  await input.press('Enter');
  await expectWebTab(page, 'Bài viết hay', ARTICLE);
  await page.keyboard.press('Control+l');
  await expect(input).toBeFocused();
  await input.fill('tiếng việt');
  await input.press('Enter');
  await expect(activeTab(page)).toHaveAttribute('title', 'Kết quả tìm kiếm');
  expect(web!.requests).toContain(
    `https://www.google.com/search?q=${encodeURIComponent('tiếng việt')}`,
  );

  // Other schemes are refused where they are typed.
  await page.keyboard.press('Control+l');
  await input.fill('file:///C:/Windows/win.ini');
  await input.press('Enter');
  await expect(page.getByTestId('notice').filter({ hasText: 'only web addresses' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(activeTab(page)).toHaveAttribute('title', 'Kết quả tìm kiếm');

  // Back to the page tab: Ctrl+click opens the browser (recorded), the middle button a web tab
  // behind.
  await page.locator('[data-testid="tab"][data-kind="page"]').click();
  await expectMainPage(page, 'Links');
  await mention(page).click({ modifiers: ['Control'] });
  await expect.poll(async () => (await records()).openedLinks).toEqual([LESSON]);
  await mention(page).click({ button: 'middle' });
  await expect(page.locator('[data-testid="tab"][data-kind="web"]')).toHaveCount(2);
  await expect(activeTab(page)).toHaveAttribute('data-kind', 'page');
  // It opens next to the active tab and loads behind, so its title is there before it is shown.
  await expect(page.locator('[data-testid="tab"][data-kind="web"]').first()).toHaveAttribute(
    'title',
    'Bài giảng đầu tiên',
  );

  // Ctrl+W closes a web tab and its page; Ctrl+Shift+T opens its address again.
  await page.locator('[data-testid="tab"][data-kind="web"]').first().click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  const pagesBefore = await webPageCount();
  await page.keyboard.press('Control+w');
  await expect(page.locator('[data-testid="tab"][data-kind="web"]')).toHaveCount(1);
  await expect.poll(webPageCount).toBe(pagesBefore - 1);
  await page.keyboard.press('Control+Shift+t');
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
});

test('the bar opens the page in a browser profile and clears data, with native menus', async () => {
  const page = await start(undefined, { MYNOTE_E2E_BROWSERS: fakeBrowsers() });
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  await expect(page.getByTestId('web-private')).toHaveCount(0);

  // Open in browser ▾: the profiles (sorted by name) and the incognito window; the second chosen.
  await nativeMenus(['1']);
  await page.getByTestId('web-open-outside').click();
  await expect
    .poll(async () => (await nativeMenus()).map((menu) => menu.map((item) => item.label)))
    .toEqual([['Personal', 'Work', 'Incognito window']]);
  expect((await nativeMenus())[0]![0]!.color).toBe('#e0453a');
  await expect
    .poll(() =>
      launched!.app.evaluate(
        () =>
          (globalThis as unknown as { __mynote: { openedInBrowsers: unknown[] } }).__mynote
            .openedInBrowsers,
      ),
    )
    .toEqual([{ browser: 'chrome', profile: 'Work', url: LESSON }]);
  expect((await records()).openedLinks).toEqual([]);
  // The page is never hidden for a native menu.
  await expect(webView(page)).not.toHaveAttribute('data-covered', 'true');
  await expect(page.getByTestId('web-snapshot')).toHaveCount(0);

  // ⋯ holds only Clear private data. Closed without a choice, nothing happens; chosen, it clears.
  await nativeMenus([null, '0']);
  await page.getByTestId('web-more').click();
  await expect.poll(async () => (await nativeMenus()).length).toBe(2);
  expect((await nativeMenus())[1]!.map((item) => item.label)).toEqual(['Clear private data']);
  expect(await inWebPage(LESSON, 'document.cookie')).toBe('seen=1');
  await page.getByTestId('web-more').click();
  await expect(page.getByTestId('notice').filter({ hasText: 'cleared' })).toBeVisible();
  expect(await inWebPage(LESSON, 'document.cookie')).toBe('');
});

test('the start page keeps saved sites: ★, Add site, edit, reorder, open, remove, after a restart', async () => {
  const page = await start();
  const tiles = page.getByTestId('saved-site');
  const names = () => page.getByTestId('saved-site-name');
  const dialog = page.getByTestId('site-dialog');

  // ★ on a page: the dialog has its title and address; saved, the star is filled.
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  await expect(page.getByTestId('web-save')).not.toHaveAttribute('data-saved');
  await page.getByTestId('web-save').click();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('site-title')).toHaveValue('Bài giảng đầu tiên');
  await expect(page.getByTestId('site-url')).toHaveValue(LESSON);
  await page.getByTestId('site-save').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('web-save')).toHaveAttribute('data-saved', 'true');

  // The start page lists it with the page's icon.
  await page.getByTestId('web-start').click();
  await expect(webView(page)).toHaveAttribute('data-state', 'start');
  await expect(names()).toHaveText(['Bài giảng đầu tiên']);
  await expect(tiles.first().getByTestId('site-icon')).toBeVisible();

  // Add site by hand: an address without https, a name; a refused scheme is explained.
  await page.getByTestId('saved-site-add').click();
  await page.getByTestId('site-url').fill('file:///C:/Windows/win.ini');
  await page.getByTestId('site-save').click();
  await expect(page.getByTestId('site-error')).toContainText('http and https');
  await page.getByTestId('site-url').fill('news.example/bai-viet');
  await page.getByTestId('site-title').fill('Tin tức');
  await page.getByTestId('site-save').click();
  await expect(names()).toHaveText(['Bài giảng đầu tiên', 'Tin tức']);
  await expect(tiles.nth(1)).toHaveAttribute('data-url', ARTICLE);
  await expect(tiles.nth(1).getByTestId('site-letter')).toHaveText('T');

  // Edit from ⋯.
  await tiles.nth(1).hover();
  await tiles.nth(1).getByTestId('saved-site-more').click();
  await page.getByTestId('saved-site-menu').getByTestId('site-edit').click();
  await page.getByTestId('site-title').fill('Báo');
  await page.getByTestId('site-save').click();
  await expect(names()).toHaveText(['Bài giảng đầu tiên', 'Báo']);

  // Drag the second tile before the first.
  await tiles.nth(1).dragTo(tiles.nth(0), { targetPosition: { x: 6, y: 30 } });
  await expect(names()).toHaveText(['Báo', 'Bài giảng đầu tiên']);

  // The middle button opens a web tab behind; a click opens the site in this tab.
  const webTabs = page.locator('[data-testid="tab"][data-kind="web"]');
  await expect(webTabs).toHaveCount(1);
  await tiles.nth(1).getByTestId('saved-site-open').click({ button: 'middle' });
  await expect(webTabs).toHaveCount(2);
  await expect(webView(page)).toHaveAttribute('data-state', 'start');
  await tiles.first().getByTestId('saved-site-open').click();
  await expectWebTab(page, 'Bài viết hay', ARTICLE);
  // A site saved without an icon is no longer starred as unsaved, and stays a letter (no icon).
  await expect(page.getByTestId('web-save')).toHaveAttribute('data-saved', 'true');

  // Remove from the ★'s dialog, then Undo puts it back where it was.
  await page.getByTestId('web-save').click();
  await page.getByTestId('site-remove').click();
  await expect(page.getByTestId('web-save')).not.toHaveAttribute('data-saved');
  const notice = page.getByTestId('notice').filter({ hasText: 'Removed “Báo”' });
  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('web-save')).toHaveAttribute('data-saved', 'true');
  await page.getByTestId('web-start').click();
  await expect(names()).toHaveText(['Báo', 'Bài giảng đầu tiên']);

  // Saved sites live in the workspace: after a restart they are there, in order, icon included.
  const userDataDir = launched!.userDataDir;
  await launched!.app.close();
  launched = null;
  const again = await start(userDataDir);
  await again.keyboard.press('Control+t');
  await again.keyboard.press('Enter');
  await expect(again.getByTestId('saved-site-name')).toHaveText(['Báo', 'Bài giảng đầu tiên']);
  await expect(again.getByTestId('saved-site').nth(1).getByTestId('site-icon')).toBeVisible();
});

test('web tabs refuse permissions, downloads and other schemes; new windows become tabs', async () => {
  const page = await start();
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);

  // A permission request is refused.
  const permission = await inWebPage(LESSON, 'Notification.requestPermission()');
  expect(permission).toBe('denied');
  await expect.poll(async () => (await records()).refusedPermissions).toContain('notifications');

  // A download is cancelled; the page stays.
  await inWebPage(LESSON, "document.getElementById('download').click()");
  await expect
    .poll(async () => (await records()).cancelledDownloads)
    .toEqual(['https://lessons.example/tai-lieu.zip']);
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);

  // App links are refused (never handed to the computer), and Chromium itself stops file: links
  // from a web page; the page stays.
  await inWebPage(LESSON, "document.getElementById('file').click()");
  await inWebPage(LESSON, "document.getElementById('app').click()");
  await expect
    .poll(async () => (await records()).refusedNavigations)
    .toEqual(['zoommtg://zoom.example/join']);
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);

  // A target-blank link opens a web tab in front.
  await inWebPage(LESSON, "document.getElementById('popup').click()");
  await expectWebTab(page, 'Bài viết hay', ARTICLE);
  await expect(page.locator('[data-testid="tab"][data-kind="web"]')).toHaveCount(2);

  // A site that cannot be reached: MyNote's error page, with Try again.
  await page.keyboard.press('Control+l');
  await page.getByTestId('web-address-input').fill(DOWN);
  await page.getByTestId('web-address-input').press('Enter');
  await expect(webView(page)).toHaveAttribute('data-state', 'error');
  await expect(page.getByTestId('web-error')).toContainText('could not be opened');
  const tries = web!.requests.filter((url) => url === DOWN).length;
  await page.getByTestId('web-retry').click();
  await expect.poll(() => web!.requests.filter((url) => url === DOWN).length).toBe(tries + 1);
  await expect(webView(page)).toHaveAttribute('data-state', 'error');

  // The session lives in memory only.
  const persistent = await launched!.app.evaluate(() =>
    (
      globalThis as unknown as { __mynoteWebTabs: { isPersistent(): boolean } }
    ).__mynoteWebTabs.isPersistent(),
  );
  expect(persistent).toBe(false);
});

test('the new-tab dialog opens web tabs; a dialog shows a snapshot; nothing is kept after a restart', async () => {
  const page = await start();

  // Ctrl+T: the start page is the first row, above the pages.
  await page.keyboard.press('Control+t');
  await expect(page.getByTestId('new-tab-modes')).toHaveCount(0);
  await expect(page.getByTestId('search-web-start')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('search-result').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(webView(page)).toHaveAttribute('data-state', 'start');
  await expect(activeTab(page)).toHaveAttribute('title', 'New web tab');
  const startInput = page.getByTestId('web-start-input');
  await expect(startInput).toBeFocused();
  await startInput.fill(LESSON);
  await startInput.press('Enter');
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);

  // Typing a page's name leaves the start page out; "web" finds it again. No address is offered.
  await page.keyboard.press('Control+t');
  await page.getByTestId('search-input').fill('Getting');
  await expect(page.getByTestId('search-result').first()).toContainText('Getting started');
  await expect(page.getByTestId('search-web-start')).toHaveCount(0);
  await page.getByTestId('search-input').fill('news.example/bai-viet');
  await expect(page.getByTestId('search-web-start')).toHaveCount(0);
  await page.getByTestId('search-input').fill('web');
  await expect(page.getByTestId('search-web-start')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(webView(page)).toHaveAttribute('data-state', 'start');
  await page.getByTestId('web-start-input').fill(ARTICLE);
  await page.getByTestId('web-start-input').press('Enter');
  await expectWebTab(page, 'Bài viết hay', ARTICLE);

  // A dialog over the page: the page is hidden and a picture of it shown, until it closes.
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('search-dialog')).toBeVisible();
  await expect(webView(page)).toHaveAttribute('data-covered', 'true');
  await expect(page.getByTestId('web-snapshot')).toBeVisible();
  const visible = () =>
    launched!.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.contentView.children.map((view) => view.getVisible()),
    );
  await expect.poll(visible).not.toContain(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('web-snapshot')).toHaveCount(0);
  await expect.poll(visible).toContain(true);

  // Keys pressed in the page reach MyNote: Ctrl+T opens the new-tab dialog.
  await launched!.app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL() === url)!;
    contents.focus();
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'T', modifiers: ['control'] });
  }, ARTICLE);
  await expect(page.getByTestId('search-dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // A cookie the first lesson set is seen by the second, on the same site, while MyNote runs.
  await page.getByTestId('web-address').click();
  await page.getByTestId('web-address-input').fill(LESSON_2);
  await page.getByTestId('web-address-input').press('Enter');
  await expectWebTab(page, 'Bài giảng thứ hai', LESSON_2);
  expect(await inWebPage(LESSON_2, 'document.cookie')).toBe('seen=1');

  // After a restart: page tabs only, and no cookie from the last run.
  const userDataDir = launched!.userDataDir;
  await launched!.app.close();
  launched = null;
  const again = await start(userDataDir);
  await expect(again.locator('[data-testid="tab"][data-kind="web"]')).toHaveCount(0);
  await again.keyboard.press('Control+t');
  await again.keyboard.press('Enter');
  await again.getByTestId('web-start-input').fill(LESSON_2);
  await again.getByTestId('web-start-input').press('Enter');
  await expectWebTab(again, 'Bài giảng thứ hai', LESSON_2);
  expect(await inWebPage(LESSON_2, 'document.cookie')).toBe('');
});

test('a web tab zooms its page per site, with the indicator; note pages keep their own zoom', async () => {
  const page = await start();
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  const zoomOf = (url: string) =>
    launched!.app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((c) => c.getURL() === url)!
          .getZoomFactor(),
      url,
    );
  const indicator = page.getByTestId('web-bar').getByTestId('zoom-indicator');
  await expect(indicator).toHaveCount(0);

  // A key in MyNote's bar zooms the page, not MyNote: the indicator in the address shows it.
  await page.keyboard.press('Control+=');
  await expect(indicator).toHaveAttribute('data-zoom', '110');
  await expect(indicator).toHaveAttribute('data-open', 'true');
  await expect.poll(() => zoomOf(LESSON)).toBeCloseTo(1.1);

  // Keys and Ctrl+scroll in the page itself (Electron reports the scroll as zoom-changed).
  await launched!.app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL() === url)!;
    contents.focus();
    contents.sendInputEvent({ type: 'keyDown', keyCode: '=', modifiers: ['control'] });
  }, LESSON);
  await expect(indicator).toHaveAttribute('data-zoom', '125');
  await launched!.app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL() === url)!;
    contents.emit('zoom-changed', {}, 'in');
  }, LESSON);
  await expect(indicator).toHaveAttribute('data-zoom', '150');
  await expect(indicator).toHaveAttribute('data-open', 'true');

  // Per site, as in Chrome: another page of the site keeps it, another site starts at 100 %.
  await inWebPage(LESSON, "document.getElementById('next').click()");
  await expectWebTab(page, 'Bài giảng thứ hai', LESSON_2);
  await expect(indicator).toHaveAttribute('data-zoom', '150');
  expect(await zoomOf(LESSON_2)).toBeCloseTo(1.5);
  await page.getByTestId('web-address').click();
  await page.getByTestId('web-address-input').fill(ARTICLE);
  await page.getByTestId('web-address-input').press('Enter');
  await expectWebTab(page, 'Bài viết hay', ARTICLE);
  expect(await zoomOf(ARTICLE)).toBe(1);
  await expect(indicator).toHaveCount(0, { timeout: 4000 });
  await page.getByTestId('web-back').click();
  await expectWebTab(page, 'Bài giảng thứ hai', LESSON_2);
  await expect(indicator).toHaveAttribute('data-zoom', '150');

  // Reset from the indicator; the note page was never zoomed.
  await indicator.getByTestId('zoom-pill').click();
  await indicator.getByTestId('zoom-reset').click();
  await expect.poll(() => zoomOf(LESSON_2)).toBe(1);
  await page.locator('[data-testid="tab"][data-kind="page"]').click();
  await expectMainPage(page, 'Links');
  await expect(page.getByTestId('view-bar').getByTestId('zoom-indicator')).toHaveCount(0);
  expect(
    await mainView(page).evaluate(
      (view) => (view.firstElementChild as HTMLElement & { currentCSSZoom: number }).currentCSSZoom,
    ),
  ).toBe(1);
});

test('keys pressed in a web page follow the shortcuts changed in Settings (§9.5)', async () => {
  const profile = linksProfile();
  const settingsPath = join(profile, 'settings.json');
  const settings = existsSync(settingsPath)
    ? (JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>)
    : {};
  writeFileSync(
    settingsPath,
    JSON.stringify({ ...settings, shortcuts: { newTab: ['Alt+KeyN'], zoomIn: ['F8'] } }),
  );
  const page = await start(profile);
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  await inWebPage(
    LESSON,
    "window.__keys = []; addEventListener('keydown', (e) => __keys.push(e.key.toLowerCase() + (e.ctrlKey ? '+ctrl' : '')));",
  );
  const pressInPage = (keyCode: string, modifiers: ('control' | 'alt')[]) =>
    launched!.app.evaluate(
      ({ webContents }, { url, keyCode, modifiers }) => {
        const contents = webContents.getAllWebContents().find((c) => c.getURL() === url)!;
        contents.focus();
        contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
      },
      { url: LESSON, keyCode, modifiers },
    );
  const zoom = () =>
    launched!.app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((c) => c.getURL() === url)!
          .getZoomFactor(),
      LESSON,
    );

  // The changed keys are taken from the page: Alt+N opens the new-tab dialog, F8 zooms in.
  await pressInPage('N', ['alt']);
  await expect(page.getByTestId('search-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-dialog')).toHaveCount(0);
  await pressInPage('F8', []);
  await expect.poll(zoom).toBeCloseTo(1.1);

  // The keys those commands had before are the page's now.
  await pressInPage('T', ['control']);
  await pressInPage('=', ['control']);
  await expect.poll(() => inWebPage(LESSON, 'window.__keys')).toEqual(['t+ctrl', '=+ctrl']);
  expect(await zoom()).toBeCloseTo(1.1);
  await expect(page.getByTestId('search-dialog')).toHaveCount(0);
});

test('a touchpad pinch magnifies a web page without laying it out again, up to 300 %', async () => {
  const page = await start();
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  // Chromium's own synthesized touchpad pinch, sent to the page from the main process.
  const pinch = (url: string, scaleFactor: number) =>
    launched!.app.evaluate(
      async ({ webContents }, { url, scaleFactor }) => {
        const contents = webContents.getAllWebContents().find((c) => c.getURL() === url)!;
        contents.debugger.attach('1.3');
        try {
          await contents.debugger.sendCommand('Input.synthesizePinchGesture', {
            x: 120,
            y: 120,
            scaleFactor,
            gestureSourceType: 'mouse',
          });
        } finally {
          contents.debugger.detach();
        }
      },
      { url, scaleFactor },
    );
  const visual = (url: string) => inWebPage(url, 'visualViewport.scale') as Promise<number>;
  const layoutWidth = () => inWebPage(LESSON, 'innerWidth') as Promise<number>;
  expect(await visual(LESSON)).toBe(1);
  const width = await layoutWidth();

  await pinch(LESSON, 2);
  await expect.poll(() => visual(LESSON)).toBeGreaterThan(1.8);
  // A magnifier: the page keeps its layout and its zoom, and no indicator shows.
  expect(await layoutWidth()).toBe(width);
  expect(
    await launched!.app.evaluate(
      ({ webContents }, url) =>
        webContents
          .getAllWebContents()
          .find((c) => c.getURL() === url)!
          .getZoomFactor(),
      LESSON,
    ),
  ).toBe(1);
  await expect(page.getByTestId('web-bar').getByTestId('zoom-indicator')).toHaveCount(0);
  await pinch(LESSON, 4);
  await expect.poll(() => visual(LESSON)).toBeCloseTo(3, 1);

  // The next page loaded may be pinched too.
  await inWebPage(LESSON, `document.getElementById('next').click()`);
  await expectWebTab(page, 'Bài giảng thứ hai', LESSON_2);
  await pinch(LESSON_2, 1.5);
  await expect.poll(() => visual(LESSON_2)).toBeGreaterThan(1.3);

  // The note page was never pinched.
  await page.locator('[data-testid="tab"][data-kind="page"]').click();
  await expectMainPage(page, 'Links');
  await expect(mainView(page)).not.toHaveAttribute('data-pinch');
});

test("Ctrl+F finds in a web page with Chromium's find; the bar moves the page down", async () => {
  const page = await start();
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  await inWebPage(LESSON, `location.href = '${FIND_PAGE}'`);
  await expectWebTab(page, 'Tìm trong trang', FIND_PAGE);
  const host = page.getByTestId('web-host');
  const before = (await host.boundingBox())!;
  // Where the page's native view is, from the main process.
  const pageBounds = () =>
    launched!.app.evaluate(({ BrowserWindow }, url) => {
      const views = BrowserWindow.getAllWindows()[0]!.contentView.children;
      const view = views.find(
        (child) =>
          'webContents' in child &&
          (child as Electron.WebContentsView).webContents.getURL() === url,
      );
      return view!.getBounds().y;
    }, FIND_PAGE);
  const yBefore = await pageBounds();

  // Ctrl+F pressed in the page itself reaches MyNote: the bar opens in a row under the address.
  await launched!.app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL() === url)!;
    contents.focus();
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'F', modifiers: ['control'] });
  }, FIND_PAGE);
  const bar = page.getByTestId('find-bar');
  await expect(bar).toBeVisible();
  await expect(page.getByTestId('find-input')).toBeFocused();
  await expect.poll(async () => (await host.boundingBox())!.y).toBeGreaterThan(before.y + 30);
  await expect.poll(pageBounds).toBeGreaterThan(yBefore + 30);

  // Chromium counts and steps; it wraps.
  const count = page.getByTestId('find-count');
  await page.keyboard.type('hai');
  await expect(count).toHaveText('1/4');
  await page.keyboard.press('Enter');
  await expect(count).toHaveText('2/4');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Shift+Enter');
  await expect(count).toHaveText('4/4');
  await page.keyboard.press('F3');
  await expect(count).toHaveText('1/4');
  // Match case goes to Chromium (P13.5b); whole words and accents are MyNote's own, not here.
  // Chromium starts the new search near the last match, so only the total is fixed.
  await page.keyboard.press('Alt+c');
  await expect(count).toHaveText(/^[12]\/2$/);
  await expect(page.getByTestId('find-option-wholeWord')).toBeDisabled();
  await expect(page.getByTestId('find-option-matchAccents')).toBeDisabled();
  await page.keyboard.press('Alt+w');
  await expect(page.getByTestId('find-option-wholeWord')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Alt+c');
  await expect(count).toHaveText(/^[1-4]\/4$/);
  await page.getByTestId('find-input').fill('không có');
  await expect(count).toHaveText('0/0');
  await page.getByTestId('find-input').fill('lần');
  await expect(count).toHaveText('1/1');

  // Escape closes the bar, leaves the match selected in the page, and gives the page its room.
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await expect.poll(() => inWebPage(FIND_PAGE, 'getSelection().toString()')).toBe('lần');
  await expect.poll(pageBounds).toBe(yBefore);
});

test('a web page goes full screen over the whole window and comes back', async () => {
  const page = await start();
  await mention(page).click();
  await expectWebTab(page, 'Bài giảng đầu tiên', LESSON);
  /** The page's native view and the window's content area, from the main process. */
  const geometry = () =>
    launched!.app.evaluate(({ BrowserWindow }, url) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      const view = window.contentView.children.find(
        (child) =>
          'webContents' in child &&
          (child as Electron.WebContentsView).webContents.getURL() === url,
      )!;
      const [width, height] = window.getContentSize();
      const children = window.contentView.children;
      return {
        view: view.getBounds(),
        window: { x: 0, y: 0, width: width!, height: height! },
        onTop: children[children.length - 1] === view,
        // Test windows stay off the screen, never full screen.
        offScreen: window.getBounds().x < -10000 && !window.isFullScreen(),
      };
    }, LESSON);
  const before = (await geometry()).view;
  expect(before.y).toBeGreaterThan(0);
  // Back in its place: where it was, reaching the window's right and bottom edges (a hidden test
  // window may come back from Electron's own full screen a couple of pixels larger).
  const placedUnderBar = (now: Awaited<ReturnType<typeof geometry>>) =>
    now.view.x === before.x &&
    now.view.y === before.y &&
    now.view.x + now.view.width === now.window.width &&
    now.view.y + now.view.height === now.window.height;

  // A video player's full screen button: allowed (not recorded as refused), over the whole window.
  const enter = "document.querySelector('h1').requestFullscreen().then(() => 'full')";
  expect(await inWebPage(LESSON, enter)).toBe('full');
  await expect
    .poll(async () => {
      const now = await geometry();
      return now.onTop && now.offScreen && JSON.stringify(now.view) === JSON.stringify(now.window);
    })
    .toBe(true);
  expect((await records()).refusedPermissions).not.toContain('fullscreen');

  // Escape in the page leaves full screen; the page goes back to its place under the bar.
  await launched!.app.evaluate(({ webContents }, url) => {
    const contents = webContents.getAllWebContents().find((c) => c.getURL() === url)!;
    contents.focus();
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  }, LESSON);
  await expect.poll(async () => placedUnderBar(await geometry())).toBe(true);
  expect(await inWebPage(LESSON, 'document.fullscreenElement === null')).toBe(true);

  // Switching to another tab while in full screen leaves it too.
  expect(await inWebPage(LESSON, enter)).toBe('full');
  await expect.poll(async () => (await geometry()).view.y).toBe(0);
  await page.locator('[data-testid="tab"][data-kind="page"]').first().click();
  await expectMainPage(page, 'Links');
  await expect.poll(() => inWebPage(LESSON, 'document.fullscreenElement === null')).toBe(true);
  await page.locator('[data-testid="tab"][data-kind="web"]').click();
  await expect.poll(async () => placedUnderBar(await geometry())).toBe(true);
});
