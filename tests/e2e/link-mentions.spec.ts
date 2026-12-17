// Link mentions as Notion shows them (PLAN.md P11.11): the paste menu (Mention highlighted, keys),
// the mention's icon, source and title, the hover card, ↻, Notion link mentions pasted, Turn links
// into mentions on a page and on the workspace, and the hand cursors on block handles. The web is
// a local server the app is pointed at in test builds; test builds record the web links they are
// asked to open (`__mynote.openedLinks`) instead of opening the computer's browser.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NOTION_FORMATS } from '@mynote/import';
import { addDays, keysBetween, localDate, weekStartOf } from '@mynote/model';
import { applyChanges, setUpWeek, writeImport } from '@mynote/store';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { endUndoStep, pasteFormats, waitForSaved, waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

const RED_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const ARTICLE = 'https://news.example/bai-viet';
const BROKEN = 'https://broken.example/page';

let launched: LaunchedApp | null = null;
let web: { server: Server; origin: string; requests: string[] } | null = null;
const profiles: string[] = [];

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  if (web) {
    web.server.closeAllConnections();
    await new Promise<void>((resolve) => web!.server.close(() => resolve()));
  }
  web = null;
  for (const dir of profiles.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A stand-in for the web: YouTube's oEmbed, images, an article naming its icon; the rest fails. */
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
      response.writeHead(200, { 'Content-Type': 'image/png' }).end(RED_PNG);
    } else if (original === ARTICLE) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(
        '<html><head><meta property="og:title" content="Bài viết hay">' +
          '<meta property="og:description" content="Mô tả ngắn">' +
          '<meta property="og:site_name" content="Tin tức">' +
          '<link rel="icon" href="/icon.png">' +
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

async function start(options: { userDataDir?: string } = {}): Promise<Page> {
  web = await startWeb();
  launched = await launchApp({
    ...(options.userDataDir ? { userDataDir: options.userDataDir } : {}),
    env: { MYNOTE_E2E_FAKE_WEB: web.origin },
  });
  await waitForWorkspace(launched.page);
  return launched.page;
}

async function restartOffline(): Promise<Page> {
  const userDataDir = launched!.userDataDir;
  await launched!.app.close();
  profiles.push(userDataDir);
  launched = await launchApp({ userDataDir });
  await waitForWorkspace(launched.page);
  return launched.page;
}

/**
 * A new empty line at the end of the page, from the keyboard: a press on a line may land on a
 * mention (which opens its link) or on empty space (which starts a box selection).
 */
async function newLine(page: Page): Promise<void> {
  const focused = await page.evaluate(() => !!document.activeElement?.closest('.bn-editor'));
  if (!focused) {
    // Only before any mention is made: the starter page holds plain text.
    await mainView(page).locator('.bn-editor .bn-inline-content').last().click();
  }
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
}

/** Web links the app was asked to open (recorded, not opened, in test builds). */
function openedLinks(): Promise<string[]> {
  return launched!.app.evaluate(
    () => (globalThis as unknown as { __mynote: { openedLinks: string[] } }).__mynote.openedLinks,
  );
}

/** Pastes a lone link and waits for its menu (it opens a frame later; keys before it type). */
async function pasteLink(page: Page, url: string): Promise<void> {
  await pasteFormats(page, { 'text/plain': url });
  await expect(page.getByTestId('link-menu')).toBeVisible();
}

async function expectLoaded(image: Locator): Promise<void> {
  await expect
    .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
}

/** Rests the mouse on a mention (on its title, away from the icon) until its card opens. */
async function hoverCard(page: Page, mention: Locator): Promise<Locator> {
  await mention.getByTestId('web-mention-title').hover();
  const card = page.getByTestId('web-mention-card');
  await expect(card).toBeVisible();
  return card;
}

async function mouseAway(page: Page): Promise<void> {
  await page.mouse.move(5, 300);
}

test('a pasted link becomes a mention with Enter; its card opens on hover', async () => {
  const page = await start();
  const view = mainView(page);
  const menu = page.getByTestId('link-menu');
  const items = menu.getByRole('menuitem');
  const active = menu.locator('[data-active="true"]');

  // Notion's order, Mention highlighted; the arrows move; Enter applies.
  await newLine(page);
  await page.keyboard.type('Xem ');
  await pasteLink(page, VIDEO);
  await expect(items).toHaveText(['Mention', 'Embed video', 'Bookmark', 'URL']);
  await expect(active).toHaveText('Mention');
  expect(web!.requests).toEqual([]);
  await page.keyboard.press('ArrowDown');
  await expect(active).toHaveText('Embed video');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(active).toHaveText('URL');
  await page.keyboard.press('ArrowDown');
  await expect(active).toHaveText('Mention');
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);

  // YouTube's mark, the channel in grey, the title; the pointing hand over it.
  const video = view.getByTestId('web-mention').filter({ hasText: 'Never Gonna' });
  await expect(video.getByTestId('web-mention-title')).toHaveText('Never Gonna Give You Up');
  await expect(video.getByTestId('web-mention-source')).toHaveText('Rick Astley');
  await expect(video.getByTestId('web-mention-icon').locator('svg')).toHaveCount(1);
  expect(await video.evaluate((el) => getComputedStyle(el).cursor)).toBe('pointer');
  // The line keeps its text around the mention; Enter did not split it.
  await expect(video.locator('xpath=ancestor::p[contains(@class,"bn-inline-content")]')).toHaveText(
    /^Xem Rick Astley ?Never Gonna Give You Up$/,
  );

  // The card: the stored thumbnail at 16:9, title, channel; it closes when the mouse leaves.
  const card = await hoverCard(page, video);
  await expect(card).toContainText('Never Gonna Give You Up');
  await expect(card).toContainText('Rick Astley · YouTube');
  await expectLoaded(card.locator('img'));
  await mouseAway(page);
  await expect(card).toHaveCount(0);
  expect(await openedLinks()).toEqual([]);

  // A page: its icon, site name and title; the card shows the description.
  await newLine(page);
  await pasteLink(page, ARTICLE);
  await expect(items).toHaveText(['Mention', 'Bookmark', 'URL']);
  await page.keyboard.press('Enter');
  const article = view.getByTestId('web-mention').filter({ hasText: 'Bài viết hay' });
  await expect(article.getByTestId('web-mention-source')).toHaveText('Tin tức');
  await expectLoaded(article.locator('img[data-testid="web-mention-icon"]'));
  const articleCard = await hoverCard(page, article);
  await expect(articleCard).toContainText('Mô tả ngắn');
  await expect(articleCard).toContainText(ARTICLE);
  // Ctrl+click on the card or the mention opens the link in the browser (a plain click opens a
  // web tab, PLAN.md P12.2: web-tabs.spec.ts).
  await articleCard.locator('[class*="cardTitle"]').click({ modifiers: ['Control'] });
  await expect.poll(openedLinks).toEqual([ARTICLE]);
  await mouseAway(page);
  await expect(articleCard).toHaveCount(0);
  await video.getByTestId('web-mention-title').click({ modifiers: ['Control'] });
  await expect.poll(openedLinks).toEqual([ARTICLE, VIDEO]);
  // Refresh preview (the link menu, PLAN.md P12.1) fetches again only when asked.
  const before = web!.requests.length;
  await article.getByTestId('web-mention-title').click({ button: 'right' });
  await page.getByTestId('link-actions-refresh').click();
  await expect.poll(() => web!.requests.length).toBeGreaterThan(before);

  // Escape keeps the URL; typing keeps it too and types; ↓ Enter makes a bookmark.
  await newLine(page);
  await pasteLink(page, ARTICLE);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await newLine(page);
  await pasteLink(page, ARTICLE);
  await page.keyboard.type(' ok');
  await expect(menu).toHaveCount(0);
  await expect(view.locator(`a[href="${ARTICLE}"]`)).toHaveCount(2);
  await expect(view.locator('.bn-inline-content').filter({ hasText: `${ARTICLE} ok` })).toHaveCount(
    1,
  );
  await newLine(page);
  await pasteLink(page, ARTICLE);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(view.getByTestId('bookmark-block')).toHaveCount(1);

  // A failed preview keeps the link and says why.
  await newLine(page);
  await pasteLink(page, BROKEN);
  await page.keyboard.press('Enter');
  await expect(page.getByText(/No preview: .*The link was kept\./)).toBeVisible();
  await expect(view.locator(`a[href="${BROKEN}"]`)).toHaveCount(1);
  await waitForSaved(page);

  // After a restart with the web gone, the mentions read from the workspace.
  const seen = web!.requests.length;
  const after = await restartOffline();
  const again = mainView(after).getByTestId('web-mention');
  await expect(again).toHaveCount(2);
  await expectLoaded(again.nth(1).locator('img[data-testid="web-mention-icon"]'));
  expect(web!.requests.length).toBe(seen);
});

test('a link pasted in a table cell offers Mention or URL', async () => {
  const page = await start();
  const view = mainView(page);
  const menu = page.getByTestId('link-menu');
  await newLine(page);
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  const table = view.locator('.bn-block-content[data-content-type="table"]');
  const cell = (row: number, column: number) =>
    table.locator('tr').nth(row).locator('td, th').nth(column);

  // Only Mention and URL: a cell holds text, not blocks. Enter applies the mention in the cell.
  await page.keyboard.type('Đọc ');
  await pasteLink(page, ARTICLE);
  await expect(menu.getByRole('menuitem')).toHaveText(['Mention', 'URL']);
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  const mention = cell(0, 0).getByTestId('web-mention');
  await expect(mention.getByTestId('web-mention-title')).toHaveText('Bài viết hay');
  await expect(cell(0, 0)).toHaveText(/^Đọc Tin tức ?Bài viết hay$/);

  // Escape keeps the URL, in the next cell.
  await page.keyboard.press('Tab');
  await pasteLink(page, ARTICLE);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(cell(0, 1).locator(`a[href="${ARTICLE}"]`)).toHaveCount(1);
  await expect(table.getByTestId('web-mention')).toHaveCount(1);

  // A mention in a cell shows as a URL only: a bookmark has no place there.
  await mention.getByTestId('web-mention-title').click({ button: 'right' });
  const actions = page.getByTestId('link-actions');
  await actions.getByTestId('link-actions-show-as').hover();
  await expect(actions.getByTestId('link-actions-as-url')).toBeVisible();
  await expect(actions.getByTestId('link-actions-as-bookmark')).toHaveCount(0);
  await actions.getByTestId('link-actions-as-url').click();
  await expect(table.getByTestId('web-mention')).toHaveCount(0);
  await expect(table.locator(`a[href="${ARTICLE}"]`)).toHaveCount(2);

  // Turn links into mentions on the page reaches the table's cells too.
  await page.getByTestId('page-menu').click();
  await page.getByRole('menuitem', { name: 'Turn links into mentions' }).click();
  await expect(page.getByTestId('notice').filter({ hasText: 'Turned' })).toContainText(
    'Turned 2 links into mentions.',
  );
  await expect(cell(0, 0).getByTestId('web-mention')).toHaveCount(1);
  await expect(cell(0, 1).getByTestId('web-mention')).toHaveCount(1);
  await waitForSaved(page);

  // Stored in the table: read back offline after a restart.
  const after = await restartOffline();
  await expect(
    mainView(after).locator(
      '.bn-block-content[data-content-type="table"] [data-testid="web-mention"]',
    ),
  ).toHaveCount(2);
});

test('a Notion link mention pastes as a web mention without fetching', async () => {
  const page = await start();
  const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
  const records = {
    [id(1)]: {
      value: {
        id: id(1),
        type: 'text',
        properties: {
          title: [
            ['Xem '],
            ['‣', [['lm', { href: VIDEO, title: 'GTA: Thương hiệu', link_provider: 'YouTube' }]]],
          ],
        },
      },
    },
  };
  await newLine(page);
  await pasteFormats(page, {
    [NOTION_FORMATS.blocks]: JSON.stringify({
      blocks: [{ blockId: id(1), blockSubtree: { block: records } }],
    }),
  });
  const mention = mainView(page).getByTestId('web-mention');
  await expect(mention.getByTestId('web-mention-title')).toHaveText('GTA: Thương hiệu');
  await expect(mention.getByTestId('web-mention-source')).toHaveText('YouTube');
  await expect(page.getByTestId('link-menu')).toHaveCount(0);
  expect(web!.requests).toEqual([]);
});

/** A page of links as Notion's export leaves them: the address as their text. */
function linkPages(): string {
  const plain = (text: string) => ({ type: 'text', text, styles: {} });
  const link = (href: string, text = href) => ({ type: 'link', href, content: [plain(text)] });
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
          props: { title: 'Videos' },
          content: null,
          children: [
            paragraph([plain('Xem '), link(VIDEO)]),
            paragraph([link(ARTICLE), plain(' và '), link(VIDEO)]),
            paragraph([link('https://shop.example/', 'Cửa hàng')]),
            paragraph([link(BROKEN)]),
            paragraph([plain('Cuối')]),
          ],
        },
        {
          id: randomUUID(),
          type: 'page',
          props: { title: 'Khác' },
          content: null,
          children: [paragraph([link(VIDEO)])],
        },
      ],
      origins: [],
      report: {},
    });
  });
  profiles.push(profile);
  return profile;
}

