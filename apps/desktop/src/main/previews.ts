// Link previews (ARCHITECTURE.md §10), fetched in the main process only after the user chose
// Mention, Bookmark or Embed. The request carries the URL and nothing else: no cookies, no
// referrer, no note content. Plain Node (no Electron), so the network guards are tested directly.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type Socket } from 'node:net';
import zlib from 'node:zlib';
import {
  isImageType,
  MAX_PREVIEW_IMAGE_BYTES,
  parseWebUrl,
  sniffMediaType,
  youTubeVideoId,
  type LinkPreview,
} from '@mynote/model';
import { z } from 'zod';

export const PREVIEW_LIMITS = {
  /** Bytes read from a page or an oEmbed answer. */
  pageBytes: 1024 * 1024,
  imageBytes: MAX_PREVIEW_IMAGE_BYTES,
  /** Time for one fetch, redirects included. */
  timeoutMs: 8_000,
  redirects: 3,
} as const;

export type PreviewErrorCode = 'preview-refused' | 'preview-failed' | 'preview-timeout';

export class PreviewError extends Error {
  constructor(
    readonly code: PreviewErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PreviewError';
  }
}

// ---------------------------------------------------------------------------------------------
// Addresses

// Two lists: Node checks an IPv4 address against IPv6 rules too, so the IPv4-mapped rule below
// would refuse every IPv4 address if the families shared one list.
const reservedV4 = new BlockList();
const reservedV6 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  reservedV4.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 96], // unspecified, loopback, IPv4-compatible
  ['::ffff:0:0', 96], // IPv4-mapped: refused whatever the IPv4 address
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // local NAT64
  ['100::', 64], // discard
  ['2001::', 23], // IETF protocol assignments (Teredo included)
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 (can embed a private IPv4 address)
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local (deprecated)
  ['ff00::', 8], // multicast
] as const) {
  reservedV6.addSubnet(network, prefix, 'ipv6');
}

/**
 * Whether an address is on the public internet: not loopback, private, link-local, CGNAT,
 * multicast, documentation or otherwise reserved, in IPv4, IPv6 or IPv4-mapped form (§10).
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return false;
  return family === 4 ? !reservedV4.check(address, 'ipv4') : !reservedV6.check(address, 'ipv6');
}

// ---------------------------------------------------------------------------------------------
// Fetching

export interface PreviewDeps {
  /** DNS answers for a host name; the system resolver by default. */
  resolve?: ((hostname: string) => Promise<LookupAddress[]>) | undefined;
  /** Which connected addresses are allowed; `isPublicAddress` by default. */
  allowAddress?: ((address: string) => boolean) | undefined;
  /** Stores a preview image's bytes as an asset; returns its ID. */
  storeImage(bytes: Uint8Array): Promise<string | undefined>;
  /**
   * Development and test builds only: sends every request to a local stand-in for the web. The
   * guards still apply to the original URL; the connection goes to the rewritten one.
   */
  rewrite?: ((url: URL) => URL) | undefined;
  /**
   * Site icons already fetched, by origin (`null`: the site has none), so many mentions of one
   * site fetch its icon once (PLAN.md P11.11). The bytes, not asset IDs: an ID belongs to one
   * workspace, and storing the same bytes again finds the existing asset.
   */
  iconCache?: Map<string, Uint8Array | null> | undefined;
  /** Tests only: smaller limits, so the limits are checked quickly. */
  limits?: Partial<Record<keyof typeof PREVIEW_LIMITS, number>>;
}

const limitsOf = (deps: PreviewDeps) => ({ ...PREVIEW_LIMITS, ...deps.limits });

const systemResolve = (hostname: string): Promise<LookupAddress[]> =>
  new Promise((resolve, reject) => {
    dnsLookup(hostname, { all: true, verbatim: true }, (error, addresses) =>
      error ? reject(error) : resolve(addresses),
    );
  });

const refused = (message: string) => new PreviewError('preview-refused', message);
const failed = (message: string) => new PreviewError('preview-failed', message);

interface Fetched {
  url: URL;
  contentType: string;
  body: Buffer;
}

interface GetOptions {
  accept: string;
  maxBytes: number;
  /** Stop at the limit and keep what was read (pages), instead of failing (images, JSON). */
  truncate: boolean;
}

/** The guards every URL passes before a connection: web scheme, a host name, no IP literal. */
function checkUrl(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw refused('Only web addresses (http and https) can be previewed.');
  }
  if (url.username || url.password) throw refused('Addresses with a user name are not fetched.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0) throw refused('Addresses given as IP numbers are not fetched.');
  if (host === '' || !host.includes('.') || host.endsWith('.local')) {
    throw refused('Only public web sites can be previewed.');
  }
}

