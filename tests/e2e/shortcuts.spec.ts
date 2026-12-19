// Keyboard shortcuts (ARCHITECTURE.md §9.5, PLAN.md P13.9): Settings › Shortcuts changes an
// app-wide command's key, which works at once, shows in the labels and stays on this device; a key
// another command uses is offered to this one, editing keys and bare keys are refused, Escape
// cancels, a command can lose its key and everything goes back to the defaults. Keys pressed in a
// web page follow the changed keys too (web-tabs.spec.ts).
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';

let launched: LaunchedApp | null = null;
let profile: string | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  profile = null;
});

async function start(): Promise<Page> {
  profile ??= mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  launched = await launchApp({ userDataDir: profile });
  await waitForWorkspace(launched.page);
  return launched.page;
}

async function openShortcuts(page: Page): Promise<void> {
  await page.getByTestId('open-settings').click();
  await page.getByTestId('settings-section-shortcuts').click();
  await expect(page.getByTestId('settings-shortcuts-pane')).toBeVisible();
}

/** The changed keys in `settings.json`, or undefined. */
function storedShortcuts(): unknown {
  const path = join(profile!, 'settings.json');
  if (!existsSync(path)) return undefined;
  return (JSON.parse(readFileSync(path, 'utf8')) as { shortcuts?: unknown }).shortcuts;
}

/** Whether the app-wide handler takes Ctrl and a key: it cancels the keys it runs. */
function takesCtrl(page: Page, key: string, code: string): Promise<boolean> {
  return page.evaluate(
    ({ key, code }) => {
      const event = new KeyboardEvent('keydown', {
        key,
        code,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { key, code },
  );
}

const keyOf = (page: Page, command: string) => page.getByTestId(`shortcut-key-${command}`);

test('a changed key works at once, shows in the labels and stays after a restart; Reset all undoes it', async () => {
  let page = await start();
  await openShortcuts(page);
  await expect(keyOf(page, 'search')).toHaveText(/^Ctrl\s*K\s*or\s*Ctrl\s*P$/);
  await expect(page.getByTestId('shortcut-reset-search')).toHaveCount(0);

  await keyOf(page, 'search').click();
  await expect(keyOf(page, 'search')).toHaveAttribute('aria-pressed', 'true');
  await expect(keyOf(page, 'search')).toHaveText('Press keys…');
  await page.keyboard.press('Alt+s');
  await expect(keyOf(page, 'search')).toHaveText(/^Alt\s*S$/);
  await expect(keyOf(page, 'search')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('shortcut-reset-search')).toBeVisible();
  await expect.poll(storedShortcuts).toEqual({ search: ['Alt+KeyS'] });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toHaveCount(0);

  // The old keys are free; the new one opens the search; the sidebar shows it.
  expect(await takesCtrl(page, 'k', 'KeyK')).toBe(false);
  await expect(page.getByTestId('open-search')).toHaveAttribute('title', 'Search (Alt+S)');
  await expect(page.getByTestId('open-search').locator('kbd')).toHaveText('Alt S');
  await page.keyboard.press('Alt+s');
  await expect(page.getByTestId('search-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-dialog')).toHaveCount(0);

  // This device keeps it.
  await launched!.close();
  page = await start();
  await expect(page.getByTestId('open-search')).toHaveAttribute('title', 'Search (Alt+S)');
  await page.keyboard.press('Alt+s');
  await expect(page.getByTestId('search-dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  await openShortcuts(page);
  await page.getByTestId('shortcuts-reset-all').click();
  await expect(keyOf(page, 'search')).toHaveText(/^Ctrl\s*K\s*or\s*Ctrl\s*P$/);
  await expect(page.getByTestId('shortcuts-reset-all')).toBeDisabled();
  await expect.poll(storedShortcuts).toBeUndefined();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('open-search')).toHaveAttribute('title', 'Search (Ctrl+K)');
});

test('a used key is offered, editing and bare keys are refused, Escape cancels, a key can be removed', async () => {
  const page = await start();
  const tabs = page.getByTestId('tab');
  const tabCount = await tabs.count();
  await openShortcuts(page);

  // Ctrl+W while a key is being taken: offered, not run (no tab closes).
  await keyOf(page, 'today').click();
  await page.keyboard.press('Control+w');
  await expect(page.getByTestId('shortcut-message')).toHaveText(
    /Ctrl\+W is used by Close tab\. Use it for Journal: today instead\?/,
  );
  await expect(tabs).toHaveCount(tabCount);
  await page.getByTestId('shortcut-conflict-cancel').click();
  await expect(page.getByTestId('shortcut-message')).toHaveCount(0);
  await expect(keyOf(page, 'today')).toHaveText(/^Ctrl\s*J$/);

  // Accepted: the other command keeps its other key.
  await keyOf(page, 'today').click();
  await page.keyboard.press('Control+k');
  await expect(page.getByTestId('shortcut-message')).toContainText('Ctrl+K is used by Search.');
  await page.getByTestId('shortcut-conflict-accept').click();
  await expect(keyOf(page, 'today')).toHaveText(/^Ctrl\s*K$/);
  await expect(keyOf(page, 'search')).toHaveText(/^Ctrl\s*P$/);

  // Keys that belong to editing, and keys without Ctrl or Alt, are refused.
  await keyOf(page, 'today').click();
  await page.keyboard.press('Control+b');
  await expect(page.getByTestId('shortcut-message')).toHaveText(
    'Ctrl+B is used for Bold, which cannot be changed.',
  );
  await keyOf(page, 'today').click();
  await page.keyboard.press('k');
  await expect(page.getByTestId('shortcut-message')).toHaveText(
    'Use Ctrl or Alt with a key, or a function key (F1 to F24).',
  );
  await expect(keyOf(page, 'today')).toHaveText(/^Ctrl\s*K$/);

  // Escape gives up on the new key and leaves Settings open.
  await keyOf(page, 'today').click();
  await page.keyboard.down('Control');
  await expect(keyOf(page, 'today')).toHaveText('Ctrl+…');
  await page.keyboard.up('Control');
  await page.keyboard.press('Escape');
  await expect(keyOf(page, 'today')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('settings')).toBeVisible();

  // Reset takes the defaults back from whoever had them.
  await page.getByTestId('shortcut-reset-search').click();
  await expect(keyOf(page, 'search')).toHaveText(/^Ctrl\s*K\s*or\s*Ctrl\s*P$/);
  await expect(keyOf(page, 'today')).toHaveText('None');

  // A removed key does nothing, and its labels go.
  await page.getByTestId('shortcut-remove-newTab').click();
  await expect(keyOf(page, 'newTab')).toHaveText('None');
  await expect(page.getByTestId('shortcut-remove-newTab')).toHaveCount(0);
  await expect.poll(storedShortcuts).toEqual({ today: [], newTab: [] });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-tab')).toHaveAttribute('title', 'New tab');
  expect(await takesCtrl(page, 't', 'KeyT')).toBe(false);
  expect(await takesCtrl(page, ',', 'Comma')).toBe(true);
  await expect(page.getByTestId('settings')).toBeVisible();
});
