// Media rules shared by the store, the main process and the renderer (ARCHITECTURE.md §6.9, §10).
// Pure: no file system, no network.

/** Largest file stored as an asset (§6.9). */
export const MAX_ASSET_BYTES = 100 * 1024 * 1024;
/** Largest preview image accepted from the web (§10). */
export const MAX_PREVIEW_IMAGE_BYTES = 5 * 1024 * 1024;

export const OCTET_STREAM = 'application/octet-stream';

/** Media types shown as images. SVG is not one: it can carry scripts, so it is kept as a file. */
export const IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
  // Site icons for web mentions (PLAN.md P11.11).
  'image/x-icon',
] as const;

export function isImageType(mediaType: string): boolean {
  return (IMAGE_TYPES as readonly string[]).includes(mediaType);
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  return signature.every((value, i) => bytes[offset + i] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = '';
  for (let i = offset; i < offset + length && i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

/** Bytes needed by `sniffMediaType`. */
export const SNIFF_BYTES = 32;

/**
 * The media type of a file from its first bytes, never from its name (§6.9). Unknown formats are
 * `application/octet-stream`.
 */
export function sniffMediaType(head: Uint8Array): string {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (ascii(head, 0, 6) === 'GIF87a' || ascii(head, 0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') return 'image/webp';
  if (ascii(head, 0, 2) === 'BM' && head.length >= 14) return 'image/bmp';
  // ICO: reserved 0, type 1, then a non-zero image count.
  if (startsWith(head, [0, 0, 1, 0]) && head.length >= 6 && (head[4]! | head[5]!) !== 0) {
    return 'image/x-icon';
  }
  if (ascii(head, 4, 4) === 'ftyp') {
    const brand = ascii(head, 8, 4);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand.startsWith('M4A')) return 'audio/mp4';
    return 'video/mp4';
  }
  if (ascii(head, 0, 5) === '%PDF-') return 'application/pdf';
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) return 'application/zip';
  if (ascii(head, 0, 3) === 'ID3' || startsWith(head, [0xff, 0xfb])) return 'audio/mpeg';
  if (ascii(head, 0, 4) === 'OggS') return 'audio/ogg';
  if (startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm';
  return OCTET_STREAM;
}

/** A readable size: `512 B`, `1.4 KB`, `12 MB`. */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** The parts of a WHATWG URL used here (this package does not depend on DOM or Node types). */
export interface WebUrl {
  readonly href: string;
  readonly protocol: string;
  readonly hostname: string;
  readonly username: string;
  readonly password: string;
  readonly pathname: string;
  readonly searchParams: { get(name: string): string | null };
}

const UrlClass = (globalThis as unknown as { URL: new (input: string) => WebUrl }).URL;

/** An http(s) URL with a host, or null. */
export function parseWebUrl(raw: string): WebUrl | null {
  const text = raw.trim();
  if (text === '' || /\s/.test(text) || text.length > 8_192) return null;
  let url: WebUrl;
  try {
    url = new UrlClass(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.hostname === '' || url.username !== '' || url.password !== '') return null;
  return url;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** The video ID of a YouTube watch, short, embed or Shorts link, or null. */
export function youTubeVideoId(raw: string): string | null {
  const url = parseWebUrl(raw);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, '');
  let id: string | null = null;
  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1] ?? null;
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const [, first, second] = url.pathname.split('/');
    if (first === 'watch') id = url.searchParams.get('v');
    else if (first === 'embed' || first === 'shorts' || first === 'live') id = second ?? null;
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

/** YouTube's privacy-enhanced player for a video (§10). */
export function youTubePlayerUrl(videoId: string): string {
  if (!YOUTUBE_ID.test(videoId)) throw new Error('Not a YouTube video ID.');
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1`;
}

/** A link preview as stored on bookmarks, embeds and web mentions (§6.3, §10). */
export interface LinkPreview {
  url: string;
  title: string;
  description?: string;
  provider?: string;
  author?: string;
  thumbnailAssetId?: string;
  /** The site's icon (web mentions, PLAN.md P11.11). */
  iconAssetId?: string;
}

/** A link block for a web address: an embed for a YouTube video, else a bookmark (PLAN.md P11.12). */
export interface WebLinkBlock {
  type: 'embed' | 'bookmark';
  props: { url: string; title?: string; description?: string };
}

/**
 * The block an imported web address becomes: an embed for a YouTube video, a bookmark for any
 * other http(s) address (titles and descriptions kept for bookmarks), or null for anything else.
 */
export function webLinkBlock(
  raw: string,
  details: { title?: string; description?: string } = {},
): WebLinkBlock | null {
  const url = raw.trim();
  if (!parseWebUrl(url)) return null;
  if (youTubeVideoId(url)) return { type: 'embed', props: { url } };
  const props: WebLinkBlock['props'] = { url };
  const title = details.title?.trim().slice(0, 10_000);
  const description = details.description?.trim().slice(0, 10_000);
  if (title) props.title = title;
  if (description) props.description = description;
  return { type: 'bookmark', props };
}

/** Notion record types that hold only a web address (PLAN.md P11.12). */
const NOTION_WEB_TYPES = new Set(['bookmark', 'embed', 'drive', 'video']);

/**
 * The block a Notion clipboard record of a bookmark, embed, Google Drive file or video becomes, or
 * null (another type, no web address, or a video that is not on YouTube: Notion's own uploads
 * have addresses that expire).
 */
export function notionRecordWebBlock(record: unknown): WebLinkBlock | null {
  if (!record || typeof record !== 'object') return null;
  const data = record as Record<string, unknown>;
  const type = String(data.type);
  if (!NOTION_WEB_TYPES.has(type)) return null;
  const properties = (
    data.properties && typeof data.properties === 'object' ? data.properties : {}
  ) as Record<string, unknown>;
  const format = (data.format && typeof data.format === 'object' ? data.format : {}) as Record<
    string,
    unknown
  >;
  const plain = (rich: unknown) =>
    Array.isArray(rich)
      ? rich
          .map((part) => (Array.isArray(part) && typeof part[0] === 'string' ? part[0] : ''))
          .join('')
      : '';
  const drive = (
    format.drive_properties && typeof format.drive_properties === 'object'
      ? format.drive_properties
      : {}
  ) as Record<string, unknown>;
  const candidates = [
    plain(properties.link),
    plain(properties.source),
    typeof format.display_source === 'string' ? format.display_source : '',
    typeof drive.url === 'string' ? drive.url : '',
  ];
  const url = candidates.find((candidate) => parseWebUrl(candidate) !== null);
  if (!url) return null;
  if (type === 'video' && !youTubeVideoId(url)) return null;
  const title = plain(properties.title) || (typeof drive.title === 'string' ? drive.title : '');
  return webLinkBlock(url, { title, description: plain(properties.description) });
}