/** GET with redirects (each one checked again), a size limit and one deadline for everything. */
async function guardedGet(start: URL, options: GetOptions, deps: PreviewDeps): Promise<Fetched> {
  const deadline = Date.now() + limitsOf(deps).timeoutMs;
  let url = start;
  for (let hop = 0; ; hop++) {
    checkUrl(url);
    const response = await requestOnce(url, options, deps, deadline);
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400 && response.headers.location) {
      response.resume();
      if (hop >= limitsOf(deps).redirects) throw refused('The site redirected too many times.');
      try {
        url = new URL(response.headers.location, url);
      } catch {
        throw failed('The site redirected to an invalid address.');
      }
      continue;
    }
    if (status !== 200) {
      response.resume();
      throw failed(`The site answered with status ${status}.`);
    }
    const declared = Number(response.headers['content-length']);
    if (!options.truncate && Number.isFinite(declared) && declared > options.maxBytes) {
      response.destroy();
      throw failed('The file is too large to preview.');
    }
    const body = await readLimited(response, options, deadline);
    return { url, contentType: String(response.headers['content-type'] ?? ''), body };
  }
}

function requestOnce(
  url: URL,
  options: GetOptions,
  deps: PreviewDeps,
  deadline: number,
): Promise<IncomingMessage> {
  const allow = deps.allowAddress ?? isPublicAddress;
  const resolve = deps.resolve ?? systemResolve;
  const target = deps.rewrite ? deps.rewrite(url) : url;
  const client = target.protocol === 'https:' ? https : http;
  return new Promise((resolvePromise, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      reject(new PreviewError('preview-timeout', 'The site took too long to answer.'));
      return;
    }
    const request = client.request(target, {
      method: 'GET',
      agent: false,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MyNote link preview)',
        Accept: options.accept,
        'Accept-Encoding': 'gzip, deflate, br',
      },
      // Every DNS answer must be public, or nothing is sent (§10).
      lookup: (hostname, lookupOptions, callback) => {
        resolve(hostname).then(
          (addresses) => {
            if (addresses.length === 0 || addresses.some((a) => !allow(a.address))) {
              callback(refused('The address points to this computer or a private network.'), '');
              return;
            }
            if ((lookupOptions as { all?: boolean }).all) {
              (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, addresses);
            } else callback(null, addresses[0]!.address, addresses[0]!.family);
          },
          (error: unknown) => callback(error as NodeJS.ErrnoException, ''),
        );
      },
    });
    const timer = setTimeout(() => {
      request.destroy(new PreviewError('preview-timeout', 'The site took too long to answer.'));
    }, remaining);
    // The address actually connected to is checked too.
    request.on('socket', (socket: Socket) => {
      socket.once('connect', () => {
        if (!socket.remoteAddress || !allow(socket.remoteAddress)) {
          request.destroy(refused('The address points to this computer or a private network.'));
        }
      });
    });
    request.on('response', (response) => {
      response.once('close', () => clearTimeout(timer));
      resolvePromise(response);
    });
    request.on('error', (error) => {
      clearTimeout(timer);
      reject(error instanceof PreviewError ? error : failed('The site could not be reached.'));
    });
    request.end();
  });
}

function readLimited(
  response: IncomingMessage,
  options: GetOptions,
  deadline: number,
): Promise<Buffer> {
  const encoding = String(response.headers['content-encoding'] ?? '').toLowerCase();
  const decoder =
    encoding === 'gzip' || encoding === 'x-gzip'
      ? zlib.createGunzip()
      : encoding === 'deflate'
        ? zlib.createInflate()
        : encoding === 'br'
          ? zlib.createBrotliDecompress()
          : null;
  const stream = decoder ? response.pipe(decoder) : response;
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (error: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      response.destroy();
      decoder?.destroy();
      if (error) reject(error);
      else resolve(Buffer.concat(chunks, size));
    };
    const timer = setTimeout(
      () => finish(new PreviewError('preview-timeout', 'The site took too long to answer.')),
      Math.max(0, deadline - Date.now()),
    );
    stream.on('data', (chunk: Buffer) => {
      if (done) return;
      if (size + chunk.length > options.maxBytes) {
        if (!options.truncate) {
          finish(failed('The file is too large to preview.'));
          return;
        }
        chunks.push(chunk.subarray(0, options.maxBytes - size));
        size = options.maxBytes;
        finish(null);
        return;
      }
      chunks.push(chunk);
      size += chunk.length;
    });
    stream.on('end', () => finish(null));
    stream.on('error', (error) =>
      finish(error instanceof PreviewError ? error : failed('The answer could not be read.')),
    );
    response.on('aborted', () => finish(failed('The connection was closed early.')));
  });
}

