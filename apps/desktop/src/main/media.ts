// Media in the main process (ARCHITECTURE.md §6.9, §10): the asset protocol, the file dialogs,
// Save a copy… and Show in folder, copying images, the isolated YouTube player and opening web
// links.
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { Readable } from 'node:stream';
import { parseWebUrl, youTubePlayerUrl, youTubeVideoId } from '@mynote/model';
import {
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  nativeImage,
  protocol,
  session,
  shell,
} from 'electron';
import type { AssetInfo, BridgeResult } from '../shared/bridge';
import { ASSET_SCHEME, assetHeaders, assetIdFromUrl } from './asset-urls';
import type { WorkerHost } from './worker-host';

/** Must run before the app is ready: the scheme behaves like https for images and fetches. */
export function registerAssetScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: ASSET_SCHEME, privileges: { standard: true, secure: true, stream: true } },
  ]);
}

/**
 * Serves `mynote-asset://asset/<id>` to the app's own session. The ID is looked up in the
 * workspace, so a URL can never name a path (§6.9).
 */
export function installAssetProtocol(host: () => WorkerHost | null): void {
  session.defaultSession.protocol.handle(ASSET_SCHEME, async (request) => {
    const id = assetIdFromUrl(request.url);
    const worker = host();
    if (!id || !worker || request.method !== 'GET') return new Response(null, { status: 404 });
    const located = await worker.requestInternal('assets.locate', { id });
    if (!located.ok || !located.value) return new Response(null, { status: 404 });
    const { path, mediaType, size, encrypted } = located.value;
    if (encrypted) {
      // Decrypted and checked by the worker; served from memory, never cached (§4.3).
      const read = await worker.requestInternal('assets.read', { id });
      if (!read.ok || !read.value) return new Response(null, { status: 404 });
      return new Response(read.value.bytes as Uint8Array<ArrayBuffer>, {
        status: 200,
        headers: assetHeaders(mediaType, size, { encrypted: true }),
      });
    }
    try {
      // A file deleted by hand fails here, not halfway through the response.
      await access(path);
      const stream = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
      return new Response(stream, { status: 200, headers: assetHeaders(mediaType, size) });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

function fail(code: string, message: string): BridgeResult<never> {
  return { ok: false, error: { code, message } };
}

const IMAGE_FILTER = {
  name: 'Images',
  extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif'],
};

/** `/image`, `/file`: a file chosen in the system dialog, copied into the asset store. */
export async function chooseAsset(
  worker: WorkerHost,
  window: BrowserWindow | null,
  kind: 'image' | 'file',
): Promise<BridgeResult<{ asset: AssetInfo; name: string } | null>> {
  const options: Electron.OpenDialogOptions = {
    title: kind === 'image' ? 'Add an image' : 'Add a file',
    properties: ['openFile'],
    filters: kind === 'image' ? [IMAGE_FILTER, { name: 'All files', extensions: ['*'] }] : [],
  };
  const picked = window
    ? await dialog.showOpenDialog(window, options)
    : await dialog.showOpenDialog(options);
  const path = picked.filePaths[0];
  if (picked.canceled || !path) return { ok: true, value: null };
  const stored = await worker.requestInternal('assets.import', { path, source: 'file' });
  if (!stored.ok) return stored;
  return { ok: true, value: { asset: stored.value, name: basename(path) } };
}

/** Characters Windows refuses in file names (and control characters). */
const safeName = (name: string) =>
  [...name]
    .map((c) => (c.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(c) ? '_' : c))
    .join('')
    .slice(0, 200);

export async function saveAssetCopy(
  worker: WorkerHost,
  window: BrowserWindow | null,
  input: { id: string; name?: string | undefined },
): Promise<BridgeResult<{ saved: boolean }>> {
  const located = await worker.requestInternal('assets.locate', { id: input.id });
  if (!located.ok) return located;
  if (!located.value) return fail('not-found', 'The file is not in this workspace.');
  const options: Electron.SaveDialogOptions = {
    title: 'Save a copy',
    defaultPath: safeName(input.name ?? 'file'),
  };
  const chosen = window
    ? await dialog.showSaveDialog(window, options)
    : await dialog.showSaveDialog(options);
  if (chosen.canceled || !chosen.filePath) return { ok: true, value: { saved: false } };
  try {
    if (located.value.encrypted) {
      const read = await worker.requestInternal('assets.read', { id: input.id });
      if (!read.ok) return read;
      if (!read.value) return fail('not-found', 'The file is not in this workspace.');
      await writeFile(chosen.filePath, read.value.bytes);
    } else {
      await copyFile(located.value.path, chosen.filePath);
    }
  } catch {
    return fail('internal', 'The copy could not be written there.');
  }
  return { ok: true, value: { saved: true } };
}

export async function showAssetInFolder(
  worker: WorkerHost,
  id: string,
): Promise<BridgeResult<null>> {
  const located = await worker.requestInternal('assets.locate', { id });
  if (!located.ok) return located;
  if (!located.value) return fail('not-found', 'The file is not in this workspace.');
  if (located.value.encrypted) {
    return fail(
      'encrypted',
      'Stored files are encrypted while the password lock is on. Use Save a copy… instead.',
    );
  }
  shell.showItemInFolder(located.value.path);
  return { ok: true, value: null };
}

/** Puts a stored image on the clipboard as a picture. */
/** A stored image as PNG bytes, the picture format every app reads from the clipboard. */
async function imagePng(worker: WorkerHost, id: string): Promise<BridgeResult<Buffer>> {
  const read = await worker.requestInternal('assets.read', { id });
  if (!read.ok) return read;
  if (!read.value) return fail('not-found', 'The image is not in this workspace.');
  // Electron reads PNG and JPEG (and BMP on Windows); other formats come back empty.
  const image = nativeImage.createFromBuffer(Buffer.from(read.value.bytes));
  if (image.isEmpty()) {
    return fail('unsupported', 'This kind of image cannot be copied. Use Save a copy… instead.');
  }
  return { ok: true, value: image.toPNG() };
}

const pngItem = (png: Buffer) => new Blob([new Uint8Array(png)], { type: 'image/png' });

/** Puts a stored image on the clipboard as a picture. */
export async function copyAssetImage(worker: WorkerHost, id: string): Promise<BridgeResult<null>> {
  const png = await imagePng(worker, id);
  if (!png.ok) return png;
  // Electron 45's clipboard takes web-style items.
  await clipboard.write([new ClipboardItem({ 'image/png': pngItem(png.value) })]);
  return { ok: true, value: null };
}

/**
 * MyNote's blocks beside a picture on the clipboard. A format written here never reaches a paste
 * event's `clipboardData` (only the picture does), so MyNote's paste asks for it back
 * (`readClipboardBlocks`). Chromium keeps it as a web custom format, which other apps ignore.
 */
const BLOCKS_FORMAT = 'web application/x-mynote-blocks+json';

/**
 * Ctrl+C on one image block: the picture for other apps, and the block (caption, width) for
 * MyNote, with no text, which other apps would paste instead of the picture. An image Electron
 * cannot read keeps what the copy event wrote (the block and its Markdown).
 */
export async function copyImageBlock(
  worker: WorkerHost,
  input: { id: string; blocks: string },
): Promise<BridgeResult<null>> {
  const png = await imagePng(worker, input.id);
  if (!png.ok) return { ok: true, value: null };
  await clipboard.write([
    new ClipboardItem({ 'image/png': pngItem(png.value), [BLOCKS_FORMAT]: input.blocks }),
  ]);
  return { ok: true, value: null };
}

/** The blocks `copyImageBlock` put beside the picture on the clipboard, or null. */
export async function readClipboardBlocks(): Promise<BridgeResult<string | null>> {
  for (const item of await clipboard.read()) {
    if (!item.types.includes(BLOCKS_FORMAT)) continue;
    const blob = await item.getType(BLOCKS_FORMAT);
    if (blob instanceof Blob) return { ok: true, value: await blob.text() };
  }
  return { ok: true, value: null };
}

/** Opens a web link in the default browser (http and https only). */
/** Web links a test build was asked to open, instead of opening them (see `openWebLink`). */
export const openedLinks: string[] = [];

/**
 * Opens a web link in the default browser. Test builds with hidden windows only record it: a
 * test that clicks a link must never reach the browser of the computer it runs on.
 */
export async function openWebLink(
  raw: string,
  options: { record?: boolean } = {},
): Promise<BridgeResult<null>> {
  const url = parseWebUrl(raw);
  if (!url) return fail('invalid-request', 'Only web addresses can be opened.');
  if (options.record) openedLinks.push(url.href);
  else await shell.openExternal(url.href);
  return { ok: true, value: null };
}

/** Player windows opened since start, for end-to-end tests. */
export const openedPlayers: { url: string; partition: string; persistent: boolean }[] = [];

/**
 * Play (§10): YouTube's privacy-enhanced player in its own window, with an in-memory session, no
 * preload (no app bridge), only the fullscreen permission, and other links sent to the browser.
 * `offline` (test builds) refuses every request of that window instead of reaching YouTube.
 */
export function openPlayer(raw: string, options: { offline: boolean }): BridgeResult<null> {
  const videoId = youTubeVideoId(raw);
  if (!videoId) return fail('invalid-request', 'Only YouTube videos can be played.');
  const playerUrl = youTubePlayerUrl(videoId);
  const playerOrigin = new URL(playerUrl).origin;
  // No "persist:" prefix: the session lives in memory and is gone with the window.
  const partition = `player-${randomUUID()}`;
  const playerSession = session.fromPartition(partition, { cache: false });
  playerSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(permission === 'fullscreen'),
  );
  playerSession.setPermissionCheckHandler((_contents, permission) => permission === 'fullscreen');
  if (options.offline) {
    playerSession.webRequest.onBeforeRequest((_details, callback) => callback({ cancel: true }));
  }
  const window = new BrowserWindow({
    width: 960,
    height: 580,
    title: 'Video',
    autoHideMenuBar: true,
    show: !options.offline,
    webPreferences: {
      partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  window.setMenu(null);
  const external = (url: string) => {
    if (parseWebUrl(url)) void shell.openExternal(url);
  };
  window.webContents.setWindowOpenHandler(({ url }) => {
    external(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      origin = '';
    }
    if (origin === playerOrigin) return;
    event.preventDefault();
    external(url);
  });
  openedPlayers.push({ url: playerUrl, partition, persistent: playerSession.isPersistent() });
  // YouTube refuses to play without a referrer; send its own origin, never anything of the app.
  void window.loadURL(playerUrl, { httpReferrer: `${playerOrigin}/` }).catch(() => {
    // Offline or refused: the window shows the error page.
  });
  return { ok: true, value: null };
}
