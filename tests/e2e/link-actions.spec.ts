// What every link offers (PLAN.md P12.1): the right-click menu on a mention, a bookmark and a link
// in text (open in the browser, Open link as ▸ a browser profile, Copy link; for mentions Show as
// and Remove link), Copy link in the mention's card, and Ctrl+K finding a mention by its address. Test builds read a stand-in for
// `%LOCALAPPDATA%` (`MYNOTE_E2E_BROWSERS`), never the computer's own browsers, and record what
// they are asked to open instead of starting a browser.
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeImport } from '@mynote/store';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, waitForSaved, waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

// Made-up sites only: no YouTube address, so nothing here is treated as a video.
const LESSON = 'https://lessons.example/bai-giang-1';
const ARTICLE = 'https://news.example/bai-viet';

let launched: LaunchedApp | null = null;
const dirs: string[] = [];

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A stand-in for `%LOCALAPPDATA%` with two Chrome profiles; nothing of a real profile. */
function fakeBrowsers(): string {
  const root = mkdtempSync(join(tmpdir(), 'mynote-e2e-browsers-'));
  dirs.push(root);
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

/** A page with a lesson mention after some text, an article mention alone on its line, a link and a bookmark. */
function linksProfile(): string {
  const plain = (text: string) => ({ type: 'text', text, styles: {} });
  const paragraph = (content: unknown[]) => ({
    id: randomUUID(),
    type: 'paragraph',
    props: {},
    content,
    children: [],
  });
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
            paragraph([
              plain('Xem '),
              {
                type: 'webMention',
                url: LESSON,
                title: 'Bài giảng đầu tiên',
                author: 'Thầy Minh',
                provider: 'Lessons',
              },
            ]),
            paragraph([
              {
                type: 'webMention',
                url: ARTICLE,
                title: 'Bài viết hay',
                provider: 'Tin tức',
                description: 'Mô tả ngắn',
              },
            ]),
            paragraph([
              plain('Đọc '),
              { type: 'link', href: ARTICLE, content: [plain('bài này')] },
            ]),
            {
              id: randomUUID(),
              type: 'bookmark',
              props: { url: ARTICLE, title: 'Dấu trang' },
              content: null,
              children: [],
            },
            paragraph([plain('Cuối')]),
          ],
        },
      ],
      origins: [],
      report: {},
    });
  });
  dirs.push(profile);
  return profile;
}

async function start(options: { browsers: boolean }): Promise<Page> {
  launched = await launchApp({
    userDataDir: linksProfile(),
    env: options.browsers ? { MYNOTE_E2E_BROWSERS: fakeBrowsers() } : {},
  });
  const page = launched.page;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Links').click();
  await expectMainPage(page, 'Links');
  return page;
}

function recorded<K extends 'openedLinks' | 'openedInBrowsers'>(key: K): Promise<unknown[]> {
  return launched!.app.evaluate(
    (_electron, name) =>
      (globalThis as unknown as { __mynote: Record<string, unknown[]> }).__mynote[name]!,
    key,
  );
}

function mention(page: Page, title: string): Locator {
  return mainView(page).getByTestId('web-mention').filter({ hasText: title });
}

async function openMenu(target: Locator): Promise<Locator> {
  await target.click({ button: 'right' });
  const menu = target.page().getByTestId('link-actions');
  await expect(menu).toBeVisible();
  return menu;
}

/** The menu's own items (not those of an open submenu). */
function ownItems(menu: Locator): Locator {
  return menu.locator(':scope > div > [role="menuitem"]');
}

/** A new line at the end of the page from the keyboard (a press could land on a mention). */
async function lastLine(page: Page): Promise<void> {
  await mainView(page)
    .locator('.bn-inline-content')
    .filter({ hasText: /^Cuối$/ })
    .click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
}

