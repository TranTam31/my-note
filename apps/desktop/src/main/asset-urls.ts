// The asset protocol's URL and header rules (ARCHITECTURE.md §6.9). Pure, so they are unit-tested
// without Electron.
import { isImageType, OCTET_STREAM } from '@mynote/model';

export const ASSET_SCHEME = 'mynote-asset';
const ASSET_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The asset ID named by a `mynote-asset://asset/<id>` URL, or null. */
export function assetIdFromUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== `${ASSET_SCHEME}:` || url.hostname !== 'asset') return null;
  if (url.search !== '' || url.hash !== '') return null;
  const id = url.pathname.slice(1);
  return ASSET_ID.test(id) ? id.toLowerCase() : null;
}

/**
 * Response headers for an asset: images as themselves, everything else as opaque bytes. Files of
 * an encrypted workspace (§4.3) are never cached, so nothing decrypted is left on disk.
 */
export function assetHeaders(
  mediaType: string,
  size: number,
  options: { encrypted?: boolean } = {},
): Record<string, string> {
  return {
    'Content-Type': isImageType(mediaType) ? mediaType : OCTET_STREAM,
    'Content-Length': String(size),
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    // Asset IDs never change content.
    'Cache-Control': options.encrypted ? 'no-store' : 'private, max-age=31536000, immutable',
  };
}
