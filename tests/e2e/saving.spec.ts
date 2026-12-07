import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  endUndoStep,
  focusEnd,
  shownBlocks,
  waitForSaved,
  waitForWorkspace,
} from './helpers/editor';
import { launchApp, type LaunchedApp } from './helpers/app';

let launched: LaunchedApp | null = null;
let profile: string | null = null;

test.afterEach(async () => {
  await launched?.close().catch(() => undefined);
  launched = null;
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  profile = null;
});

/** Launches on a profile that survives restarts within one test. */
async function start(env?: Record<string, string>) {
  const app = await launchApp({
    ...(profile ? { userDataDir: profile } : {}),
    ...(env ? { env } : {}),
  });
  profile = app.userDataDir;
  launched = app;
  await waitForWorkspace(app.page);
  return app;
}

/** Ends the app and all its processes at once, like End process tree in Task Manager. */
function killProcessTree(pid: number): void {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F']);
  else process.kill(pid, 'SIGKILL');
}

/** Closes the app normally (the close waits for pending saves). */
async function quit() {
  await launched!.app.close();
  launched = null;
}

test('typed text is saved and back after a reload', async () => {
  const { page } = await start();
  await focusEnd(page);
  await page.keyboard.type('Xin chào');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Tiếng Việt có dấu');
  await waitForSaved(page);
  const before = await shownBlocks(page);
  expect(before.map((b) => b.text)).toEqual(['Xin chào', 'Tiếng Việt có dấu']);

  await page.reload();
  await waitForWorkspace(page);
  expect(await shownBlocks(page)).toEqual(before);
});

test('A01: split and merge keep IDs; undo and redo restore them; saved state matches', async () => {
  const { page } = await start();
  await focusEnd(page);
  await page.keyboard.type('AlphaBeta');
  await waitForSaved(page);
  const [original] = await shownBlocks(page);

  // B1: Enter in the middle: the first block keeps its ID, the second is new.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowLeft');
  await endUndoStep(page);
  await page.keyboard.press('Enter');
  const split = await shownBlocks(page);
  expect(split.map((b) => b.text)).toEqual(['Alpha', 'Beta']);
  expect(split[0]!.id).toBe(original!.id);
  expect(split[1]!.id).not.toBe(original!.id);

  // B2: Backspace at the start of the second block merges into the first.
  await endUndoStep(page);
  await page.keyboard.press('Backspace');
  expect(await shownBlocks(page)).toEqual([{ ...original!, text: 'AlphaBeta' }]);

  // B3: undo restores both blocks with the second block's original ID; redo merges again.
  await page.keyboard.press('Control+z');
  expect(await shownBlocks(page)).toEqual(split);
  await page.keyboard.press('Control+y');
  expect(await shownBlocks(page)).toEqual([{ ...original!, text: 'AlphaBeta' }]);
  await page.keyboard.press('Control+z');
  expect(await shownBlocks(page)).toEqual(split);

  await waitForSaved(page);
  await page.reload();
  await waitForWorkspace(page);
  expect(await shownBlocks(page)).toEqual(split);
});

test('A02: Shift+Enter makes a line break inside the same block', async () => {
  const { page } = await start();
  await focusEnd(page);
  await page.keyboard.type('line 1');
  const [before] = await shownBlocks(page);
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('line 2');
  const after = await shownBlocks(page);
  expect(after).toEqual([{ ...before!, text: 'line 1\nline 2' }]);

  await waitForSaved(page);
  await page.reload();
  await waitForWorkspace(page);
  expect(await shownBlocks(page)).toEqual(after);
});

