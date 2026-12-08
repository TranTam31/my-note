// Stored files on the renderer side (ARCHITECTURE.md §6.9, §10): turning pasted, dropped or
// chosen files into image and file blocks, and reading an asset's size for display.
import { formatBytes, isImageType, MAX_ASSET_BYTES } from '@mynote/model';
import { useEffect, useState } from 'react';
import type { AssetInfo } from '../../../shared/bridge';
import { call, errorMessage } from '../../services/bridge';
import { notify } from '../../services/notices';

export interface StoredFile {
  asset: AssetInfo;
  name: string;
}

/** Image and file blocks as BlockNote takes them. */
export interface MediaBlock {
  type: 'image' | 'file';
  props: { assetId: string; name: string; caption: string };
}

/** An image block for images, a file block for everything else (decided by the bytes, §6.9). */
export function mediaBlock(
  stored: StoredFile,
  wanted: 'image' | 'file' | 'auto' = 'auto',
): MediaBlock {
  const image = isImageType(stored.asset.mediaType) && wanted !== 'file';
  return {
    type: image ? 'image' : 'file',
    props: { assetId: stored.asset.id, name: stored.name, caption: '' },
  };
}

/**
 * Stores pasted or dropped files as assets, in order. Files over the size limit, or that fail,
 * are reported and left out.
 */
export async function storeFiles(
  files: readonly File[],
  source: 'paste' | 'drop',
): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  for (const file of files) {
    if (file.size === 0) continue;
    if (file.size > MAX_ASSET_BYTES) {
      notify({
        message: `“${file.name || 'The file'}” is larger than ${formatBytes(MAX_ASSET_BYTES)} and was not added.`,
        tone: 'error',
      });
      continue;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const asset = await call('assets.add', { bytes, source });
      out.push({ asset, name: file.name || defaultName(asset.mediaType) });
    } catch (error) {
      notify({ message: errorMessage(error), tone: 'error' });
    }
  }
  return out;
}

/** A name for a pasted screenshot, which has none. */
function defaultName(mediaType: string): string {
  const extension = mediaType.startsWith('image/')
    ? mediaType.slice(6).replace('jpeg', 'jpg')
    : 'bin';
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `Pasted ${stamp}.${extension}`;
}

const cache = new Map<string, Promise<AssetInfo | null>>();

function describe(id: string): Promise<AssetInfo | null> {
  let pending = cache.get(id);
  if (!pending) {
    pending = call('assets.describe', { ids: [id] }).then(
      (found) => found[0] ?? null,
      () => {
        cache.delete(id);
        return null;
      },
    );
    cache.set(id, pending);
  }
  return pending;
}

/** An asset's details (undefined while loading, null when it does not exist). */
export function useAssetInfo(id: string): AssetInfo | null | undefined {
  const [info, setInfo] = useState<{ id: string; value: AssetInfo | null } | null>(null);
  useEffect(() => {
    let live = true;
    if (!id) return;
    void describe(id).then((value) => {
      if (live) setInfo({ id, value });
    });
    return () => {
      live = false;
    };
  }, [id]);
  if (!id) return null;
  return info?.id === id ? info.value : undefined;
}

/** Whether a clipboard or drag carries files to store (not text that happens to come with one). */
export function filesToStore(data: DataTransfer | null): File[] {
  if (!data || data.files.length === 0) return [];
  // Word and browsers put a picture of copied text next to it: text wins over that picture.
  const text = data.getData('text/plain').trim();
  const html = data.getData('text/html');
  const htmlText = html
    .replace(/<img\b[^>]*>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
  if (text !== '' || htmlText !== '') return [];
  return [...data.files];
}
