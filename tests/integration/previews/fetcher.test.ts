// The link preview fetcher's network guards (PLAN.md P6.4; ARCHITECTURE.md §10), against a local
// HTTP server standing in for the web. DNS answers are supplied by the test.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fetchPreview,
  isPublicAddress,
  PreviewError,
  type PreviewDeps,
} from '../../../apps/desktop/src/main/previews';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 9, 9]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 1, 2, 3]);

type Route = (request: IncomingMessage, response: ServerResponse) => void;

let server: Server;
let port: number;
let routes: Map<string, Route>;
let seen: IncomingMessage[];
let stored: Uint8Array[];

beforeEach(async () => {
  routes = new Map();
  seen = [];
  stored = [];
  server = createServer((request, response) => {
    seen.push(request);
    const route = routes.get(request.url ?? '');
    if (route) route(request, response);
    else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Host names resolve as given here; loopback (the test server) counts as public. */
function deps(dns: Record<string, string[]> = {}, extra: Partial<PreviewDeps> = {}): PreviewDeps {
  return {
    resolve: (hostname) =>
      Promise.resolve(
        (dns[hostname] ?? ['127.0.0.1']).map((address) => ({
          address,
          family: address.includes(':') ? 6 : 4,
        })),
      ),
    allowAddress: (address) => address === '127.0.0.1' || isPublicAddress(address),
    storeImage: (bytes) => {
      stored.push(bytes);
      return Promise.resolve(`00000000-0000-4000-8000-${String(stored.length).padStart(12, '0')}`);
    },
    ...extra,
  };
}

const site = (path = '/') => `http://site.example:${port}${path}`;
const html = (head: string) => `<!doctype html><html><head>${head}</head><body>Body</body></html>`;

function page(body: string | Buffer, headers: Record<string, string> = {}): Route {
  return (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
    response.end(body);
  };
}

function redirect(location: string): Route {
  return (_request, response) => response.writeHead(302, { Location: location }).end();
}

async function expectPreviewError(promise: Promise<unknown>, code: string): Promise<void> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(PreviewError);
  expect((error as PreviewError).code).toBe(code);
}

describe('addresses', () => {
  it('refuses private and loopback DNS answers before any request', async () => {
    routes.set('/', page(html('<title>Secret</title>')));
    for (const answer of [['127.0.0.1'], ['10.0.0.5'], ['::1'], ['8.8.8.8', '192.168.1.10']]) {
      // The real rule: only public addresses, so the test server itself is refused.
      await expectPreviewError(
        fetchPreview(
          site(),
          'bookmark',
          deps({ 'site.example': answer }, { allowAddress: undefined }),
        ),
        'preview-refused',
      );
    }
    expect(seen).toHaveLength(0);
  });

  it('refuses IP literals and non-web addresses without a request', async () => {
    for (const url of [
      `http://127.0.0.1:${port}/`,
      `http://[::1]:${port}/`,
      `http://2130706433:${port}/`,
      'http://localhost/',
      'http://printer.local/',
    ]) {
      await expectPreviewError(fetchPreview(url, 'bookmark', deps()), 'preview-refused');
    }
    await expectPreviewError(
      fetchPreview('file:///C:/Windows/win.ini', 'mention', deps()),
      'preview-refused',
    );
    expect(seen).toHaveLength(0);
  });

  it('checks every redirect again, and refuses one that leads to a private address', async () => {
    routes.set('/go', redirect(`http://intranet.example:${port}/admin`));
    routes.set('/admin', page(html('<title>Admin</title>')));
    await expectPreviewError(
      fetchPreview(site('/go'), 'bookmark', deps({ 'intranet.example': ['192.168.0.2'] })),
      'preview-refused',
    );
    expect(seen.map((r) => r.url)).toEqual(['/go']);

    routes.set('/file', redirect('file:///C:/Windows/win.ini'));
    await expectPreviewError(fetchPreview(site('/file'), 'bookmark', deps()), 'preview-refused');
  });

  it('refuses a connection to an address the lookup did not allow', async () => {
    routes.set('/', page(html('<title>Hi</title>')));
    // The connected address is checked too (here: nothing is allowed).
    await expectPreviewError(
      fetchPreview(
        site(),
        'bookmark',
        deps(
          {},
          {
            resolve: undefined,
            rewrite: () => new URL(`http://127.0.0.1:${port}/`),
            allowAddress: () => false,
          },
        ),
      ),
      'preview-refused',
    );
  });
});

describe('limits', () => {
  it('follows at most three redirects', async () => {
    routes.set('/r1', redirect('/page'));
    routes.set('/r2', redirect('/r1'));
    routes.set('/r3', redirect('/r2'));
    routes.set('/r4', redirect('/r3'));
    routes.set('/page', page(html('<title>Arrived</title>')));
    const preview = await fetchPreview(site('/r3'), 'bookmark', deps());
    expect(preview.title).toBe('Arrived');
    await expectPreviewError(fetchPreview(site('/r4'), 'bookmark', deps()), 'preview-refused');
  });

  it('reads a page only up to the size limit', async () => {
    const big = html('<title>Big page</title>') + 'x'.repeat(3 * 1024 * 1024);
    routes.set('/', page(big));
    const preview = await fetchPreview(
      site(),
      'bookmark',
      deps({}, { limits: { pageBytes: 4096 } }),
    );
    expect(preview.title).toBe('Big page');
  });

  it('gives up after the time limit', async () => {
    routes.set('/slow', () => {
      // Never answers.
    });
    const started = Date.now();
    await expectPreviewError(
      fetchPreview(site('/slow'), 'bookmark', deps({}, { limits: { timeoutMs: 300 } })),
      'preview-timeout',
    );
    expect(Date.now() - started).toBeLessThan(3_000);

    routes.set('/trickle', (_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.write('<html><head>');
      // The body never ends.
    });
    await expectPreviewError(
      fetchPreview(site('/trickle'), 'bookmark', deps({}, { limits: { timeoutMs: 300 } })),
      'preview-timeout',
    );
  });

  it('stores the preview image only when its bytes are an image within the limit', async () => {
    const head = (image: string) =>
      html(`<meta property="og:title" content="T"><meta property="og:image" content="${image}">`);
    routes.set('/ok', page(head('/img.png')));
    routes.set('/img.png', (_q, r) => r.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG));
    routes.set('/fake', page(head('/fake.png')));
    routes.set('/fake.png', (_q, r) =>
      r.writeHead(200, { 'Content-Type': 'image/png' }).end('<script>alert(1)</script>'),
    );
    routes.set('/huge', page(head('/huge.png')));
    routes.set('/huge.png', (_q, r) =>
      r
        .writeHead(200, { 'Content-Type': 'image/png' })
        .end(Buffer.concat([PNG, Buffer.alloc(5000)])),
    );

    const ok = await fetchPreview(site('/ok'), 'bookmark', deps());
    expect(ok.thumbnailAssetId).toBeDefined();
    expect(Buffer.from(stored[0]!)).toEqual(PNG);

    const fake = await fetchPreview(site('/fake'), 'bookmark', deps());
    expect(fake).toMatchObject({ title: 'T' });
    expect(fake.thumbnailAssetId).toBeUndefined();

    const huge = await fetchPreview(
      site('/huge'),
      'bookmark',
      deps({}, { limits: { imageBytes: 1000 } }),
    );
    expect(huge.thumbnailAssetId).toBeUndefined();
    expect(stored).toHaveLength(1);
  });
});

describe('previews', () => {
  it('sends only the URL: no cookies, no referrer', async () => {
    routes.set(
      '/article',
      page(
        gzipSync(
          html(
            '<meta property="og:title" content="Bài viết &amp; ảnh"><meta property="og:site_name" content="Báo"><meta name="description" content="Mô tả">',
          ),
        ),
        { 'Content-Encoding': 'gzip' },
      ),
    );
    const preview = await fetchPreview(site('/article'), 'bookmark', deps());
    expect(preview).toEqual({
      url: site('/article'),
      title: 'Bài viết & ảnh',
      description: 'Mô tả',
      provider: 'Báo',
    });
    const headers = seen[0]!.headers;
    expect(headers.cookie).toBeUndefined();
    expect(headers.referer).toBeUndefined();
    expect(headers['user-agent']).toContain('MyNote');
  });

  it('falls back to the host name when the page has no title', async () => {
    routes.set('/plain', (_q, r) => r.writeHead(200, { 'Content-Type': 'text/plain' }).end('hi'));
    expect(await fetchPreview(site('/plain'), 'mention', deps())).toEqual({
      url: site('/plain'),
      title: 'site.example',
      provider: 'site.example',
    });
  });

  it('reads YouTube through oEmbed and stores its thumbnail', async () => {
    const rewrite = (url: URL) =>
      new URL(`/${encodeURIComponent(url.href)}`, `http://127.0.0.1:${port}`);
    const oembed = new URL('https://www.youtube.com/oembed');
    oembed.searchParams.set('format', 'json');
    oembed.searchParams.set('url', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    routes.set(`/${encodeURIComponent(oembed.href)}`, (_q, r) =>
      r.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          title: 'Never Gonna Give You Up',
          author_name: 'Rick Astley',
          provider_name: 'YouTube',
          thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        }),
      ),
    );
    routes.set(
      `/${encodeURIComponent('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')}`,
      (_q, r) => r.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG),
    );
    const preview = await fetchPreview(
      'https://youtu.be/dQw4w9WgXcQ',
      'embed',
      deps({}, { rewrite }),
    );
    expect(preview).toMatchObject({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      title: 'Never Gonna Give You Up',
      author: 'Rick Astley',
      provider: 'YouTube',
    });
    expect(preview.thumbnailAssetId).toBeDefined();
    expect(Buffer.from(stored[0]!)).toEqual(JPEG);
  });

  it('stores the site icon a page names for mentions only, never SVG (P11.11)', async () => {
    routes.set(
      '/article',
      page(
        html(
          '<title>A</title><link rel="mask-icon" href="/mask.png">' +
            '<link rel="icon" type="image/svg+xml" href="/icon.svg">' +
            '<link rel="apple-touch-icon" href="/touch.png">' +
            '<link rel="shortcut icon" sizes="32x32" href="/icon-32.png">',
        ),
      ),
    );
    const image =
      (bytes: Buffer): Route =>
      (_q, r) =>
        r.writeHead(200, { 'Content-Type': 'image/png' }).end(bytes);
    routes.set('/icon-32.png', image(PNG));
    routes.set('/touch.png', image(JPEG));
    routes.set('/icon.svg', image(PNG));
    const mention = await fetchPreview(site('/article'), 'mention', deps());
    expect(mention.iconAssetId).toBeDefined();
    expect(Buffer.from(stored.at(-1)!)).toEqual(PNG);
    expect(seen.map((r) => r.url)).toEqual(['/article', '/icon-32.png']);

    const bookmark = await fetchPreview(site('/article'), 'bookmark', deps());
    expect(bookmark.iconAssetId).toBeUndefined();
    expect(seen.map((r) => r.url).slice(2)).toEqual(['/article']);
  });

  it('falls back to /favicon.ico, and fetches a site icon once with a cache (P11.11)', async () => {
    const ICO = Buffer.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0]);
    routes.set('/a', page(html('<title>A</title>')));
    routes.set('/b', page(html('<title>B</title>')));
    routes.set('/favicon.ico', (_q, r) =>
      r.writeHead(200, { 'Content-Type': 'image/x-icon' }).end(ICO),
    );
    const iconCache = new Map<string, Uint8Array | null>();
    const first = await fetchPreview(site('/a'), 'mention', deps({}, { iconCache }));
    const second = await fetchPreview(site('/b'), 'mention', deps({}, { iconCache }));
    expect(first.iconAssetId).toBeDefined();
    expect(second.iconAssetId).toBeDefined();
    expect(seen.map((r) => r.url)).toEqual(['/a', '/favicon.ico', '/b']);
    // The same bytes are stored again for each preview (an ID belongs to one workspace).
    expect(stored.map((bytes) => Buffer.from(bytes))).toEqual([ICO, ICO]);

    // A site without an icon is remembered too.
    routes.delete('/favicon.ico');
    const elsewhere = `http://other.example:${port}/a`;
    expect((await fetchPreview(elsewhere, 'mention', deps({}, { iconCache }))).iconAssetId).toBe(
      undefined,
    );
    await fetchPreview(elsewhere, 'mention', deps({}, { iconCache }));
    expect(seen.map((r) => r.url).slice(3)).toEqual(['/a', '/favicon.ico', '/a']);
  });

  it('embeds YouTube only, and reports pages that fail', async () => {
    await expectPreviewError(fetchPreview(site('/'), 'embed', deps()), 'preview-refused');
    routes.set('/gone', (_q, r) => r.writeHead(500).end());
    await expectPreviewError(fetchPreview(site('/gone'), 'bookmark', deps()), 'preview-failed');
    expect(seen.map((r) => r.url)).toEqual(['/gone']);
  });
});
