// Translation through Google Translate's public web endpoint (ARCHITECTURE.md §14.6, PLAN.md
// P15.2), against a local HTTP server standing in for it: what is sent, pieces and their spacing,
// errors, the deadline, the cache and the setting.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GOOGLE_WEB_URL,
  googleWebProvider,
  TranslationError,
  Translator,
} from '../../../apps/desktop/src/main/translate';
import type { TranslationSettings } from '../../../apps/desktop/src/shared/translation';

type Handler = (query: URLSearchParams, response: ServerResponse) => void;

let server: Server;
let origin: string;
let handler: Handler;
let seen: { url: URL; headers: IncomingMessage['headers'] }[];

/** Answers like Google: each sentence of `q` "translated" as its upper case. */
const upperCase: Handler = (query, response) => {
  const q = query.get('q') ?? '';
  const sentences = q.match(/[^.!?]+[.!?]*\s*/g) ?? [q];
  response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(
    JSON.stringify([sentences.map((s) => [s.toUpperCase(), s, null, null, 3]), null, 'en']),
  );
};

beforeEach(async () => {
  seen = [];
  handler = upperCase;
  server = createServer((request, response) => {
    // The original address arrives URL-encoded in the path, as in test builds of the app.
    const url = new URL(decodeURIComponent((request.url ?? '/').slice(1)));
    seen.push({ url, headers: request.headers });
    handler(url.searchParams, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function translator(
  settings: Partial<TranslationSettings> = {},
  extra: { timeoutMs?: number } = {},
): { translator: Translator; saved: TranslationSettings[] } {
  let stored: TranslationSettings | undefined = {
    enabled: true,
    from: 'auto',
    to: 'vi',
    ...settings,
  };
  const saved: TranslationSettings[] = [];
  return {
    translator: new Translator({
      provider: googleWebProvider({
        rewrite: (url) => new URL(`/${encodeURIComponent(url.href)}`, origin),
      }),
      stored: () => stored,
      save: (value) => {
        stored = value;
        saved.push(value);
      },
      ...extra,
    }),
    saved,
  };
}

async function failure(promise: Promise<unknown>): Promise<TranslationError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(TranslationError);
  return error as TranslationError;
}

describe('Google Translate web provider', () => {
  it('sends the text and the languages to the fixed address, and nothing else', async () => {
    const { translator: t } = translator({ from: 'en', to: 'vi' });
    const result = await t.translate('out of sight, out of mind');
    expect(result).toEqual({
      text: 'OUT OF SIGHT, OUT OF MIND',
      detected: 'en',
      from: 'en',
      to: 'vi',
    });
    expect(seen).toHaveLength(1);
    const { url, headers } = seen[0]!;
    expect(`${url.origin}${url.pathname}`).toBe(GOOGLE_WEB_URL);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client: 'gtx',
      sl: 'en',
      tl: 'vi',
      dt: 't',
      q: 'out of sight, out of mind',
    });
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
  });

  it('translates long text in pieces, in order, keeping its spacing', async () => {
    const { translator: t } = translator();
    const paragraph = `${'One sentence here. '.repeat(40).trim()}`;
    const text = `  ${paragraph}\n\n${paragraph}\n`;
    const result = await t.translate(text);
    expect(result.text).toBe(text.toUpperCase());
    expect(seen.length).toBeGreaterThan(1);
    for (const { url } of seen) {
      const q = url.searchParams.get('q')!;
      expect(q.length).toBeLessThanOrEqual(1200);
      expect(q).toBe(q.trim());
    }
  });

  it('says when Google limits requests, fails or answers nonsense', async () => {
    const { translator: t } = translator();
    handler = (_q, response) => response.writeHead(429).end('<html>Too many</html>');
    expect((await failure(t.translate('a'))).code).toBe('translation-limited');
    handler = (_q, response) => response.writeHead(500).end();
    const error = await failure(t.translate('b'));
    expect(error.code).toBe('translation-failed');
    expect(error.message).toContain('500');
    handler = (_q, response) => response.writeHead(200).end('<html>not json</html>');
    expect((await failure(t.translate('c'))).code).toBe('translation-failed');
    handler = (_q, response) => response.writeHead(200).end('[[]]');
    expect((await failure(t.translate('d'))).code).toBe('translation-failed');
  });

  it('refuses redirects, so it never leaves the fixed host', async () => {
    const { translator: t } = translator();
    handler = (_q, response) =>
      response.writeHead(302, { Location: 'http://elsewhere.example/' }).end();
    expect((await failure(t.translate('hello'))).code).toBe('translation-failed');
    expect(seen).toHaveLength(1);
  });

  it('gives up after the deadline', async () => {
    const { translator: t } = translator({}, { timeoutMs: 200 });
    handler = () => {
      // Never answers.
    };
    const started = Date.now();
    expect((await failure(t.translate('slow'))).code).toBe('translation-timeout');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('reaches nothing when test builds refuse the web', async () => {
    const t = new Translator({
      provider: googleWebProvider({ rewrite: () => null }),
      stored: () => ({ enabled: true, from: 'auto', to: 'vi' }),
      save: () => {},
    });
    expect((await failure(t.translate('hello'))).code).toBe('translation-failed');
    expect(seen).toHaveLength(0);
  });
});

describe('Translator', () => {
  it('sends nothing while translation is off, the default', async () => {
    const t = new Translator({
      provider: googleWebProvider({
        rewrite: (url) => new URL(`/${encodeURIComponent(url.href)}`, origin),
      }),
      stored: () => undefined,
      save: () => {},
    });
    expect(t.settings()).toEqual({ enabled: false, from: 'auto', to: 'vi' });
    expect((await failure(t.translate('hello'))).code).toBe('translation-off');
    expect(seen).toHaveLength(0);
  });

  it('refuses empty and too long text before sending anything', async () => {
    const { translator: t } = translator();
    expect((await failure(t.translate('   '))).code).toBe('translation-failed');
    expect((await failure(t.translate('a'.repeat(5001)))).code).toBe('translation-failed');
    expect(seen).toHaveLength(0);
  });

  it('answers again from memory, per language pair, keeping the last 100', async () => {
    const { translator: t } = translator();
    await t.translate('hello');
    await t.translate('hello');
    expect(seen).toHaveLength(1);
    t.set({ to: 'ja' });
    await t.translate('hello');
    expect(seen).toHaveLength(2);
    // A failure is not kept.
    handler = (_q, response) => response.writeHead(500).end();
    await failure(t.translate('broken'));
    handler = upperCase;
    await t.translate('broken');
    expect(seen).toHaveLength(4);
    // Fill the cache past its size: the oldest ("hello" to Vietnamese... and to Japanese) go.
    for (let i = 0; i < 100; i++) await t.translate(`word ${i}`);
    const before = seen.length;
    await t.translate('word 99');
    expect(seen.length).toBe(before);
    await t.translate('hello');
    expect(seen.length).toBe(before + 1);
  });

  it('saves changes to the setting, keeping the rest', () => {
    const { translator: t, saved } = translator({ enabled: false });
    expect(t.set({ enabled: true })).toEqual({ enabled: true, from: 'auto', to: 'vi' });
    expect(t.set({ from: 'en', to: 'fr' })).toEqual({ enabled: true, from: 'en', to: 'fr' });
    expect(saved).toEqual([
      { enabled: true, from: 'auto', to: 'vi' },
      { enabled: true, from: 'en', to: 'fr' },
    ]);
  });
});
