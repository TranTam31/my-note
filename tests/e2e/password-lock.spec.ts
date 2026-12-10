// The password lock in the app (ARCHITECTURE.md §4.3, PLAN.md P9): turned on from Settings with a
// recovery key shown once; Ctrl+L locks while typing without losing a character and leaves no note
// text in the window's memory; the password screen refuses wrong passwords with a growing wait;
// the recovery key sets a new password; inactivity and the screen locking lock it; turning it off
// leaves a plain workspace.
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchApp, mockDialogs, type LaunchedApp } from './helpers/app';
import { focusEnd, waitForSaved, waitForWorkspace } from './helpers/editor';
import { mainView, newPageFromSidebar, sidebarRow, typeAtEnd } from './helpers/pages';

const PASSWORD = 'Mật khẩu E2E 2026';
const SECRET = 'Dòng bí mật E2E 4821';

let launched: LaunchedApp | null = null;
let profile: string | null = null;

test.afterEach(async () => {
  await launched?.close();
  launched = null;
});

/** True when a known text appears in any file of the workspace folder (UTF-8 or UTF-16). */
function onDisk(userDataDir: string, text: string): boolean {
  const dir = join(userDataDir, 'workspace');
  const needles = [
    Buffer.from(text, 'utf8'),
    Buffer.from(text, 'utf16le'),
    Buffer.from(text, 'latin1'),
  ];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && !entry.name.endsWith('.lock'))
    .some((entry) => {
      const bytes = readFileSync(join(entry.parentPath, entry.name));
      return needles.some((needle) => bytes.includes(needle));
    });
}

async function openLockSettings(page: Page) {
  await page.getByTestId('open-settings').click();
  await page.getByTestId('settings-section-lock').click();
}

/** Turns the lock on from Settings and answers the recovery key it showed. */
async function turnOn(page: Page): Promise<string> {
  await openLockSettings(page);
  await page.getByTestId('settings-turn-on').click();
  await page.getByTestId('settings-new-password').fill(PASSWORD);
  await page.getByTestId('settings-repeat-password').fill(PASSWORD);
  await page.getByTestId('settings-flow-submit').click();
  const recoveryKey = (await page.getByTestId('settings-recovery-key').textContent())!.trim();
  expect(recoveryKey).toMatch(/^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
  const confirm = page.getByTestId('settings-key-confirm');
  await expect(confirm).toBeDisabled();
  await page.getByTestId('settings-key-saved').check();
  await page.getByTestId('settings-key-check').fill(recoveryKey.slice(-4).toLowerCase());
  await confirm.click();
  await expect(page.getByTestId('settings-lock-on')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  return recoveryKey;
}

async function unlock(page: Page, password = PASSWORD) {
  await page.getByTestId('lock-password').fill(password);
  await page.getByTestId('lock-submit').click();
}

/** Every string in the renderer's JavaScript heap, as one snapshot (garbage collected first). */
async function heapSnapshot(page: Page): Promise<string> {
  const cdp = await page.context().newCDPSession(page);
  const chunks: string[] = [];
  cdp.on('HeapProfiler.addHeapSnapshotChunk', ({ chunk }) => chunks.push(chunk));
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false });
  await cdp.detach();
  return chunks.join('');
}

test('turning the lock on, locking while typing, and unlocking', async () => {
  launched = await launchApp();
  const { page, userDataDir } = launched;
  await waitForWorkspace(page);
  await newPageFromSidebar(page, 'Sổ khóa');
  await sidebarRow(page, 'Sổ khóa').click();
  await typeAtEnd(mainView(page), 'Trước khi khóa');
  await waitForSaved(page);

  await turnOn(page);
  expect(onDisk(userDataDir, 'Trước khi khóa')).toBe(false);
  await expect(page.getByTestId('workspace-menu')).toBeVisible();

  // Typed, then locked at once: the edit is saved before the workspace closes.
  await typeAtEnd(mainView(page), ` ${SECRET}`);
  await page.keyboard.press('Control+l');
  await expect(page.getByTestId('lock-screen')).toBeVisible();
  await expect(page.getByTestId('sidebar')).toHaveCount(0);
  // The password screen keeps a title bar to move the window by (PLAN.md P13.1).
  expect(
    await page
      .getByTestId('window-drag-strip')
      .evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region')),
  ).toBe('drag');
  expect(await page.locator('body').innerText()).not.toContain('Sổ khóa');
  // Nothing of the notes is left in the window's memory.
  const heap = await heapSnapshot(page);
  expect(heap).not.toContain('Dòng bí mật E2E');
  expect(heap).not.toContain('Trước khi khóa');
  expect(onDisk(userDataDir, SECRET)).toBe(false);

  // A wrong password is refused; the right one brings the tab back with every character.
  await unlock(page, 'not the password');
  await expect(page.getByTestId('lock-message')).toHaveText('That password is not right.');
  await unlock(page);
  await waitForWorkspace(page);
  await expect(mainView(page)).toContainText(`Trước khi khóa ${SECRET}`);
});

