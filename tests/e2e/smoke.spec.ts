import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { blockedRequests, launchApp, type LaunchedApp } from './helpers/app';

let launched: LaunchedApp;

test.beforeEach(async () => {
  launched = await launchApp();
});
test.afterEach(async () => {
  await launched?.close();
});

test('opens the window, accepts text and gets an answer from the data worker', async () => {
  const { page, userDataDir } = launched;

  const status = page.getByTestId('worker-status');
  await expect(status).toHaveAttribute('data-state', 'ready');
  await expect(status).toContainText('Workspace open');
  expect(existsSync(join(userDataDir, 'workspace', 'mynote.sqlite'))).toBe(true);

  const editable = page.locator('.bn-editor[contenteditable="true"]');
  await editable.click();
  await page.keyboard.type('Xin chào, MyNote');
  await expect(editable).toContainText('Xin chào, MyNote');
});

test('test windows stay off-screen, unfocused and out of the taskbar', async () => {
  const { app, page } = launched;
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  const windowState = () =>
    app.evaluate(({ BrowserWindow, screen }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      const bounds = window.getBounds();
      const onScreen = screen
        .getAllDisplays()
        .some(
          ({ bounds: d }) =>
            bounds.x < d.x + d.width &&
            bounds.x + bounds.width > d.x &&
            bounds.y < d.y + d.height &&
            bounds.y + bounds.height > d.y,
        );
      return { onScreen, focused: window.isFocused(), visible: window.isVisible() };
    });
  // The window is shown (inactive) on ready-to-show, which may come just after the page is ready.
  await expect.poll(windowState).toEqual({ onScreen: false, focused: false, visible: true });
  expect(await page.evaluate(() => document.visibilityState)).toBe('visible');
});

test('makes no network request while opening and editing', async () => {
  const { app, page } = launched;
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  await page.locator('.bn-editor[contenteditable="true"]').click();
  await page.keyboard.type('offline');
  await page.keyboard.type('/');
  await expect(page.locator('.bn-suggestion-menu')).toBeVisible();
  await page.keyboard.press('Escape');

  expect(await blockedRequests(app)).toEqual([]);
});

test('refuses external navigation, new windows and permission requests', async () => {
  const { app, page } = launched;
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  const before = page.url();

  await page.evaluate(() => {
    window.open('https://example.com', '_blank');
    window.location.href = 'https://example.com';
  });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(before);
  expect(app.windows()).toHaveLength(1);

  const permission = await page.evaluate(async () => {
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      return 'granted';
    } catch {
      return 'denied';
    }
  });
  expect(permission).toBe('denied');
});

test('quitting closes the workspace and releases its lock; reopening finds the same workspace', async () => {
  const { app, page, userDataDir } = launched;
  const ping = () =>
    page.evaluate(() =>
      (
        window as unknown as {
          mynote: {
            call(op: 'ping', payload: object): Promise<{ value: { workspaceId: string } }>;
          };
        }
      ).mynote.call('ping', {}),
    );
  await expect(page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
  const { workspaceId } = (await ping()).value;
  const lockFile = join(userDataDir, 'workspace', 'mynote.lock');
  expect(existsSync(lockFile)).toBe(true);

  await app.close();
  expect(existsSync(lockFile)).toBe(false);

  const reopened = await launchApp({ userDataDir });
  try {
    await expect(reopened.page.getByTestId('worker-status')).toHaveAttribute('data-state', 'ready');
    const again = await reopened.page.evaluate(() =>
      (
        window as unknown as {
          mynote: {
            call(op: 'ping', payload: object): Promise<{ value: { workspaceId: string } }>;
          };
        }
      ).mynote.call('ping', {}),
    );
    expect(again.value.workspaceId).toBe(workspaceId);
  } finally {
    await reopened.close();
  }
});

test('the renderer has no Node access and only named bridge operations', async () => {
  const { page } = launched;
  const probe = await page.evaluate(() => ({
    require: typeof (window as unknown as { require?: unknown }).require,
    process: typeof (window as unknown as { process?: unknown }).process,
    bridge: Object.keys((window as unknown as { mynote: object }).mynote).sort(),
  }));
  expect(probe).toEqual({
    require: 'undefined',
    process: 'undefined',
    bridge: ['call', 'onDeepLink', 'onFlushRequest', 'onLockProgress', 'onTextMenu', 'onWebTab'],
  });
});
