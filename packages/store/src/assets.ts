// Asset store (ARCHITECTURE.md §6.9): files live in `assets/<first two hash chars>/<sha256>` inside
// the workspace folder. Every write goes to `assets/.staging` first, is verified by size and hash,
// then moved into place, so a crash never leaves a half-written asset under its final name.
// Identical bytes are stored once. Synchronous on purpose: it runs in the data worker. With the
// password lock on (§4.3) files are encrypted (AES-256-GCM) and named by a keyed hash.
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { MAX_ASSET_BYTES, SNIFF_BYTES, sniffMediaType } from '@mynote/model';
import { eq } from 'drizzle-orm';
import { StoreError } from './errors';
import { assetFileName, decryptAsset, encryptAsset, type AssetKeys } from './keys';
import { assets } from './schema';
import type { WorkspaceDb } from './workspace';

export const ASSETS_FOLDER = 'assets';
const STAGING_FOLDER = '.staging';
const CHUNK = 1024 * 1024;

export type AssetSource = 'paste' | 'drop' | 'file' | 'preview' | 'import' | 'site';

export interface AssetInfo {
  id: string;
  sha256: string;
  mediaType: string;
  size: number;
  source: string | null;
  createdAt: number;
}

/** What the asset functions need of an open workspace. */
export interface AssetWorkspace {
  readonly dir: string;
  readonly db: WorkspaceDb;
  /** Set while an encrypted workspace is unlocked; null for a plain one. */
  readonly keys?: { readonly assets: AssetKeys } | null;
}

const keysOf = (ws: AssetWorkspace): AssetKeys | null => ws.keys?.assets ?? null;

interface StoreOptions {
  /** Largest accepted size; defaults to 100 MB (§6.9). */
  maxBytes?: number;
}

const stagingDir = (dir: string) => join(dir, ASSETS_FOLDER, STAGING_FOLDER);
const relativePath = (sha256: string) => `${sha256.slice(0, 2)}/${sha256}`;

/** Absolute path of a stored asset's file (its keyed name when the workspace is encrypted). */
export function assetFilePath(dir: string, sha256: string, keys?: AssetKeys | null): string {
  const name = assetFileName(sha256, keys);
  return join(dir, ASSETS_FOLDER, name.slice(0, 2), name);
}

/** The asset's path inside the workspace folder, with forward slashes (`assets/ab/ab…`). */
export function assetRelativePath(sha256: string, keys?: AssetKeys | null): string {
  const name = assetFileName(sha256, keys);
  return `${ASSETS_FOLDER}/${name.slice(0, 2)}/${name}`;
}

function tooLarge(maxBytes: number): StoreError {
  return new StoreError(
    'asset-too-large',
    `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`,
  );
}

function toInfo(row: typeof assets.$inferSelect): AssetInfo {
  return {
    id: row.id,
    sha256: row.sha256,
    mediaType: row.mediaType,
    size: row.size,
    source: row.source,
    createdAt: row.createdAt,
  };
}

export function getAsset(db: WorkspaceDb, id: string): AssetInfo | null {
  const row = db.select().from(assets).where(eq(assets.id, id)).get();
  return row ? toInfo(row) : null;
}

function bySha(db: WorkspaceDb, sha256: string): AssetInfo | null {
  const row = db.select().from(assets).where(eq(assets.sha256, sha256)).get();
  return row ? toInfo(row) : null;
}

/** SHA-256 and size of a file on disk. */
function hashFile(path: string): { sha256: string; size: number } {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(CHUNK);
  const fd = openSync(path, 'r');
  let size = 0;
  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, CHUNK, null);
      if (read === 0) break;
      hash.update(buffer.subarray(0, read));
      size += read;
    }
  } finally {
    closeSync(fd);
  }
  return { sha256: hash.digest('hex'), size };
}

const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** The plain bytes of an asset file, checked against its hash and size; null when they differ. */
function readVerified(
  path: string,
  sha256: string,
  size: number,
  keys: AssetKeys | null,
): Buffer | null {
  try {
    const file = readFileSync(path);
    const plain = keys ? decryptAsset(file, sha256, keys) : file;
    if (!plain || plain.length !== size || sha256Of(plain) !== sha256) return null;
    return plain;
  } catch {
    return null;
  }
}