test('nesting, toggles and their open state survive a restart', async () => {
  const { page } = await start();
  await focusEnd(page);
  await page.keyboard.type('- parent');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await page.keyboard.type('child');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter'); // B7: an empty top-level bullet turns into a paragraph
  await page.keyboard.type('/toggle list');
  await page.keyboard.press('Enter');
  await page.keyboard.type('toggle');
  await waitForSaved(page);
  const before = await shownBlocks(page);
  expect(before.map(({ text, depth }) => ({ text, depth }))).toEqual([
    { text: 'parent', depth: 0 },
    { text: 'child', depth: 1 },
    { text: 'toggle', depth: 0 },
  ]);
  // Open the toggle: view state, saved without counting as a content change.
  const toggle = page.locator(`[data-id="${before[2]!.id}"] .bn-toggle-button`).first();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await waitForSaved(page);

  await quit();
  const { page: again } = await start();
  // BlockNote's own copy of the state lives in localStorage; the store's copy must win.
  await again.evaluate(() => window.localStorage.clear());
  await again.reload();
  await waitForWorkspace(again);
  expect(await shownBlocks(again)).toEqual(before);
  await expect(
    again.locator(`[data-id="${before[2]!.id}"] .bn-toggle-button`).first(),
  ).toHaveAttribute('aria-expanded', 'true');
});

test('formatted text, a heading and a simple table survive a reload', async () => {
  const { page } = await start();
  await focusEnd(page);
  await page.keyboard.type('## Heading two');
  await page.keyboard.press('Enter');
  await page.keyboard.type('plain ');
  await page.keyboard.press('Control+b');
  await page.keyboard.type('bold');
  await page.keyboard.press('Control+b');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  await page.keyboard.type('cell one');
  await page.keyboard.press('Tab');
  await page.keyboard.type('cell two');
  await waitForSaved(page);
  const cells = () => page.locator('.bn-editor table td, .bn-editor table th').allInnerTexts();
  const before = { blocks: await shownBlocks(page), cells: await cells() };
  expect(before.cells.slice(0, 2)).toEqual(['cell one', 'cell two']);
  await expect(page.locator('.bn-editor h2')).toHaveText('Heading two');
  await expect(page.locator('.bn-editor strong')).toHaveText('bold');

  await page.reload();
  await waitForWorkspace(page);
  expect({ blocks: await shownBlocks(page), cells: await cells() }).toEqual(before);
  await expect(page.locator('.bn-editor h2')).toHaveText('Heading two');
  await expect(page.locator('.bn-editor strong')).toHaveText('bold');
});

test('closing right after typing loses nothing', async () => {
  const { page } = await start();
  await focusEnd(page);
  await page.keyboard.type('typed just before closing');
  await quit(); // no wait for Saved: the close itself waits for the save

  const { page: again } = await start();
  expect((await shownBlocks(again)).map((b) => b.text)).toEqual(['typed just before closing']);
});

test('killing the app after Saved loses nothing', async () => {
  const { app, page } = await start();
  await focusEnd(page);
  await page.keyboard.type('acknowledged, then killed');
  await waitForSaved(page);
  const before = await shownBlocks(page);
  killProcessTree(app.process().pid!);
  launched = null;

  const { page: again } = await start();
  expect(await shownBlocks(again)).toEqual(before);
});

test('a save that keeps failing is kept in a recovery file and offered on the next start', async () => {
  test.setTimeout(60_000);
  const { page, userDataDir } = await start({ MYNOTE_E2E_FAIL_SAVES: '1' });
  await focusEnd(page);
  await page.keyboard.type('only in the recovery file');
  const status = page.getByTestId('save-status');
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(status).toContainText('Not saved');
  const recoveryDir = join(userDataDir, 'recovery');
  await expect
    .poll(() => existsSync(recoveryDir) && readdirSync(recoveryDir).length, { timeout: 20_000 })
    .toBe(1);
  await quit();

  const { page: again } = await start();
  const prompt = again.getByTestId('recovery-prompt');
  await expect(prompt).toBeVisible();
  expect((await shownBlocks(again)).map((b) => b.text)).toEqual(['']);
  await prompt.getByRole('button', { name: 'Restore' }).click();
  await expect(prompt).toBeHidden();
  await waitForSaved(again);
  expect((await shownBlocks(again)).map((b) => b.text)).toEqual(['only in the recovery file']);
  expect(readdirSync(recoveryDir)).toEqual([]);

  await quit();
  const { page: third } = await start();
  await expect(third.getByTestId('recovery-prompt')).toHaveCount(0);
  expect((await shownBlocks(third)).map((b) => b.text)).toEqual(['only in the recovery file']);
});
