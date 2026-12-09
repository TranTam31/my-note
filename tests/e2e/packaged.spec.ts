// P1.6 gate in the packaged runtime: the driver loads from app.asar.unpacked, the worker starts
// from inside app.asar, and migrations come from the resources folder.
// Run with `pnpm test:e2e:packaged` after `pnpm --filter @mynote/desktop package:dir`.
// Packaged builds ignore MYNOTE_HIDDEN_WINDOW, so this test shows a window briefly.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, packagedExecutable } from './helpers/app';
import { focusEnd, shownBlocks, waitForSaved, waitForWorkspace } from './helpers/editor';

test.skip(!existsSync(packagedExecutable), 'no packaged build (run package:dir first)');

test('the packaged app opens an encrypted-capable workspace through the worker', async () => {
  const launched = await launchApp({ packaged: true });
  try {
    const status = launched.page.getByTestId('worker-status');
    await expect(status).toHaveAttribute('data-state', 'ready');
    const info = await launched.page.evaluate(async () => {
      const result = await (
        window as unknown as {
          mynote: { call(op: 'ping', payload: object): Promise<{ ok: boolean; value: unknown }> };
        }
      ).mynote.call('ping', {});
      return result;
    });
    expect(info).toMatchObject({
      ok: true,
      value: {
        database: {
          fts5: true,
          journalMode: 'wal',
          cipherVersion: expect.stringMatching(/Multiple Ciphers/),
        },
      },
    });
    expect(existsSync(join(launched.userDataDir, 'workspace', 'mynote.sqlite'))).toBe(true);

    // The asset protocol serves a stored image to the renderer (P6.1).
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
      'base64',
    );
    const width = await launched.page.evaluate(
      async (bytes) => {
        const bridge = (
          window as unknown as {
            mynote: {
              call(
                op: 'assets.add',
                payload: object,
              ): Promise<{ ok: boolean; value: { id: string } }>;
            };
          }
        ).mynote;
        const stored = await bridge.call('assets.add', {
          bytes: new Uint8Array(bytes),
          source: 'paste',
        });
        const image = new Image();
        image.src = `mynote-asset://asset/${stored.value.id}`;
        await image.decode();
        return image.naturalWidth;
      },
      [...png],
    );
    expect(width).toBe(1);
  } finally {
    await launched.close();
  }
});

test('the packaged app carries the license notices of everything it ships (P10.4)', () => {
  const folder = dirname(packagedExecutable);
  const notices = readFileSync(join(folder, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  // BlockNote (MPL-2.0) and the SQLite driver with what it compiles in, each with its license text.
  expect(notices).toMatch(/@blocknote\/core \S+\nLicense: MPL-2\.0\n\nMozilla Public License/);
  expect(notices).toMatch(/better-sqlite3-multiple-ciphers \S+\nLicense: MIT/);
  expect(notices).toContain('SQLite3 Multiple Ciphers');
  // MyNote's own packages are not third-party.
  expect(notices).not.toContain('@mynote/');
  // Electron's and Chromium's notices, added by electron-builder.
  expect(existsSync(join(folder, 'LICENSE.electron.txt'))).toBe(true);
  expect(existsSync(join(folder, 'LICENSES.chromium.html'))).toBe(true);
});

test('the packaged app reopens its workspace with what was typed (P10.4)', async () => {
  const first = await launchApp({ packaged: true });
  const profile = first.userDataDir;
  try {
    await waitForWorkspace(first.page);
    await focusEnd(first.page);
    await first.page.keyboard.type('Gõ trong bản đóng gói');
    await waitForSaved(first.page);
    await first.app.close();

    const again = await launchApp({ packaged: true, userDataDir: profile });
    try {
      await waitForWorkspace(again.page);
      expect((await shownBlocks(again.page)).map((b) => b.text)).toContain('Gõ trong bản đóng gói');
    } finally {
      await again.app.close();
    }
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
});
