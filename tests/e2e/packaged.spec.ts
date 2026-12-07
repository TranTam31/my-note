// P1.6 gate in the packaged runtime: the driver loads from app.asar.unpacked, the worker starts
// from inside app.asar, and migrations come from the resources folder.
// Run with `pnpm test:e2e:packaged` after `pnpm --filter @mynote/desktop package:dir`.
// Packaged builds ignore MYNOTE_HIDDEN_WINDOW, so this test shows a window briefly.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, packagedExecutable } from './helpers/app';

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
  } finally {
    await launched.close();
  }
});