test('Turn links into mentions on the open page is one undo step', async () => {
  const page = await start({ userDataDir: linkPages() });
  await sidebarRow(page, 'Videos').click();
  await expectMainPage(page, 'Videos');
  const view = mainView(page);
  await expect(view.getByTestId('web-mention')).toHaveCount(0);

  await page.getByTestId('page-menu').click();
  await page.getByRole('menuitem', { name: 'Turn links into mentions' }).click();
  await expect(page.getByTestId('notice').filter({ hasText: 'Turned' })).toContainText(
    'Turned 3 links into mentions. 1 address had no preview and stayed URLs.',
  );
  await expect(view.getByTestId('web-mention')).toHaveCount(3);
  // Words of their own, or no preview: still links. The other page is not touched.
  await expect(view.locator('a[href="https://shop.example/"]')).toHaveText('Cửa hàng');
  await expect(view.locator(`a[href="${BROKEN}"]`)).toHaveCount(1);

  // One undo step gives all three back.
  await endUndoStep(page);
  await view
    .locator('.bn-inline-content')
    .filter({ hasText: /^Cuối$/ })
    .click();
  await page.keyboard.press('Control+z');
  await expect(view.getByTestId('web-mention')).toHaveCount(0);
  await expect(view.locator(`a[href="${VIDEO}"]`)).toHaveCount(2);
  await page.keyboard.press('Control+y');
  await expect(view.getByTestId('web-mention')).toHaveCount(3);
  await waitForSaved(page);
});

