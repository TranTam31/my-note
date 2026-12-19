// Spellcheck (PLAN.md P13.6): the Settings section reaches the session, languages Windows lacks are
// marked and never downloaded, the right-click menu on text (suggestions, Add to dictionary, then
// Cut, Copy, Paste, Paste as plain text, Select all), and no checking in code. Whether a word is
// underlined is a manual check (docs/RELEASE-CHECKLIST.md): hidden windows do not draw it reliably.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import {
  endUndoStep,
  focusEnd,
  pasteFormats,
  waitForSaved,
  waitForWorkspace,
} from './helpers/editor';
import { mainView } from './helpers/pages';

let launched: LaunchedApp | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

/** What the main process's session is set to. */
function sessionSpelling(app: ElectronApplication) {
  return app.evaluate(({ session }) => ({
    enabled: session.defaultSession.isSpellCheckerEnabled(),
    languages: session.defaultSession.getSpellCheckerLanguages(),
  }));
}

function dictionary(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ session }) => session.defaultSession.listWordsInSpellCheckerDictionary());
}

async function openSpellcheckSettings(page: Page): Promise<void> {
  await page.getByTestId('open-settings').click();
  await page.getByTestId('settings-section-spellcheck').click();
  await expect(page.getByTestId('settings-spellcheck')).toBeVisible();
}

/** The middle of the last occurrence of `word` in the main view's editor text. */
async function wordPoint(page: Page, word: string): Promise<{ x: number; y: number }> {
  return mainView(page)
    .locator('.bn-editor')
    .evaluate((editor, wanted) => {
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let found: { node: Text; at: number } | null = null;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node.textContent ?? '').lastIndexOf(wanted);
        if (at >= 0) found = { node: node as Text, at };
      }
      if (!found) throw new Error(`no "${wanted}" in the editor`);
      const range = document.createRange();
      range.setStart(found.node, found.at);
      range.setEnd(found.node, found.at + wanted.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, word);
}

