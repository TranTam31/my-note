// Sites saved to the web tabs' start page (PLAN.md P12.3): read once from the workspace, kept here
// for the start page and the bar's ★, and written through the data worker. A site's icon is the
// page's icon redrawn as a small PNG, so every format the web uses arrives as one the store keeps.
import { useSyncExternalStore } from 'react';
import type { SavedSite } from '../../shared/bridge';
import { request } from './bridge';
import { notify } from './notices';

let sites: SavedSite[] | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

function set(next: SavedSite[]): void {
  sites = next;
  emit();
}

function load(): void {
  if (loading) return;
  loading = request('sites.list', {}).then((result) => {
    set(result.ok ? result.value : []);
    if (!result.ok) loading = null;
  });
}

/** The saved sites in order; null until they are read. */
export function useSavedSites(): SavedSite[] | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      load();
      return () => listeners.delete(listener);
    },
    () => sites,
  );
}

/** The same page for the ★: the address without its `#part` and a lone trailing slash. */
function samePage(a: string, b: string): boolean {
  const plain = (url: string) => url.replace(/#.*$/, '').replace(/\/$/, '');
  return plain(a) === plain(b);
}

/** The saved site for this address, if there is one. */
export function siteFor(list: readonly SavedSite[] | null, url: string | null): SavedSite | null {
  if (!list || url === null) return null;
  return list.find((site) => samePage(site.url, url)) ?? null;
}

const ICON_PX = 64;

/** A page's icon (any image the page gave, as a data URL) redrawn as a 64 px PNG. */
export async function iconBytes(dataUrl: string | undefined): Promise<Uint8Array | undefined> {
  if (!dataUrl) return undefined;
  try {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = ICON_PX;
    canvas.height = ICON_PX;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, ICON_PX, ICON_PX);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
  } catch {
    // A site without a usable icon gets its letter.
    return undefined;
  }
}

/** Saves a removed site again, before the one that followed it. */
async function putBack(site: SavedSite, beforeId: string | null): Promise<void> {
  const result = await request('sites.add', {
    url: site.url,
    title: site.title,
    ...(site.iconAssetId ? { iconAssetId: site.iconAssetId } : {}),
  });
  if (!result.ok) {
    failed(result.error.message);
    return;
  }
  set([...(sites ?? []), result.value]);
  if (beforeId && (sites ?? []).some((other) => other.id === beforeId)) {
    await savedSites.move(result.value.id, beforeId);
  }
}

function failed(message: string): void {
  notify({ message, tone: 'error' });
}

export const savedSites = {
  async add(input: { url: string; title: string; favicon?: string }): Promise<SavedSite | null> {
    const icon = await iconBytes(input.favicon);
    const result = await request('sites.add', {
      url: input.url,
      title: input.title,
      ...(icon ? { icon } : {}),
    });
    if (!result.ok) {
      failed(result.error.message);
      return null;
    }
    set([...(sites ?? []), result.value]);
    return result.value;
  },

  async update(
    id: string,
    change: { url?: string; title?: string; favicon?: string },
  ): Promise<SavedSite | null> {
    const icon = await iconBytes(change.favicon);
    const result = await request('sites.update', {
      id,
      ...(change.url === undefined ? {} : { url: change.url }),
      ...(change.title === undefined ? {} : { title: change.title }),
      ...(icon ? { icon } : {}),
    });
    if (!result.ok) {
      failed(result.error.message);
      return null;
    }
    set((sites ?? []).map((site) => (site.id === id ? result.value : site)));
    return result.value;
  },

  /** Removes a site, with Undo putting it back where it was, its icon included. */
  async removeWithUndo(site: SavedSite): Promise<void> {
    const order = sites ?? [];
    const next = order[order.findIndex((other) => other.id === site.id) + 1] ?? null;
    const result = await request('sites.remove', { id: site.id });
    if (!result.ok) {
      failed(result.error.message);
      return;
    }
    set((sites ?? []).filter((other) => other.id !== site.id));
    notify({
      message: `Removed “${site.title}” from the start page.`,
      action: {
        label: 'Undo',
        run: () => void putBack(site, next?.id ?? null),
      },
    });
  },

  async move(id: string, beforeId: string | null): Promise<void> {
    const result = await request('sites.move', { id, beforeId });
    if (result.ok) set(result.value);
    else failed(result.error.message);
  },
};
