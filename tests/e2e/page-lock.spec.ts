// Locked pages (ARCHITECTURE.md §6.3, PLAN.md P13.10), as in Notion's Lock page: the page menu
// locks and unlocks a page; a locked page's editor shows no caret and nothing typed, pasted,
// deleted, moved or dragged changes it; its handle menu offers only Copy link to block; the bar's
// Locked button unlocks it. On a locked page in the English study, collecting and translating
// still work: they never write to the page (§14.6).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  addRecord,
  applyChanges,
  createPage,
  setUpStudy,
  updatePage,
  type Workspace,
} from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { shownBlocks, waitForWorkspace } from './helpers/editor';
import {
  expectMainPage,
  mainView,
  preparedProfile,
  sidebarRow,
  writeClipboard,
} from './helpers/pages';

let launched: LaunchedApp | null = null;
let server: Server | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

function paragraphs(ws: Workspace, parentId: string, texts: string[]): void {
  applyChanges(ws.db, {
    batchId: crypto.randomUUID(),
    rootId: parentId,
    changes: texts.map((text, i) => ({
      op: 'upsert' as const,
      id: crypto.randomUUID(),
      type: 'paragraph',
      parentId,
      sortKey: `a${i}`,
      content: [{ type: 'text' as const, text, styles: {} }],
      props: {},
    })),
  });
}

const texts = (page: Page) => shownBlocks(page).then((blocks) => blocks.map((b) => b.text));

/** The main view's editor container, which carries `data-locked`. */
const mainEditor = (page: Page) => page.locator('[data-role="main"]');

/** Selects text with the mouse, from the start of `text` to its end, as a reader would. */
async function dragSelect(page: Page, text: string): Promise<void> {
  const { start, end } = await page.evaluate((text) => {
    const root = document.querySelector<HTMLElement>('[data-role="main"] .bn-editor')!;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(text);
      if (at === -1) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const first = range.getBoundingClientRect();
      range.setStart(node, at + text.length - 1);
      range.setEnd(node, at + text.length);
      const last = range.getBoundingClientRect();
      return {
        start: { x: first.left + 1, y: first.top + first.height / 2 },
        end: { x: last.right - 1, y: last.top + last.height / 2 },
      };
    }
    throw new Error(`"${text}" is not on the page`);
  }, text);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(text);
}