test('the password screen at start, a growing wait, and the recovery key', async () => {
  launched = await launchApp();
  profile = launched.userDataDir;
  await waitForWorkspace(launched.page);
  const recoveryKey = await turnOn(launched.page);
  await launched.app.close();

  // Started again: the password screen, and nothing else.
  launched = await launchApp({ userDataDir: profile });
  let page = launched.page;
  await expect(page.getByTestId('lock-screen')).toBeVisible();
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'locked');
  for (let i = 0; i < 3; i++) {
    await unlock(page, `wrong ${i}`);
    await expect(page.getByTestId('lock-message')).toContainText('not right');
  }
  await expect(page.getByTestId('lock-message')).toContainText('3 wrong tries in a row');
  await expect(page.getByTestId('lock-submit')).toHaveText(/Try again in \d s/);
  await expect(page.getByTestId('lock-submit')).toBeDisabled();

  // Forgot the password: the recovery key, then a new password.
  await page.getByTestId('lock-use-recovery').click();
  await page.getByTestId('lock-recovery-key').fill(recoveryKey.replaceAll('-', '').toLowerCase());
  await expect(page.getByTestId('lock-recovery-key')).toHaveValue(recoveryKey);
  // The wait covers the recovery key too.
  await expect(page.getByTestId('lock-submit')).toHaveText('Continue', { timeout: 10_000 });
  await page.getByTestId('lock-submit').click();
  await page.getByTestId('lock-new-password').fill('Mật khẩu mới 77');
  await page.getByTestId('lock-repeat-password').fill('Mật khẩu mới 77');
  await page.getByTestId('lock-submit').click();
  await waitForWorkspace(page);
  await launched.app.close();

  // The old password no longer opens it; the new one does.
  launched = await launchApp({ userDataDir: profile });
  page = launched.page;
  await expect(page.getByTestId('lock-screen')).toBeVisible();
  await unlock(page);
  await expect(page.getByTestId('lock-message')).toHaveText('That password is not right.');
  await unlock(page, 'Mật khẩu mới 77');
  await waitForWorkspace(page);
  await launched.app.close();
  launched = null;
});

/** A 1×1 PNG the browser can decode. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

test('images stay encrypted on disk and still show; backups stay encrypted', async () => {
  launched = await launchApp();
  const { app, page, userDataDir } = launched;
  await waitForWorkspace(page);
  await turnOn(page);

  // Pasted while the lock is on: stored encrypted, served decrypted.
  await focusEnd(page);
  await page.evaluate(
    (bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], 'anh.png', { type: 'image/png' }));
      (document.activeElement ?? document.body).dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
      );
    },
    [...PNG],
  );
  const image = mainView(page).getByTestId('image-block').locator('img');
  const loaded = () => image.evaluate((i: HTMLImageElement) => (i.complete ? i.naturalWidth : 0));
  await expect.poll(loaded).toBeGreaterThan(0);
  await waitForSaved(page);
  expect(onDisk(userDataDir, PNG.subarray(16).toString('latin1'))).toBe(false);
  const assets = readdirSync(join(userDataDir, 'workspace', 'assets'), { recursive: true });
  expect(
    assets.some((name) => String(name).includes(createHash('sha256').update(PNG).digest('hex'))),
  ).toBe(false);

  // Locked and unlocked: the image shows again.
  await page.keyboard.press('Control+l');
  await expect(page.getByTestId('lock-screen')).toBeVisible();
  await unlock(page);
  await waitForWorkspace(page);
  await expect.poll(loaded).toBeGreaterThan(0);

  // A backup keeps the encryption; restoring it here needs no password (same key).
  const parent = mkdtempSync(join(tmpdir(), 'mynote-e2e-lock-backup-'));
  try {
    await mockDialogs(app, { openSequence: [[parent]] });
    await page.getByTestId('open-import').click();
    await page.getByRole('menuitem', { name: 'Back up now' }).click();
    await expect(page.getByTestId('notice').filter({ hasText: 'Backed up' })).toBeVisible();
    const [name] = readdirSync(parent);
    const backup = join(parent, name!);
    expect(existsSync(join(backup, 'mynote.keys.json'))).toBe(true);
    const target = join(parent, 'Bản khôi phục');
    await mockDialogs(app, { openSequence: [[backup], [target]] });
    await page.getByTestId('open-import').click();
    await page.getByRole('menuitem', { name: 'Restore a backup' }).click();
    await expect(page.getByTestId('notice').filter({ hasText: 'new workspace' })).toBeVisible();
    expect(existsSync(join(target, 'mynote.keys.json'))).toBe(true);
  } finally {
    rmSync(parent, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('inactivity and the screen locking lock it; turning it off leaves it plain', async () => {
  launched = await launchApp({ env: { MYNOTE_E2E_IDLE_LOCK_MS: '2500' } });
  const { app, page, userDataDir } = launched;
  await waitForWorkspace(page);
  await typeAtEnd(mainView(page), ' Văn bản sẽ trở lại dạng thường');
  await waitForSaved(page);
  await turnOn(page);
  expect(onDisk(userDataDir, 'Văn bản sẽ trở lại')).toBe(false);
  // Nothing pressed for a while: locked.
  await expect(page.getByTestId('lock-screen')).toBeVisible({ timeout: 15_000 });
  await unlock(page);
  await waitForWorkspace(page);

  // Windows locks the session (Windows+L).
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit('lock-screen'));
  await expect(page.getByTestId('lock-screen')).toBeVisible();
  await unlock(page);
  await waitForWorkspace(page);

  // Turned off with the password: a plain workspace again, opened without a password.
  await openLockSettings(page);
  await page.getByTestId('settings-turn-off').click();
  await page.getByTestId('settings-current-password').fill('wrong password');
  await page.getByTestId('settings-flow-submit').click();
  await expect(page.getByTestId('settings-flow-message')).toHaveText('That password is not right.');
  await page.getByTestId('settings-current-password').fill(PASSWORD);
  await page.getByTestId('settings-flow-submit').click();
  await expect(page.getByTestId('settings-lock-off')).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  expect(onDisk(userDataDir, 'Văn bản sẽ trở lại')).toBe(true);
  // Ctrl+L does nothing without the lock.
  await page.keyboard.press('Control+l');
  await page.waitForTimeout(500);
  await expect(page.getByTestId('lock-screen')).toHaveCount(0);
});