function fileMatches(path: string, sha256: string, size: number, keys: AssetKeys | null): boolean {
  if (keys) return readVerified(path, sha256, size, keys) !== null;
  try {
    if (statSync(path).size !== size) return false;
    return hashFile(path).sha256 === sha256;
  } catch {
    return false;
  }
}

/**
 * An asset's plain bytes, decrypted when the workspace is encrypted and always checked against
 * its hash. Throws `damaged-asset` when the file is missing or does not match.
 */
export function readAssetBytes(ws: AssetWorkspace, sha256: string, size: number): Buffer {
  const keys = keysOf(ws);
  const bytes = readVerified(assetFilePath(ws.dir, sha256, keys), sha256, size, keys);
  if (!bytes) throw new StoreError('damaged-asset', 'A stored file is missing or damaged.');
  return bytes;
}

/**
 * Moves a staged file into place after checking it holds exactly the expected bytes. An existing
 * file with the right bytes is kept; one with other bytes (damaged) is replaced.
 */
function placeStaged(
  dir: string,
  staged: string,
  sha256: string,
  size: number,
  keys: AssetKeys | null,
): void {
  if (!fileMatches(staged, sha256, size, keys)) {
    throw new StoreError('internal', 'The file changed while it was being stored.');
  }
  const target = assetFilePath(dir, sha256, keys);
  if (fileMatches(target, sha256, size, keys)) return;
  mkdirSync(dirname(target), { recursive: true });
  renameSync(staged, target);
}

/** Writes bytes (encrypted when there are keys) through the staging folder into place. */
function writeStaged(dir: string, bytes: Uint8Array, sha256: string, keys: AssetKeys | null): void {
  const staged = newStagingFile(dir);
  try {
    try {
      writeAll(staged.fd, keys ? encryptAsset(bytes, sha256, keys) : bytes);
      fsyncSync(staged.fd);
    } finally {
      closeSync(staged.fd);
    }
    placeStaged(dir, staged.path, sha256, bytes.byteLength, keys);
  } finally {
    rmSync(staged.path, { force: true });
  }
}

function newStagingFile(dir: string): { path: string; fd: number } {
  mkdirSync(stagingDir(dir), { recursive: true });
  const path = join(stagingDir(dir), randomUUID());
  return { path, fd: openSync(path, 'wx') };
}

function insertRow(
  db: WorkspaceDb,
  input: { sha256: string; mediaType: string; size: number; source: AssetSource },
): AssetInfo {
  return db.transaction((tx) => {
    const existing = tx.select().from(assets).where(eq(assets.sha256, input.sha256)).get();
    if (existing) return toInfo(existing);
    const row = {
      id: randomUUID(),
      sha256: input.sha256,
      path: relativePath(input.sha256),
      mediaType: input.mediaType,
      size: input.size,
      source: input.source,
      createdAt: Date.now(),
    };
    tx.insert(assets).values(row).run();
    return toInfo(row);
  });
}

/** Stores bytes (a pasted screenshot, a dropped file, a preview image) and returns the asset. */
export function storeAssetBytes(
  ws: AssetWorkspace,
  input: { bytes: Uint8Array; source: AssetSource },
  options: StoreOptions = {},
): AssetInfo {
  const maxBytes = options.maxBytes ?? MAX_ASSET_BYTES;
  const { bytes } = input;
  if (bytes.byteLength > maxBytes) throw tooLarge(maxBytes);
  const sha256 = sha256Of(bytes);
  const keys = keysOf(ws);
  const existing = bySha(ws.db, sha256);
  // Already stored: nothing to write unless its file went missing or was damaged.
  if (existing && fileMatches(assetFilePath(ws.dir, sha256, keys), sha256, existing.size, keys)) {
    return existing;
  }
  writeStaged(ws.dir, bytes, sha256, keys);
  return (
    existing ??
    insertRow(ws.db, {
      sha256,
      mediaType: sniffMediaType(bytes.subarray(0, SNIFF_BYTES)),
      size: bytes.byteLength,
      source: input.source,
    })
  );
}

/**
 * Writes an asset's file (no row) into a workspace folder, checked against the hash and size it
 * must have: how an archive's files arrive in a new workspace (§11.3).
 */
export function writeAssetFile(
  dir: string,
  bytes: Uint8Array,
  sha256: string,
  size: number,
  keys: AssetKeys | null = null,
): void {
  if (bytes.byteLength !== size || sha256Of(bytes) !== sha256) {
    throw new StoreError('invalid-change', 'A stored file does not match its checksum.');
  }
  writeStaged(dir, bytes, sha256, keys);
}