test('Turn links into mentions on the workspace counts, asks, converts and reports', async () => {
  const page = await start({ userDataDir: linkPages() });
  await sidebarRow(page, 'Videos').click();
  await expectMainPage(page, 'Videos');
  const view = mainView(page);

  await page.getByTestId('open-import').click();
  await page.getByRole('menuitem', { name: 'Turn links into mentions' }).click();
  const dialog = page.getByTestId('link-mentions');
  await expect(dialog.getByTestId('link-mentions-found')).toContainText(
    '5 links on 2 pages show their address as their text (3 addresses)',
  );
  expect(web!.requests).toEqual([]);
  await dialog.getByTestId('link-mentions-confirm').click();
  await expect(dialog.getByTestId('link-mentions-summary')).toContainText(
    'Turned 4 links into mentions. 1 address had no preview and stayed URLs',
  );
  await expect(dialog.getByTestId('link-mentions-failed')).toContainText(BROKEN);
  await dialog.getByTestId('link-mentions-close').click();
  await expect(dialog).toHaveCount(0);

  // The open page was patched in place; the other page has its mention too.
  await expect(view.getByTestId('web-mention')).toHaveCount(3);
  await expect(view.locator('a[href="https://shop.example/"]')).toHaveText('Cửa hàng');
  await sidebarRow(page, 'Khác').click();
  await expectMainPage(page, 'Khác');
  await expect(view.getByTestId('web-mention')).toHaveCount(1);

  // Running it again finds only the link still bare.
  await page.getByTestId('open-import').click();
  await page.getByRole('menuitem', { name: 'Turn links into mentions' }).click();
  await expect(dialog.getByTestId('link-mentions-found')).toContainText('1 link on 1 page');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

/** A profile with an article link in this week and in last week, and on a page outside. */
function journalLinks(): string {
  const plain = (text: string) => ({ type: 'text', text, styles: {} });
  const link = (href: string) => ({ type: 'link', href, content: [plain(href)] });
  const thisWeek = weekStartOf(localDate(new Date()));
  const profile = preparedProfile((ws) => {
    for (const weekStart of [thisWeek, addDays(thisWeek, -7)]) {
      const { week } = setUpWeek(ws.db, { weekStart });
      const first = ws.sqlite
        .prepare<[string], { sort_key: string }>(
          `SELECT sort_key FROM blocks WHERE parent_id = ? ORDER BY sort_key LIMIT 1`,
        )
        .get(week.id)!.sort_key;
      applyChanges(ws.db, {
        batchId: randomUUID(),
        rootId: week.id,
        changes: [
          {
            op: 'upsert',
            id: randomUUID(),
            type: 'paragraph',
            parentId: week.id,
            sortKey: keysBetween(null, first, 1)[0]!,
            content: [plain('- đọc '), link(ARTICLE)],
            props: {},
          },
        ],
      });
    }
    writeImport(ws.db, {
      runId: randomUUID(),
      source: 'notion-html',
      name: 'Export.zip',
      parentId: ws.rootId,
      roots: [
        {
          id: randomUUID(),
          type: 'page',
          props: { title: 'Khác' },
          content: null,
          children: [
            {
              id: randomUUID(),
              type: 'paragraph',
              props: {},
              content: [link(ARTICLE)],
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

test("the Journal's ⋯ menu makes mentions of this week's links, then of the whole Journal's", async () => {
  const page = await start({ userDataDir: journalLinks() });
  await page.getByTestId('open-journal').click();
  const week = page.locator('[data-testid="journal-week"]');
  await expect(week.locator('.bn-editor')).toBeVisible();
  await expect(week.locator(`a[href="${ARTICLE}"]`)).toHaveCount(1);

  // This week: its link becomes a mention, as one step in its editor.
  await page.getByTestId('journal-menu').click();
  await page.getByTestId('journal-mention-week').click();
  await expect(page.getByTestId('notice').filter({ hasText: 'Turned' })).toContainText(
    'Turned 1 link into mentions.',
  );
  await expect(week.getByTestId('web-mention')).toHaveCount(1);
  await expect(week.getByTestId('web-mention')).toContainText('Bài viết hay');
  await waitForSaved(page);

  // The whole Journal: only last week's link is left, and the page outside is not counted.
  await page.getByTestId('journal-menu').click();
  await page.getByTestId('journal-mention-all').click();
  const dialog = page.getByTestId('link-mentions');
  await expect(dialog.getByTestId('link-mentions-found')).toContainText(
    '1 link in 1 week of the Journal show their address as their text (1 address)',
  );
  await dialog.getByTestId('link-mentions-confirm').click();
  await expect(dialog.getByTestId('link-mentions-summary')).toContainText(
    'Turned 1 link into mentions.',
  );
  await dialog.getByTestId('link-mentions-close').click();
  await page.getByTestId('journal-previous-week').click();
  await expect(week.getByTestId('web-mention')).toHaveCount(1);
  await expect(week.locator(`a[href="${ARTICLE}"]`)).toHaveCount(0);

  // In the month view the week's command is off; the page outside still has its URL.
  await page.getByTestId('journal-mode-month').click();
  await page.getByTestId('journal-menu').click();
  await expect(page.getByTestId('journal-mention-week')).toBeDisabled();
  await page.keyboard.press('Escape');
  await sidebarRow(page, 'Khác').click();
  await expectMainPage(page, 'Khác');
  await expect(mainView(page).getByTestId('web-mention')).toHaveCount(0);
  await expect(mainView(page).locator(`a[href="${ARTICLE}"]`)).toHaveCount(1);
});

test('a block handle shows the open hand, and the closed hand while dragging', async () => {
  const page = await start();
  await newLine(page);
  await page.keyboard.type('Kéo tôi');
  const block = mainView(page)
    .locator('.bn-block-outer')
    .filter({ hasText: /^Kéo tôi$/ });
  await block.hover();
  const handle = page.locator('.bn-side-menu [draggable="true"]').first();
  await expect(handle).toBeVisible();
  expect(await handle.evaluate((el) => getComputedStyle(el).cursor)).toBe('grab');

  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 60, { steps: 5 });
  await expect(page.getByTestId('drag-preview')).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).cursor)).toBe('grabbing');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.getByTestId('drag-preview')).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).cursor)).not.toBe('grabbing');
});