test('Settings turn spellcheck off and on and choose languages; the session follows and keeps it', async () => {
  const profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  try {
    launched = await launchApp({ userDataDir: profile });
    const { app, page } = launched;
    await waitForWorkspace(page);
    // On by default, English (US) first.
    expect(await sessionSpelling(app)).toMatchObject({ enabled: true });
    expect((await sessionSpelling(app)).languages[0]).toBe('en-US');

    await openSpellcheckSettings(page);
    const toggle = page.getByTestId('settings-spellcheck');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    const languages = page.getByTestId('settings-spellcheck-language');
    await expect(languages.first()).toHaveAttribute('data-code', 'en-US');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect.poll(async () => (await sessionSpelling(app)).enabled).toBe(false);
    await toggle.click();
    await expect.poll(async () => (await sessionSpelling(app)).enabled).toBe(true);

    // A language added: the session checks it too. Windows either has it or not; MyNote never
    // downloads a dictionary, so it settles either way.
    await page.getByTestId('settings-spellcheck-add-language').selectOption('fr');
    const french = languages.filter({ has: page.locator('text=French') });
    await expect(french).toHaveAttribute('data-code', 'fr');
    await expect.poll(async () => (await sessionSpelling(app)).languages).toContain('fr');
    // Reopened, the pane reads the status Chromium reported.
    await page.keyboard.press('Escape');
    await openSpellcheckSettings(page);
    await expect(languages.filter({ has: page.locator('text=French') })).toHaveAttribute(
      'data-status',
      /^(ready|unavailable)$/,
    );
    // Nothing was fetched or saved in the profile's dictionary folder.
    await expect
      .poll(() =>
        app.evaluate(({ app: electronApp }) => {
          const fs = process.getBuiltinModule('node:fs');
          const path = process.getBuiltinModule('node:path');
          const dir = path.join(electronApp.getPath('userData'), 'Dictionaries');
          return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.bdic')) : [];
        }),
      )
      .toEqual([]);

    // English stays; French goes again.
    await page
      .getByTestId('settings-spellcheck-language')
      .filter({ has: page.locator('text=French') })
      .getByTestId('settings-spellcheck-remove-language')
      .click();
    await expect.poll(async () => (await sessionSpelling(app)).languages).not.toContain('fr');
    await page.getByTestId('settings-spellcheck-add-language').selectOption('de');
    await expect.poll(async () => (await sessionSpelling(app)).languages).toContain('de');
    await toggle.click();
    await expect.poll(async () => (await sessionSpelling(app)).enabled).toBe(false);
    const settings = JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')) as {
      spellcheck?: { enabled: boolean; languages: string[] };
    };
    expect(settings.spellcheck).toEqual({
      enabled: false,
      languages: expect.arrayContaining(['en-US', 'de']),
    });
    await launched.close();
    launched = null;

    // Kept on this device.
    launched = await launchApp({ userDataDir: profile });
    await waitForWorkspace(launched.page);
    expect(await sessionSpelling(launched.app)).toEqual({
      enabled: false,
      languages: expect.arrayContaining(['en-US', 'de']),
    });
    await openSpellcheckSettings(launched.page);
    await expect(launched.page.getByTestId('settings-spellcheck')).toHaveAttribute(
      'aria-checked',
      'false',
    );
  } finally {
    await launched?.close();
    launched = null;
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('the right-click menu in an input: Copy, Cut, Paste and Select all', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  const title = mainView(page).getByTestId('page-title');
  await title.fill('Alpha');
  await title.press('Control+a');

  // No spelling items in an input with nothing misspelt; the editing commands, with their keys,
  // then Translate, offered for selected text (§14.6).
  await title.click({ button: 'right' });
  const menu = page.getByTestId('text-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText([
    /^Cut\s*Ctrl\+X$/,
    /^Copy\s*Ctrl\+C$/,
    /^Paste\s*Ctrl\+V$/,
    /^Paste as plain text\s*Ctrl\+Shift\+V$/,
    /^Select all\s*Ctrl\+A$/,
    /^Translate\s*Ctrl\+Shift\+X$/,
  ]);
  await expect(menu.getByTestId('text-menu-suggestion')).toHaveCount(0);
  await menu.getByTestId('text-menu-copy').click();
  await expect(menu).toBeHidden();
  // The focus is back in the box; the copy is checked by pasting it (CLAUDE.md, Known traps).
  await expect(title).toBeFocused();
  await title.press('End');
  await title.click({ button: 'right' });
  await page.getByTestId('text-menu-paste').click();
  await expect(title).toHaveValue('AlphaAlpha');

  await title.click({ button: 'right' });
  await page.getByTestId('text-menu-selectAll').click();
  await title.click({ button: 'right' });
  await page.getByTestId('text-menu-cut').click();
  await expect(title).toHaveValue('');
  await title.click({ button: 'right' });
  await page.getByTestId('text-menu-pasteAndMatchStyle').click();
  await expect(title).toHaveValue('AlphaAlpha');

  // Escape closes the menu and leaves the text alone.
  await title.click({ button: 'right' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(title).toHaveValue('AlphaAlpha');
});

test('a misspelt word: suggestions replace it, Add to dictionary keeps it, Settings remove it', async () => {
  launched = await launchApp();
  const { app, page } = launched;
  await waitForWorkspace(page);
  const state = await page.evaluate(() =>
    (
      window as unknown as {
        mynote: {
          call(
            op: 'spellcheck.set',
            payload: object,
          ): Promise<{ value: { status: Record<string, string> } }>;
        };
      }
    ).mynote.call('spellcheck.set', { enabled: true, languages: ['en-US'] }),
  );
  test.skip(
    state.value.status['en-US'] !== 'ready',
    'Windows has no English (US) spell checker on this computer.',
  );

  await focusEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Wrong helo here ');
  await endUndoStep(page);

  // Chromium marks the word a moment after it is typed: right-click until the menu offers words.
  const menu = page.getByTestId('text-menu');
  await expect(async () => {
    await page.keyboard.press('Escape');
    const at = await wordPoint(page, 'helo');
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(menu.getByTestId('text-menu-suggestion').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(menu.getByTestId('text-menu-suggestion')).toContainText(['hello']);
  await expect(menu.getByTestId('text-menu-add-word')).toBeVisible();
  // The editing commands follow.
  await expect(menu.getByTestId('text-menu-paste')).toBeVisible();
  await menu
    .getByTestId('text-menu-suggestion')
    .filter({ hasText: /^hello$/ })
    .click();
  await expect(
    mainView(page).locator('.bn-inline-content').filter({ hasText: 'Wrong' }),
  ).toHaveText('Wrong hello here ');

  // A word of one's own: Add to dictionary.
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Zorblaxian ');
  await endUndoStep(page);
  await expect(async () => {
    await page.keyboard.press('Escape');
    const at = await wordPoint(page, 'Zorblaxian');
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(menu.getByTestId('text-menu-add-word')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await menu.getByTestId('text-menu-add-word').click();
  await expect.poll(() => dictionary(app)).toEqual(['Zorblaxian']);
  // Not misspelt any more: no spelling items.
  await expect(async () => {
    await page.keyboard.press('Escape');
    const at = await wordPoint(page, 'Zorblaxian');
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(menu.getByTestId('text-menu-paste')).toBeVisible({ timeout: 1000 });
    await expect(menu.getByTestId('text-menu-add-word')).toHaveCount(0);
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press('Escape');

  await openSpellcheckSettings(page);
  const word = page.getByTestId('settings-spellcheck-word');
  await expect(word).toHaveText(['Zorblaxian']);
  await word.getByTestId('settings-spellcheck-remove-word').click();
  await expect(word).toHaveCount(0);
  await expect(page.getByTestId('settings-spellcheck-no-words')).toBeVisible();
  await expect.poll(() => dictionary(app)).toEqual([]);
});

test('text saved before is checked after one click anywhere in the page', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  const state = await page.evaluate(() =>
    (
      window as unknown as {
        mynote: {
          call(
            op: 'spellcheck.set',
            payload: object,
          ): Promise<{ value: { status: Record<string, string> } }>;
        };
      }
    ).mynote.call('spellcheck.set', { enabled: true, languages: ['en-US'] }),
  );
  test.skip(
    state.value.status['en-US'] !== 'ready',
    'Windows has no English (US) spell checker on this computer.',
  );
  await focusEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Capturing Groupssf here and more words');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Another line with Groupssg too');
  await endUndoStep(page);
  await waitForSaved(page);
  // Opened again, the text is the saved one: nothing typed near the words.
  await page.reload();
  await waitForWorkspace(page);
  // One plain click on another line. ProseMirror would place this caret itself and Chromium would
  // never check the page; MyNote leaves this first press to the browser.
  const other = await wordPoint(page, 'more');
  await page.mouse.click(other.x, other.y);
  // Chromium checks while idle. A press on a word makes Chromium check that word itself, so the
  // word on the other line is right-clicked once, after waiting, never retried.
  await page.waitForTimeout(2000);
  const at = await wordPoint(page, 'Groupssg');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const menu = page.getByTestId('text-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByTestId('text-menu-add-word')).toBeVisible();
  await expect(menu.getByTestId('text-menu-suggestion').first()).toBeVisible();
  await page.keyboard.press('Escape');
});

test('a misspelt link: the spelling items above the link menu', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  const state = await page.evaluate(() =>
    (
      window as unknown as {
        mynote: {
          call(
            op: 'spellcheck.set',
            payload: object,
          ): Promise<{ value: { status: Record<string, string> } }>;
        };
      }
    ).mynote.call('spellcheck.set', { enabled: true, languages: ['en-US'] }),
  );
  test.skip(
    state.value.status['en-US'] !== 'ready',
    'Windows has no English (US) spell checker on this computer.',
  );
  await focusEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Read ');
  await pasteFormats(page, {
    'text/html': '<a href="https://lessons.example/tai-lieu">Exampel</a>',
    'text/plain': 'Exampel',
  });
  const link = mainView(page).locator('a[href="https://lessons.example/tai-lieu"]');
  await expect(link).toHaveText('Exampel');
  await page.keyboard.type(' now ');
  await endUndoStep(page);

  const menu = page.getByTestId('link-actions');
  await expect(async () => {
    await page.keyboard.press('Escape');
    const at = await wordPoint(page, 'Exampel');
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(menu.getByTestId('text-menu-suggestion').first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(menu.getByTestId('text-menu-suggestion')).toContainText(['Example']);
  // Spelling first, then the link's own items; no Cut or Paste.
  const items = menu.getByRole('menuitem');
  const labels = await items.allTextContents();
  const addAt = labels.findIndex((label) => label.includes('Add to dictionary'));
  expect(addAt).toBeGreaterThan(0);
  expect(labels[addAt + 1]).toMatch(/^Open in web tab/);
  expect(labels.some((label) => label.startsWith('Paste'))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

/** Whether the text node holding `text` in the main view is spellchecked (inherited). */
function checked(page: Page, text: string): Promise<boolean> {
  return mainView(page)
    .locator('.bn-editor')
    .evaluate((editor, wanted) => {
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        // KaTeX keeps a copy of the TeX in MathML, outside the editable source.
        const parent = node.parentElement;
        if (!(parent instanceof HTMLElement) || parent.closest('.katex')) continue;
        if ((node.textContent ?? '').includes(wanted)) return parent.spellcheck;
      }
      throw new Error(`no "${wanted}" in the editor`);
    }, text);
}

test('no spellcheck in code blocks, inline code, equations or search; titles and text are checked', async () => {
  launched = await launchApp();
  const { page } = launched;
  await waitForWorkspace(page);
  const view = mainView(page);
  await focusEnd(page);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Prose with `inlinecode` here');
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.keyboard.type('constt x = 1');
  await expect(view.locator('.bn-editor [data-content-type="codeBlock"] code')).toHaveText(
    'constt x = 1',
  );
  // Out of the code block, then a block equation from the slash menu.
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('/block equation');
  await expect(page.getByRole('option', { name: /Block equation/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\frac{1}{2}');

  expect(await checked(page, 'constt')).toBe(false);
  expect(await checked(page, 'inlinecode')).toBe(false);
  expect(await checked(page, '\\frac')).toBe(false);
  expect(await checked(page, 'Prose with')).toBe(true);
  expect(
    await view.getByTestId('page-title').evaluate((element: HTMLElement) => element.spellcheck),
  ).toBe(true);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('search-input')).toBeFocused();
  expect(
    await page.getByTestId('search-input').evaluate((element: HTMLElement) => element.spellcheck),
  ).toBe(false);
});