/**
 * Writes a file exactly as it is stored (already encrypted) at `relative` inside the workspace,
 * through the staging folder: how an encrypted backup's files return (§11.4). The caller checks
 * the bytes first; the asset check after opening proves they decrypt.
 */
export function writeStoredFile(dir: string, relative: string, bytes: Uint8Array): void {
  const staged = newStagingFile(dir);
  try {
    try {
      writeAll(staged.fd, bytes);
      fsyncSync(staged.fd);
    } finally {
      closeSync(staged.fd);
    }
    const target = join(dir, ...relative.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    renameSync(staged.path, target);
  } finally {
    rmSync(staged.path, { force: true });
  }
}

/** Copies a file chosen by the user into the asset store, streaming, without loading it whole. */
export function importAssetFile(
  ws: AssetWorkspace,
  input: { path: string; source: AssetSource },
  options: StoreOptions = {},
): AssetInfo {
  const maxBytes = options.maxBytes ?? MAX_ASSET_BYTES;
  let stat;
  try {
    stat = statSync(input.path);
  } catch (error) {
    throw new StoreError('not-found', 'The file could not be read.', { cause: error });
  }
  if (!stat.isFile()) throw new StoreError('not-found', 'Only files can be added.');
  if (stat.size > maxBytes) throw tooLarge(maxBytes);
  // Encrypted: the whole file is needed for one authenticated encryption (at most 100 MB).
  if (keysOf(ws)) {
    let bytes: Buffer;
    try {
      bytes = readFileSync(input.path);
    } catch (error) {
      throw new StoreError('not-found', 'The file could not be read.', { cause: error });
    }
    return storeAssetBytes(ws, { bytes, source: input.source }, options);
  }

  const staged = newStagingFile(ws.dir);
  try {
    const hash = createHash('sha256');
    const head = Buffer.alloc(SNIFF_BYTES);
    let headLength = 0;
    let size = 0;
    const source = openSync(input.path, 'r');
    try {
      const buffer = Buffer.allocUnsafe(CHUNK);
      for (;;) {
        const read = readSync(source, buffer, 0, CHUNK, null);
        if (read === 0) break;
        size += read;
        // The file may grow while it is read.
        if (size > maxBytes) throw tooLarge(maxBytes);
        const chunk = buffer.subarray(0, read);
        if (headLength < SNIFF_BYTES) {
          headLength += chunk.copy(head, headLength, 0, SNIFF_BYTES - headLength);
        }
        hash.update(chunk);
        writeAll(staged.fd, chunk);
      }
      fsyncSync(staged.fd);
    } finally {
      closeSync(source);
      closeSync(staged.fd);
    }
    const sha256 = hash.digest('hex');
    const existing = bySha(ws.db, sha256);
    placeStaged(ws.dir, staged.path, sha256, size, null);
    return (
      existing ??
      insertRow(ws.db, {
        sha256,
        mediaType: sniffMediaType(head.subarray(0, headLength)),
        size,
        source: input.source,
      })
    );
  } finally {
    rmSync(staged.path, { force: true });
  }
}

function writeAll(fd: number, bytes: Uint8Array): void {
  let offset = 0;
  while (offset < bytes.byteLength) {
    offset += writeSync(fd, bytes, offset, bytes.byteLength - offset);
  }
}

/** Removes what an interrupted write left in the staging folder (§6.9). Returns how many. */
export function cleanAssetStaging(dir: string): number {
  const staging = stagingDir(dir);
  if (!existsSync(staging)) return 0;
  let removed = 0;
  for (const name of readdirSync(staging)) {
    try {
      unlinkSync(join(staging, name));
      removed++;
    } catch {
      rmSync(join(staging, name), { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}

/** Assets whose file is missing from the workspace folder (reported at open, §6.9). */
export function missingAssetFiles(ws: AssetWorkspace): AssetInfo[] {
  return ws.db
    .select()
    .from(assets)
    .all()
    .filter((row) => !existsSync(assetFilePath(ws.dir, row.sha256, keysOf(ws))))
    .map(toInfo);
}

/** Asset details for blocks that show a stored file (size on file blocks). */
export function describeAssets(db: WorkspaceDb, ids: readonly string[]): AssetInfo[] {
  const out: AssetInfo[] = [];
  for (const id of new Set(ids)) {
    const info = getAsset(db, id);
    if (info) out.push(info);
  }
  return out;
}