test('right-click on a mention opens the link menu with each browser profile', async () => {
  const page = await start({ browsers: true });
  const lesson = mention(page, 'Bài giảng');
  const menu = await openMenu(lesson.getByTestId('web-mention-title'));
  await expect(ownItems(menu)).toHaveText([
    /Open in web tab/,
    /Open in browser/,
    'Open link as',
    'Copy link',
    'Refresh preview',
    'Show as',
    'Remove link',
  ]);
  // The card does not open under the menu.
  await page.waitForTimeout(700);
  await expect(page.getByTestId('web-mention-card')).toHaveCount(0);

  // Open link as ▸ the profiles by name (sorted), then the incognito window.
  await menu.getByTestId('link-actions-open-as').hover();
  const profiles = menu.getByTestId('link-actions-profile');
  await expect(profiles).toHaveText([/Personal$/, /Work$/]);
  await expect(menu.getByTestId('link-actions-private')).toHaveText('Incognito window');
  await profiles.filter({ hasText: 'Work' }).click();
  await expect(menu).toHaveCount(0);
  await expect
    .poll(() => recorded('openedInBrowsers'))
    .toEqual([{ browser: 'chrome', profile: 'Work', url: LESSON }]);

  // From the keyboard: ↓ ↓ to Open link as, → into it, Enter on the first profile.
  const again = await openMenu(lesson.getByTestId('web-mention-title'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(again.getByTestId('link-actions-profile').first()).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(again.getByTestId('link-actions-open-as')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => recorded('openedInBrowsers'))
    .toEqual([
      { browser: 'chrome', profile: 'Work', url: LESSON },
      { browser: 'chrome', profile: 'private', url: LESSON },
    ]);

  // Open in browser; Escape closes without doing anything.
  await (
    await openMenu(lesson.getByTestId('web-mention-title'))
  )
    .getByTestId('link-actions-open')
    .click();
  await expect.poll(() => recorded('openedLinks')).toEqual([LESSON]);
  await openMenu(lesson.getByTestId('web-mention-title'));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('link-actions')).toHaveCount(0);
  expect(await recorded('openedLinks')).toEqual([LESSON]);
});

test('Copy link in the menu and in the card puts the address on the clipboard', async () => {
  const page = await start({ browsers: false });
  const view = mainView(page);
  const article = mention(page, 'Bài viết hay');

  // Without a browser to list, the menu has no Open link as.
  const menu = await openMenu(article.getByTestId('web-mention-title'));
  await expect(menu.getByTestId('link-actions-open-as')).toHaveCount(0);
  await menu.getByTestId('link-actions-copy').click();
  await lastLine(page);
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('link-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view.locator(`a[href="${ARTICLE}"]`)).toHaveCount(2);

  // The card's Copy link (in place of ↻) says "Copied" for a moment and stays open.
  await mention(page, 'Bài giảng').getByTestId('web-mention-title').hover();
  const card = page.getByTestId('web-mention-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('preview-refresh')).toHaveCount(0);
  const copy = card.getByTestId('copy-link');
  await expect(copy).toHaveText('Copy link');
  await copy.click();
  await expect(copy).toHaveText('Copied');
  await expect(card).toBeVisible();
  await expect(copy).toHaveText('Copy link', { timeout: 3_000 });
  expect(await recorded('openedLinks')).toEqual([]);
  await page.mouse.move(5, 300);
  await lastLine(page);
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('link-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(view.locator(`a[href="${LESSON}"]`)).toHaveCount(1);
});

test('Show as and Remove link change a mention in one undo step each', async () => {
  const page = await start({ browsers: false });
  const view = mainView(page);
  const showAs = async (title: string, item: string) => {
    const menu = await openMenu(mention(page, title).getByTestId('web-mention-title'));
    await menu.getByTestId('link-actions-show-as').hover();
    await menu.getByTestId(item).click();
    await expect(menu).toHaveCount(0);
  };
  const undo = async () => {
    await endUndoStep(page);
    await page.keyboard.press('Control+z');
  };

  // As a URL: the address as a link, in the line's place.
  await showAs('Bài giảng', 'link-actions-as-url');
  await expect(mention(page, 'Bài giảng')).toHaveCount(0);
  await expect(view.locator('.bn-inline-content').filter({ hasText: `Xem ${LESSON}` })).toHaveCount(
    1,
  );
  await expect(view.locator(`a[href="${LESSON}"]`)).toHaveText(LESSON);
  await undo();
  await expect(mention(page, 'Bài giảng')).toHaveCount(1);

  // As a bookmark: alone on its line, the bookmark takes the line's place.
  const blocksBefore = await view.locator('.bn-block-outer').count();
  await showAs('Bài viết hay', 'link-actions-as-bookmark');
  await expect(view.getByTestId('bookmark-block')).toHaveCount(2);
  await expect(view.getByTestId('bookmark-title').first()).toHaveText('Bài viết hay');
  await expect(view.locator('.bn-block-outer')).toHaveCount(blocksBefore);
  await undo();
  await expect(view.getByTestId('bookmark-block')).toHaveCount(1);

  // Remove link keeps the title as text.
  const menu = await openMenu(mention(page, 'Bài giảng').getByTestId('web-mention-title'));
  await menu.getByTestId('link-actions-remove').click();
  await expect(mention(page, 'Bài giảng')).toHaveCount(0);
  await expect(
    view.locator('.bn-inline-content').filter({ hasText: /^Xem Bài giảng đầu tiên$/ }),
  ).toHaveCount(1);
  await waitForSaved(page);
});

test('a bookmark and a link in text have the link menu too', async () => {
  const page = await start({ browsers: true });
  const view = mainView(page);

  const bookmark = view.getByTestId('bookmark-block');
  const menu = await openMenu(bookmark.getByTestId('bookmark-title'));
  await expect(ownItems(menu)).toHaveText([
    /Open in web tab/,
    /Open in browser/,
    'Open link as',
    'Copy link',
  ]);
  await menu.getByTestId('link-actions-open-as').hover();
  await menu.getByTestId('link-actions-profile').filter({ hasText: 'Personal' }).click();
  await expect
    .poll(() => recorded('openedInBrowsers'))
    .toEqual([{ browser: 'chrome', profile: 'Personal', url: ARTICLE }]);
  // The bookmark's hover tools have Copy link beside ↻.
  await bookmark.hover();
  await expect(bookmark.getByTestId('copy-link')).toBeVisible();
  await expect(bookmark.getByTestId('preview-refresh')).toBeVisible();

  const link = view.locator(`a[href="${ARTICLE}"]`);
  const textMenu = await openMenu(link);
  await expect(ownItems(textMenu)).toHaveText([
    /Open in web tab/,
    /Open in browser/,
    'Open link as',
    'Copy link',
  ]);
  await textMenu.getByTestId('link-actions-open').click();
  await expect.poll(() => recorded('openedLinks')).toEqual([ARTICLE]);
});

test('Ctrl+K finds a mention by the address it was made from', async () => {
  const page = await start({ browsers: false });
  await page.keyboard.press('Control+k');
  const input = page.getByTestId('search-input');
  await expect(input).toBeFocused();
  await input.fill(LESSON);
  await expect(page.getByTestId('search-results')).toHaveAttribute('data-query', LESSON);
  const results = page.getByTestId('search-result');
  await expect(results).toHaveCount(1);
  await expect(results).toContainText('Links');
  await expect(results).not.toContainText(LESSON);
});
