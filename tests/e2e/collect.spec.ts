// Collecting phrases (PLAN.md P15.5, ARCHITECTURE.md §14.6, design/english.html states 4–4c): on
// a page in the English study area, Ctrl+Shift+C, Collect in the right-click menu or in the
// translation card makes a term with the sentence it came from; a card asks for the meaning,
// filled with the translation when translation is on; the caret goes back where it was. A phrase
// collected again adds a place; refused selections say why; outside the study nothing happens.
import { writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { TermProps } from '@mynote/model';
import {
  addRecord,
  applyChanges,
  createPage,
  findTermByKey,
  openWorkspace,
  setUpStudy,
  type Workspace,
} from '@mynote/store';
import { expect, test, type Page } from '@playwright/test';
import { STORE_MIGRATIONS } from '../helpers/temp-dir';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';
import { expectMainPage, mainView, preparedProfile, sidebarRow } from './helpers/pages';

let launched: LaunchedApp | null = null;
let server: Server | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

const FIRST = 'Keep the phone in the kitchen. Out of sight, out of mind. It works.';
const SECOND = 'My phone is out of sight, out of mind now!';

/** A study with a cluster page "Habits and sleep" holding two paragraphs, and an outside page. */
function studyProfile(options: { translation?: boolean } = {}): string {
  const profile = preparedProfile((ws: Workspace, starterPageId: string) => {
    const { topicsId } = setUpStudy(ws.db);
    const topic = addRecord(ws.db, { databaseId: topicsId, title: 'Daily life' });
    const cluster = createPage(ws.db, { parentId: topic.record.id, title: 'Habits and sleep' });
    const paragraphs = (parentId: string, texts: string[]) =>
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
    paragraphs(cluster.page.id, [FIRST, SECOND]);
    paragraphs(starterPageId, ['Out of sight, out of mind, outside the study.']);
  });
  if (options.translation) {
    writeFileSync(
      join(profile, 'settings.json'),
      JSON.stringify({ translation: { enabled: true, from: 'auto', to: 'vi' } }),
    );
  }
  return profile;
}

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

async function openCluster(profile: string, web?: string): Promise<Page> {
  launched = await launchApp({
    userDataDir: profile,
    ...(web ? { env: { MYNOTE_E2E_FAKE_WEB: web } } : {}),
  });
  const { page } = launched;
  await waitForWorkspace(page);
  await sidebarRow(page, 'Daily life').hover();
  await sidebarRow(page, 'Daily life').getByTestId('sidebar-expand').click();
  await sidebarRow(page, 'Habits and sleep').getByTestId('sidebar-link').click();
  await expectMainPage(page, 'Habits and sleep');
  return page;
}

/** Selects the `nth` occurrence of `text` inside one block's text in the main view. */
async function selectText(page: Page, text: string, nth = 0): Promise<void> {
  await page.evaluate(
    ({ text, nth }) => {
      const root = document.querySelector<HTMLElement>('[data-role="main"] .bn-editor')!;
      // Focused without a press, which BlockNote's side menu could catch.
      root.focus();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let seen = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent!.indexOf(text);
        if (at === -1 || seen++ !== nth) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + text.length);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
        return;
      }
      throw new Error(`"${text}" is not on the page`);
    },
    { text, nth },
  );
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(text);
}

/** Right-clicks the middle of the selection, which keeps it (the text menu reads it). */
async function rightClickSelection(page: Page): Promise<void> {
  const box = await page.evaluate(() => {
    const rect = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  await page.mouse.click(box.x, box.y, { button: 'right' });
}

/** The term with this key as stored, read after the app has closed. */
async function storedTerm(profile: string, key: string): Promise<TermProps | undefined> {
  await launched?.close();
  launched = null;
  const ws = openWorkspace({
    dir: join(profile, 'workspace'),
    migrationsFolder: STORE_MIGRATIONS,
  });
  try {
    const id = findTermByKey(ws.db, key);
    if (!id) return undefined;
    const row = ws.sqlite
      .prepare<[string], { props: string }>('SELECT props FROM blocks WHERE id = ?')
      .get(id)!;
    return JSON.parse(row.props) as TermProps;
  } finally {
    ws.close();
  }
}

test('Ctrl+Shift+C collects a phrase with its sentence; Enter saves the meaning and the caret returns', async () => {
  const profile = studyProfile();
  const page = await openCluster(profile);
  await selectText(page, 'Out of sight, out of mind');
  await page.keyboard.press('Control+Shift+C');

  const card = page.getByTestId('collect-card');
  await expect(card).toContainText('Collected');
  await expect(card).toContainText('Habits and sleep');
  await expect(card.getByTestId('collect-phrase')).toHaveText('Out of sight, out of mind');
  await expect(card.getByTestId('collect-sentence')).toHaveText('“Out of sight, out of mind.”');
  const meaning = card.getByTestId('collect-meaning');
  await expect(meaning).toBeFocused();
  await meaning.fill('xa mặt cách lòng');
  await meaning.press('Enter');
  await expect(card).toBeHidden();
  // The selection is back in the editor, so reading goes on.
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe('Out of sight, out of mind');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('[data-role="main"]') !== null))
    .toBe(true);
  // The page's text is unchanged.
  await expect(mainView(page)).toContainText(FIRST);

  const term = await storedTerm(profile, 'out of sight, out of mind');
  expect(term).toMatchObject({
    phrase: 'Out of sight, out of mind',
    meaning: 'xa mặt cách lòng',
    contexts: [{ sentence: 'Out of sight, out of mind.', start: 0, end: 25 }],
  });
});

