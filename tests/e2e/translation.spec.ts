// Translation (ARCHITECTURE.md §14.6, PLAN.md P15.2): Settings › Translation is off by default and
// nothing is sent while it is off; turned on, a translation goes through the main process to the
// stand-in for Google Translate with the chosen languages, and the setting stays on this device.
// The cards that show translations come with P15.3.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { BridgeResult } from '../../apps/desktop/src/shared/bridge';
import type { TranslationResult } from '../../apps/desktop/src/shared/translation';
import { launchApp, type LaunchedApp } from './helpers/app';
import { waitForWorkspace } from './helpers/editor';

let launched: LaunchedApp | null = null;
let server: Server | null = null;
let profile: string | null = null;
/** What reached the stand-in for the web: the original address of each request. */
let requests: URL[] = [];

test.afterEach(async () => {
  await launched?.close();
  launched = null;
  server?.closeAllConnections();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
  if (profile) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  profile = null;
});

/** Answers like Google Translate: the text in brackets, tagged with the target language. */
async function startWeb(): Promise<string> {
  requests = [];
  server = createServer((request, response) => {
    const url = new URL(decodeURIComponent((request.url ?? '/').slice(1)));
    requests.push(url);
    const q = url.searchParams.get('q') ?? '';
    const tl = url.searchParams.get('tl') ?? '';
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify([[[`[${tl}] ${q}`, q, null, null, 3]], null, 'en']));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

async function start(web: string): Promise<Page> {
  launched = await launchApp({ userDataDir: profile!, env: { MYNOTE_E2E_FAKE_WEB: web } });
  await waitForWorkspace(launched.page);
  return launched.page;
}

function translate(page: Page, text: string): Promise<BridgeResult<TranslationResult>> {
  return page.evaluate(
    (t) =>
      (
        window as unknown as {
          mynote: { call(op: string, payload: unknown): Promise<BridgeResult<TranslationResult>> };
        }
      ).mynote.call('translation.translate', { text: t }),
    text,
  );
}

function storedSetting(): unknown {
  const settings = JSON.parse(readFileSync(join(profile!, 'settings.json'), 'utf8')) as {
    translation?: unknown;
  };
  return settings.translation;
}

async function openTranslationSettings(page: Page): Promise<void> {
  await page.getByTestId('open-settings').click();
  await page.getByTestId('settings-section-translation').click();
  await expect(page.getByTestId('settings-translation')).toBeVisible();
}

test('translation is off by default, sends nothing until turned on, and is kept per device', async () => {
  profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  const web = await startWeb();
  let page = await start(web);

  // Off: refused in the main process, and nothing reaches the web.
  const off = await translate(page, 'out of sight, out of mind');
  expect(off).toEqual({ ok: false, error: expect.objectContaining({ code: 'translation-off' }) });
  expect(requests).toEqual([]);

  await openTranslationSettings(page);
  const toggle = page.getByTestId('settings-translation');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('settings-translation-from')).toHaveValue('auto');
  await expect(page.getByTestId('settings-translation-to')).toHaveValue('vi');
  await expect(page.getByTestId('settings-translation-sent')).toContainText(
    'translate.googleapis.com',
  );
  // No password lock here: no warning about encrypted text leaving the computer.
  await expect(page.getByTestId('settings-translation-locked')).toHaveCount(0);

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('settings-translation-to').selectOption('ja');
  await expect.poll(storedSetting).toEqual({ enabled: true, from: 'auto', to: 'ja' });

  const on = await translate(page, 'out of sight, out of mind');
  expect(on).toEqual({
    ok: true,
    value: { text: '[ja] out of sight, out of mind', detected: 'en', from: 'auto', to: 'ja' },
  });
  expect(requests).toHaveLength(1);
  expect(requests[0]!.host).toBe('translate.googleapis.com');
  expect(Object.fromEntries(requests[0]!.searchParams)).toEqual({
    client: 'gtx',
    sl: 'auto',
    tl: 'ja',
    dt: 't',
    q: 'out of sight, out of mind',
  });

  // The payload is checked in the main process: too long or an unknown language is refused.
  const tooLong = await translate(page, 'a'.repeat(5001));
  expect(tooLong).toEqual({
    ok: false,
    error: expect.objectContaining({ code: 'invalid-request' }),
  });
  expect(requests).toHaveLength(1);

  await launched!.close();
  launched = null;

  // Kept on this device.
  page = await start(web);
  await openTranslationSettings(page);
  await expect(page.getByTestId('settings-translation')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('settings-translation-to')).toHaveValue('ja');

  // Off again: nothing more is sent.
  await page.getByTestId('settings-translation').click();
  await expect.poll(storedSetting).toEqual({ enabled: false, from: 'auto', to: 'ja' });
  expect((await translate(page, 'again')).ok).toBe(false);
  expect(requests).toHaveLength(1);
});

test('hidden test windows without a stand-in never reach the web', async () => {
  profile = mkdtempSync(join(tmpdir(), 'mynote-e2e-'));
  launched = await launchApp({ userDataDir: profile });
  const page = launched.page;
  await waitForWorkspace(page);
  await openTranslationSettings(page);
  await page.getByTestId('settings-translation').click();
  await expect.poll(storedSetting).toEqual({ enabled: true, from: 'auto', to: 'vi' });
  const result = await translate(page, 'hello');
  expect(result).toEqual({
    ok: false,
    error: expect.objectContaining({ code: 'translation-failed' }),
  });
});