test('the page menu locks a page: nothing typed, pasted, deleted or dragged changes it; Locked unlocks it', async () => {
  const profile = preparedProfile((ws, starterPageId) => {
    const notes = createPage(ws.db, { parentId: ws.rootId, title: 'Recipes' }).page.id;
    paragraphs(ws, notes, ['Alpha line', 'Beta line', 'Gamma line']);
    void starterPageId;
  });
  launched = await launchApp({ userDataDir: profile });
  const { page, app } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Recipes').getByTestId('sidebar-link').click();
  await expectMainPage(page, 'Recipes');
  const initial = ['Alpha line', 'Beta line', 'Gamma line'];
  expect(await texts(page)).toEqual(initial);

  await page.getByTestId('page-menu').click();
  await expect(page.getByTestId('page-lock')).toHaveText(/Lock page/);
  await page.getByTestId('page-lock').click();
  await expect(page.getByTestId('page-locked')).toBeVisible();
  await expect(mainEditor(page)).toHaveAttribute('data-locked', 'true');
  await expect(mainView(page).locator('.bn-editor')).toHaveAttribute('contenteditable', 'false');
  await expect(mainView(page).getByTestId('page-title')).toHaveAttribute('readonly', '');

  // Typing, Enter, Backspace, Undo and a paste change nothing.
  await mainView(page).locator('.bn-inline-content').first().click();
  await page.keyboard.type('xyz');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Control+z');
  await writeClipboard(app, 'pasted text');
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(initial);

  // The handle selects its block and offers only Copy link to block; no + button.
  await mainView(page)
    .locator('.bn-block-outer')
    .nth(1)
    .hover({ position: { x: 40, y: 8 } });
  await expect(page.locator('.bn-side-menu button')).toHaveCount(1);
  await page.locator('.bn-side-menu [draggable="true"]').click();
  const menu = page.locator('.bn-menu-dropdown');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText(['Copy link to block']);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  // Selected blocks are neither deleted, indented, moved nor duplicated.
  await expect(mainEditor(page)).toHaveAttribute('data-block-selection', /.+/);
  for (const key of ['Delete', 'Tab', 'Control+Shift+ArrowUp', 'Control+d', 'Enter', 'a']) {
    await page.keyboard.press(key);
  }
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(initial);
  // Arrows still move the selection.
  const selected = await mainEditor(page).getAttribute('data-block-selection');
  await page.keyboard.press('ArrowDown');
  await expect(mainEditor(page)).not.toHaveAttribute('data-block-selection', selected!);
  await page.keyboard.press('Escape');

  // A drag by the handle moves nothing.
  await mainView(page)
    .locator('.bn-block-outer')
    .first()
    .hover({ position: { x: 40, y: 8 } });
  const handle = (await page.locator('.bn-side-menu [draggable="true"]').boundingBox())!;
  const last = (await mainView(page).locator('.bn-block-outer').last().boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(last.x + last.width / 2, last.y + last.height - 3, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByTestId('drop-indicator')).toHaveCount(0);
  expect(await texts(page)).toEqual(initial);

  // The lock is stored: it is still on after a reload.
  await page.reload();
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('page-locked')).toBeVisible();
  await expect(mainEditor(page)).toHaveAttribute('data-locked', 'true');
  await page.getByTestId('page-menu').click();
  await expect(page.getByTestId('page-lock')).toHaveText(/Unlock page/);
  await expect(page.getByText('Turn links into mentions')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The bar's Locked button unlocks it, and typing works again.
  await page.getByTestId('page-locked').click();
  await expect(page.getByTestId('page-locked')).toBeHidden();
  await expect(mainView(page).locator('.bn-editor')).toHaveAttribute('contenteditable', 'true');
  await mainView(page).locator('.bn-inline-content').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect.poll(() => texts(page)).toEqual(['Alpha line!', 'Beta line', 'Gamma line']);
});

const SENTENCE = 'Keep the phone in the kitchen. Out of sight, out of mind. It works.';

/** Answers like Google Translate: the text tagged with the target language. */
async function startWeb(): Promise<string> {
  server = createServer((request, response) => {
    const url = new URL(decodeURIComponent((request.url ?? '/').slice(1)));
    const q = url.searchParams.get('q') ?? '';
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify([[[`[vi] ${q}`, q, null, null, 3]], null, 'en']));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

test('on a locked study page, collecting and translating still work', async () => {
  const web = await startWeb();
  const profile = preparedProfile((ws) => {
    const { topicsId } = setUpStudy(ws.db);
    const topic = addRecord(ws.db, { databaseId: topicsId, title: 'Daily life' });
    const cluster = createPage(ws.db, { parentId: topic.record.id, title: 'Habits and sleep' });
    paragraphs(ws, cluster.page.id, [SENTENCE]);
    updatePage(ws.db, { id: cluster.page.id, locked: true });
  });
  writeFileSync(
    join(profile, 'settings.json'),
    JSON.stringify({ translation: { enabled: true, from: 'auto', to: 'vi' } }),
  );
  launched = await launchApp({ userDataDir: profile, env: { MYNOTE_E2E_FAKE_WEB: web } });
  const { page } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Daily life').hover();
  await sidebarRow(page, 'Daily life').getByTestId('sidebar-expand').click();
  await sidebarRow(page, 'Habits and sleep').getByTestId('sidebar-link').click();
  await expect(mainView(page).getByTestId('page-title')).toHaveValue('Habits and sleep');
  await expect(mainEditor(page)).toHaveAttribute('data-locked', 'true');
  await expect(page.getByTestId('page-locked')).toBeVisible();

  // Ctrl+Shift+C.
  await dragSelect(page, 'Out of sight, out of mind');
  await page.keyboard.press('Control+Shift+C');
  const card = page.getByTestId('collect-card');
  await expect(card.getByTestId('collect-phrase')).toHaveText('Out of sight, out of mind');
  await card.getByTestId('collect-meaning').fill('xa mặt cách lòng');
  await card.getByTestId('collect-meaning').press('Enter');
  await expect(card).toBeHidden();

  // Collect in the right-click menu.
  await dragSelect(page, 'Keep the phone');
  const box = await page.evaluate(() => {
    const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(box.x, box.y, { button: 'right' });
  await page.getByTestId('text-menu').getByTestId('text-menu-collect').click();
  await expect(card.getByTestId('collect-phrase')).toHaveText('Keep the phone');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  // Ctrl+Shift+X translates; Collect in the translation card collects.
  await dragSelect(page, 'in the kitchen');
  await page.keyboard.press('Control+Shift+X');
  const translation = page.getByTestId('translation-card');
  await expect(translation.getByTestId('translation-text')).toHaveText('[vi] in the kitchen');
  await translation.getByTestId('translation-collect').click();
  await expect(card.getByTestId('collect-phrase')).toHaveText('in the kitchen');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  // The terms show as chips on the page; its text and its lock are as they were.
  await expect(mainView(page).getByTestId('term-chip')).toHaveCount(3);
  expect(await texts(page)).toEqual([SENTENCE]);
  await expect(mainEditor(page)).toHaveAttribute('data-locked', 'true');
});