test('collecting the phrase again adds a place and shows its meaning; Escape leaves it as it was', async () => {
  const profile = studyProfile();
  const page = await openCluster(profile);
  await selectText(page, 'Out of sight, out of mind');
  await page.keyboard.press('Control+Shift+C');
  const card = page.getByTestId('collect-card');
  await card.getByTestId('collect-meaning').fill('xa mặt cách lòng');
  await card.getByTestId('collect-meaning').press('Enter');
  await expect(card).toBeHidden();

  // In lower case, in another line: the same term by its key.
  await selectText(page, 'out of sight, out of mind', 0);
  await page.keyboard.press('Control+Shift+C');
  await expect(card).toContainText('Already collected');
  await expect(card).toContainText('+1 place (2 in all)');
  await expect(card.getByTestId('collect-known-meaning')).toHaveText('xa mặt cách lòng');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  // The same line again adds nothing.
  await selectText(page, 'out of sight, out of mind', 0);
  await page.keyboard.press('Control+Shift+C');
  await expect(card).toContainText('already from this line');
  // With a meaning, Enter opens the term in the side peek (design state 4b).
  await page.keyboard.press('Enter');
  await expect(card).toBeHidden();
  await expect(page.getByTestId('side-peek').getByTestId('term-phrase')).toHaveValue(
    'Out of sight, out of mind',
  );

  const term = await storedTerm(profile, 'out of sight, out of mind');
  expect(term!.contexts.map((c) => c.sentence)).toEqual([
    'Out of sight, out of mind.',
    'My phone is out of sight, out of mind now!',
  ]);
});

test('with translation on, the meaning box holds the translation, selected, and Enter keeps it', async () => {
  const web = await startWeb();
  const profile = studyProfile({ translation: true });
  const page = await openCluster(profile, web);
  await selectText(page, 'It works');
  await page.keyboard.press('Control+Shift+C');
  const meaning = page.getByTestId('collect-meaning');
  await expect(meaning).toHaveValue('[vi] It works');
  await expect(meaning).toHaveAttribute('data-suggested', 'true');
  await expect
    .poll(() =>
      meaning.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]),
    )
    .toEqual([0, '[vi] It works'.length]);
  await meaning.press('Enter');
  await expect(page.getByTestId('collect-card')).toBeHidden();
  expect((await storedTerm(profile, 'it works'))?.meaning).toBe('[vi] It works');
});

test('Collect in the right-click menu and in the translation card', async () => {
  const web = await startWeb();
  const profile = studyProfile({ translation: true });
  const page = await openCluster(profile, web);

  await selectText(page, 'Keep the phone');
  await rightClickSelection(page);
  const menu = page.getByTestId('text-menu');
  await expect(menu.getByTestId('text-menu-collect')).toBeVisible();
  await menu.getByTestId('text-menu-collect').click();
  const card = page.getByTestId('collect-card');
  await expect(card.getByTestId('collect-phrase')).toHaveText('Keep the phone');
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  await selectText(page, 'in the kitchen');
  await page.keyboard.press('Control+Shift+X');
  const translation = page.getByTestId('translation-card');
  await expect(translation.getByTestId('translation-text')).toHaveText('[vi] in the kitchen');
  await translation.getByTestId('translation-collect').click();
  await expect(translation).toBeHidden();
  await expect(card.getByTestId('collect-known-meaning')).toHaveText('[vi] in the kitchen');
  await page.keyboard.press('Escape');

  expect((await storedTerm(profile, 'in the kitchen'))?.meaning).toBe('[vi] in the kitchen');
});

test('refused selections say why; outside the study Ctrl+Shift+C does nothing', async () => {
  const profile = studyProfile();
  const page = await openCluster(profile);

  // Across two blocks.
  await mainView(page).locator('.bn-inline-content').first().click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Control+Shift+C');
  await expect(page.getByTestId('notice')).toContainText('one block');
  await expect(page.getByTestId('collect-card')).toBeHidden();

  // Block selection.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+C');
  await expect(page.getByTestId('notice').last()).toContainText('not whole blocks');

  // A page outside the study: nothing happens, and the menu offers no Collect.
  await sidebarRow(page, 'Getting started').click();
  await expectMainPage(page, 'Getting started');
  await selectText(page, 'outside the study');
  const notices = await page.getByTestId('notice').count();
  await page.keyboard.press('Control+Shift+C');
  await page.waitForTimeout(300);
  await expect(page.getByTestId('collect-card')).toBeHidden();
  await expect(page.getByTestId('notice')).toHaveCount(notices);
  await rightClickSelection(page);
  await expect(page.getByTestId('text-menu-translate')).toBeVisible();
  await expect(page.getByTestId('text-menu-collect')).toHaveCount(0);
  await page.keyboard.press('Escape');

  expect(await storedTerm(profile, 'outside the study')).toBeUndefined();
});