// ---------------------------------------------------------------------------------------------
// Reading pages

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const clean = (text: string | undefined, max: number): string | undefined => {
  if (text === undefined) return undefined;
  const value = decodeEntities(text).replace(/\s+/g, ' ').trim();
  if (value === '') return undefined;
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const pattern = /([a-zA-Z_:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (let match = pattern.exec(tag); match; match = pattern.exec(tag)) {
    out[match[1]!.toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return out;
}

export interface PagePreview {
  title?: string;
  description?: string;
  siteName?: string;
  image?: string;
  /** Icons the page names (`<link rel="icon">`, Apple touch icons), best first; never SVG. */
  icons?: string[];
}

/** Icons a page's head names, best first: sized PNG and ICO icons, then touch icons. */
function pageIcons(head: string, base: URL): string[] {
  const found: { href: string; rank: number }[] = [];
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const attrs = attributes(tag);
    const rel = (attrs.rel ?? '').toLowerCase().split(/\s+/);
    if (!rel.includes('icon') && !rel.includes('apple-touch-icon')) continue;
    if (rel.includes('mask-icon') || !attrs.href) continue;
    const type = (attrs.type ?? '').toLowerCase();
    if (type.includes('svg') || /\.svg(\?|#|$)/i.test(attrs.href)) continue;
    let href: string;
    try {
      const resolved = new URL(decodeEntities(attrs.href.trim()), base);
      if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') continue;
      href = resolved.href;
    } catch {
      continue;
    }
    // A 32 px icon reads best at text size; touch icons (180 px) are a good second choice.
    const size = Number(/(\d+)x\d+/.exec(attrs.sizes ?? '')?.[1] ?? 0);
    const rank = rel.includes('apple-touch-icon') ? 2 : size === 0 || size >= 32 ? 0 : 1;
    found.push({ href, rank });
  }
  return found
    .sort((a, b) => a.rank - b.rank)
    .map((icon) => icon.href)
    .filter((href, index, all) => all.indexOf(href) === index);
}

/** Title, description, site name and image of an HTML page, from its head (Open Graph first). */
export function parseHtmlPreview(html: string, base: URL): PagePreview {
  const end = html.search(/<\/head\s*>|<body[\s>]/i);
  const head = end === -1 ? html : html.slice(0, end);
  const meta: Record<string, string> = {};
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = attributes(tag);
    const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
    if (key && attrs.content !== undefined && !(key in meta)) meta[key] = attrs.content;
  }
  const titleTag = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  let image: string | undefined;
  const rawImage = meta['og:image'] ?? meta['og:image:url'] ?? meta['twitter:image'];
  if (rawImage) {
    try {
      const resolved = new URL(decodeEntities(rawImage.trim()), base);
      if (resolved.protocol === 'https:' || resolved.protocol === 'http:') image = resolved.href;
    } catch {
      image = undefined;
    }
  }
  const out: PagePreview = {};
  const title = clean(meta['og:title'] ?? meta['twitter:title'] ?? titleTag, 1_000);
  const description = clean(
    meta['og:description'] ?? meta['twitter:description'] ?? meta.description,
    2_000,
  );
  const siteName = clean(meta['og:site_name'], 200);
  if (title) out.title = title;
  if (description) out.description = description;
  if (siteName) out.siteName = siteName;
  if (image) out.image = image;
  const icons = pageIcons(head, base);
  if (icons.length > 0) out.icons = icons;
  return out;
}

function decodeText(body: Buffer, contentType: string): string {
  const declared = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  const sniffed = /<meta[^>]+charset=["']?([\w-]+)/i.exec(
    body.subarray(0, 2048).toString('latin1'),
  )?.[1];
  for (const label of [declared, sniffed, 'utf-8']) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(body);
    } catch {
      // Unknown label: try the next one.
    }
  }
  return body.toString('utf8');
}

const oEmbedSchema = z.object({
  title: z.string().max(10_000).optional(),
  author_name: z.string().max(10_000).optional(),
  provider_name: z.string().max(10_000).optional(),
  thumbnail_url: z.string().max(8_192).optional(),
});

const displayHost = (url: URL) => url.hostname.replace(/^www\./, '');

async function fetchImageBytes(
  raw: string | undefined,
  deps: PreviewDeps,
): Promise<Uint8Array | undefined> {
  const parsed = raw ? parseWebUrl(raw) : null;
  if (!parsed) return undefined;
  try {
    const { body } = await guardedGet(
      new URL(parsed.href),
      { accept: 'image/*', maxBytes: limitsOf(deps).imageBytes, truncate: false },
      deps,
    );
    // Accepted only if the bytes are an image, whatever the server said (§10).
    if (!isImageType(sniffMediaType(body.subarray(0, 32)))) return undefined;
    return new Uint8Array(body);
  } catch {
    // A preview without its image is still a preview.
    return undefined;
  }
}

async function fetchImage(raw: string | undefined, deps: PreviewDeps): Promise<string | undefined> {
  const bytes = await fetchImageBytes(raw, deps);
  return bytes ? await deps.storeImage(bytes) : undefined;
}

/**
 * The site's icon for a web mention (PLAN.md P11.11): the first icon the page names that is
 * really an image, else `/favicon.ico`; once per origin when the caller keeps a cache.
 */
async function fetchIcon(page: URL, named: readonly string[], deps: PreviewDeps) {
  const origin = page.origin;
  let bytes = deps.iconCache?.get(origin);
  if (bytes === undefined) {
    for (const href of [...named.slice(0, 2), new URL('/favicon.ico', page).href]) {
      bytes = await fetchImageBytes(href, deps);
      if (bytes) break;
    }
    if (deps.iconCache) {
      // A few hundred sites at most in a session; the oldest goes first.
      if (deps.iconCache.size >= 500) deps.iconCache.delete(deps.iconCache.keys().next().value!);
      deps.iconCache.set(origin, bytes ?? null);
    }
  }
  return bytes ? await deps.storeImage(bytes) : undefined;
}

/**
 * Fetches a preview: YouTube through its oEmbed endpoint, other sites from their page's head.
 * The preview image, if any, is stored as an asset. Throws `PreviewError`.
 */
export async function fetchPreview(
  raw: string,
  kind: 'mention' | 'bookmark' | 'embed',
  deps: PreviewDeps,
): Promise<LinkPreview> {
  const parsed = parseWebUrl(raw);
  if (!parsed) throw refused('Only web addresses (http and https) can be previewed.');
  const url = new URL(parsed.href);
  const videoId = youTubeVideoId(url.href);
  if (kind === 'embed' && !videoId) throw refused('Only YouTube videos can be embedded.');

  if (videoId) {
    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.searchParams.set('format', 'json');
    endpoint.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
    const { body } = await guardedGet(
      endpoint,
      { accept: 'application/json', maxBytes: limitsOf(deps).pageBytes, truncate: false },
      deps,
    );
    let data: z.infer<typeof oEmbedSchema>;
    try {
      data = oEmbedSchema.parse(JSON.parse(body.toString('utf8')));
    } catch {
      throw failed('YouTube sent an answer that could not be read.');
    }
    const thumbnailAssetId = await fetchImage(data.thumbnail_url, deps);
    const preview: LinkPreview = {
      url: url.href,
      title: clean(data.title, 1_000) ?? 'YouTube video',
      provider: clean(data.provider_name, 200) ?? 'YouTube',
    };
    const author = clean(data.author_name, 1_000);
    if (author) preview.author = author;
    if (thumbnailAssetId) preview.thumbnailAssetId = thumbnailAssetId;
    return preview;
  }

  const page = await guardedGet(
    url,
    {
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      maxBytes: limitsOf(deps).pageBytes,
      truncate: true,
    },
    deps,
  );
  const isHtml = /html|xml/i.test(page.contentType) || page.contentType === '';
  const head: PagePreview = isHtml
    ? parseHtmlPreview(decodeText(page.body, page.contentType), page.url)
    : {};
  const thumbnailAssetId = await fetchImage(head.image, deps);
  const preview: LinkPreview = {
    url: url.href,
    title: head.title ?? displayHost(url),
    provider: head.siteName ?? displayHost(page.url),
  };
  if (head.description) preview.description = head.description;
  if (thumbnailAssetId) preview.thumbnailAssetId = thumbnailAssetId;
  // Only mentions show the site's icon; YouTube's is drawn by the app (no fetch).
  if (kind === 'mention') {
    const iconAssetId = await fetchIcon(page.url, head.icons ?? [], deps);
    if (iconAssetId) preview.iconAssetId = iconAssetId;
  }
  return preview;
}
