// MyNote's native archive (ARCHITECTURE.md §11.3): a complete copy of a workspace in one ZIP.
//   manifest.json      format, version, counts, and the size and SHA-256 of every other file
//   meta.json          workspace facts (ID, root block, creation time)
//   blocks/NNNN.jsonl  every block row, trash included, a chunk per file
//   assets.jsonl       every asset row
//   imports.json       import runs and the origins of imported blocks
//   sites.json         saved sites of the web tabs' start page (version 2 on)
//   history/NNNN.jsonl edit history by day, a chunk per file (version 3 on)
//   assets/<sha256>    every stored file, under its own hash
// Writing: manifest last, into a `.partial` file renamed when complete. Reading: the file list
// must match the manifest exactly and every file its checksum before anything is used. Turning
// the rows into a workspace (and checking them against the block registry) is the store's job.
import { createHash } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import { z } from 'zod';
import { ZIP_LIMITS, type ZipArchive } from './zip';
import { ZipWriter } from './zip-writer';

export const ARCHIVE_FORMAT = 'mynote-archive';
/**
 * 2 added `sites.json` (PLAN.md P12.3); version 1 archives are read with no saved sites.
 * 3 added `history/` (PLAN.md P14.4); older archives are read with no history.
 */
export const ARCHIVE_VERSION = 3;

export const ARCHIVE_LIMITS = {
  /** Block rows per `blocks/NNNN.jsonl` file, and bytes before a chunk is closed early. */
  chunkRows: 20_000,
  chunkBytes: 64 * 1024 * 1024,
  /** Room for the JSON files under the reader's entry limit. */
  maxAssets: ZIP_LIMITS.maxEntries - 1_000,
  /** `manifest.json`, `meta.json`, `imports.json`, `sites.json`. */
  maxSmallFileBytes: 64 * 1024 * 1024,
};

export interface ArchiveBlock {
  seq: number;
  id: string;
  type: string;
  parentId: string | null;
  sortKey: string;
  content: unknown;
  props: unknown;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface ArchiveAsset {
  id: string;
  sha256: string;
  mediaType: string;
  size: number;
  source: string | null;
  createdAt: number;
}

export interface ArchiveImportRun {
  id: string;
  source: string;
  name: string;
  report: unknown;
  createdAt: number;
}

export interface ArchiveOrigin {
  importRunId: string;
  sourceSystem: string;
  sourceId: string;
  localId: string;
}

export interface ArchiveSite {
  id: string;
  url: string;
  title: string;
  iconAssetId: string | null;
  sortKey: string;
  createdAt: number;
  updatedAt: number;
}

/** One row of the edit history (ARCHITECTURE.md §14.1). */
export interface ArchiveHistoryRow {
  blockId: string;
  day: string;
  pageId: string;
  kind: 'created' | 'changed' | 'deleted';
  before: unknown;
}

/** Every row an archive carries. */
export interface ArchiveRows {
  meta: Record<string, string>;
  blocks: ArchiveBlock[];
  assets: ArchiveAsset[];
  importRuns: ArchiveImportRun[];
  origins: ArchiveOrigin[];
  sites: ArchiveSite[];
  history: ArchiveHistoryRow[];
}

const fileSchema = z.object({
  size: z.number().int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

const manifestSchema = z.object({
  format: z.literal(ARCHIVE_FORMAT),
  version: z.number().int().min(1),
  createdAt: z.number().int(),
  app: z.string().max(200),
  workspaceId: z.string().max(100),
  counts: z.object({
    blocks: z.number().int().min(0),
    assets: z.number().int().min(0),
    importRuns: z.number().int().min(0),
    origins: z.number().int().min(0),
    sites: z.number().int().min(0).optional(),
    history: z.number().int().min(0).optional(),
  }),
  blockFiles: z.array(z.string().regex(/^blocks\/\d{4,6}\.jsonl$/)).max(100_000),
  historyFiles: z
    .array(z.string().regex(/^history\/\d{4,6}\.jsonl$/))
    .max(100_000)
    .optional(),
  files: z.record(z.string(), fileSchema),
});

export type ArchiveManifest = z.infer<typeof manifestSchema>;

const timeSchema = z.number().int().min(0).max(8.64e15);
const blockSchema = z
  .object({
    seq: z.number().int().min(1),
    id: z.string().min(1).max(100),
    type: z.string().min(1).max(100),
    parentId: z.string().min(1).max(100).nullable(),
    sortKey: z.string().min(1).max(1_000),
    content: z.unknown(),
    props: z.unknown(),
    createdAt: timeSchema,
    updatedAt: timeSchema,
    deletedAt: timeSchema.nullable(),
  })
  .strict();
const assetSchema = z
  .object({
    id: z.string().min(1).max(100),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    mediaType: z.string().min(1).max(200),
    size: z.number().int().min(0),
    source: z.string().max(100).nullable(),
    createdAt: timeSchema,
  })
  .strict();
const importsSchema = z
  .object({
    importRuns: z.array(
      z
        .object({
          id: z.string().min(1).max(100),
          source: z.string().max(100),
          name: z.string().max(1_000),
          report: z.unknown(),
          createdAt: timeSchema,
        })
        .strict(),
    ),
    origins: z.array(
      z
        .object({
          importRunId: z.string().min(1).max(100),
          sourceSystem: z.string().max(100),
          sourceId: z.string().max(10_000),
          localId: z.string().min(1).max(100),
        })
        .strict(),
    ),
  })
  .strict();
const sitesSchema = z.array(
  z
    .object({
      id: z.string().min(1).max(100),
      url: z.string().min(1).max(8_192),
      title: z.string().max(1_000),
      iconAssetId: z.string().min(1).max(100).nullable(),
      sortKey: z.string().min(1).max(1_000),
      createdAt: timeSchema,
      updatedAt: timeSchema,
    })
    .strict(),
);
const historySchema = z
  .object({
    blockId: z.string().min(1).max(100),
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    pageId: z.string().min(1).max(100),
    kind: z.enum(['created', 'changed', 'deleted']),
    before: z.unknown(),
  })
  .strict();
const metaSchema = z.record(z.string().max(200), z.string().max(10_000));

export type ArchiveErrorCode =
  'not-an-archive' | 'newer-version' | 'checksum' | 'mismatch' | 'invalid' | 'too-large';

export class ArchiveError extends Error {
  constructor(
    readonly code: ArchiveErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ArchiveError';
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

export interface WriteArchiveOptions {
  /** The app name and version, recorded in the manifest. */
  app: string;
  /** An asset's bytes by its hash. */
  readAsset(sha256: string): Promise<Uint8Array>;
  now?: number;
}

export interface WriteArchiveResult {
  bytes: number;
  manifest: ArchiveManifest;
}

/** Writes `rows` and their assets to a new archive at `path` (replacing what is there). */
export async function writeArchive(
  path: string,
  rows: ArchiveRows,
  options: WriteArchiveOptions,
): Promise<WriteArchiveResult> {
  if (rows.assets.length > ARCHIVE_LIMITS.maxAssets) {
    throw new ArchiveError(
      'too-large',
      `The workspace has more than ${ARCHIVE_LIMITS.maxAssets.toLocaleString('en')} files, more than one archive can hold.`,
    );
  }
  const partial = `${path}.partial`;
  const handle = await open(partial, 'w');
  let closed = false;
  try {
    const zip = new ZipWriter(handle, { maxRatio: ZIP_LIMITS.maxRatio / 2 });
    const files: ArchiveManifest['files'] = {};
    const add = async (name: string, data: Uint8Array, compress = true) => {
      files[name] = { size: data.length, sha256: sha256(data) };
      await zip.add(name, data, { compress });
    };
    const json = (value: unknown) => encoder.encode(JSON.stringify(value));

    await add('meta.json', json(rows.meta));
    /** Writes rows as JSON lines in numbered chunks under `folder`, and returns the file names. */
    const addChunks = async (folder: string, values: readonly unknown[]): Promise<string[]> => {
      const names: string[] = [];
      let lines: string[] = [];
      let bytes = 0;
      const flush = async () => {
        if (lines.length === 0) return;
        const name = `${folder}/${String(names.length + 1).padStart(4, '0')}.jsonl`;
        names.push(name);
        await add(name, encoder.encode(`${lines.join('\n')}\n`));
        lines = [];
        bytes = 0;
      };
      for (const value of values) {
        const line = JSON.stringify(value);
        lines.push(line);
        bytes += line.length;
        if (lines.length >= ARCHIVE_LIMITS.chunkRows || bytes >= ARCHIVE_LIMITS.chunkBytes)
          await flush();
      }
      await flush();
      return names;
    };
    const blockFiles = await addChunks('blocks', rows.blocks);
    const historyFiles = await addChunks('history', rows.history);
    await add(
      'assets.jsonl',
      encoder.encode(rows.assets.map((a) => `${JSON.stringify(a)}\n`).join('')),
    );
    await add('imports.json', json({ importRuns: rows.importRuns, origins: rows.origins }));
    await add('sites.json', json(rows.sites));
    for (const asset of rows.assets) {
      const data = await options.readAsset(asset.sha256);
      if (data.length !== asset.size || sha256(data) !== asset.sha256) {
        throw new ArchiveError('checksum', `A stored file is damaged (${asset.sha256}).`);
      }
      // Media files are compressed already; storing them is faster and loses nothing.
      await add(`assets/${asset.sha256}`, data, false);
    }
    const manifest: ArchiveManifest = {
      format: ARCHIVE_FORMAT,
      version: ARCHIVE_VERSION,
      createdAt: options.now ?? Date.now(),
      app: options.app,
      workspaceId: rows.meta.workspace_id ?? '',
      counts: {
        blocks: rows.blocks.length,
        assets: rows.assets.length,
        importRuns: rows.importRuns.length,
        origins: rows.origins.length,
        sites: rows.sites.length,
        history: rows.history.length,
      },
      blockFiles,
      historyFiles,
      files,
    };
    await zip.add('manifest.json', json(manifest));
    await zip.finish();
    await handle.sync();
    const { size } = await handle.stat();
    await handle.close();
    closed = true;
    await rename(partial, path);
    return { bytes: size, manifest };
  } catch (error) {
    if (!closed) await handle.close().catch(() => undefined);
    await rm(partial, { force: true });
    throw error;
  }
}

export interface OpenedArchive {
  manifest: ArchiveManifest;
  rows: ArchiveRows;
  /** An asset's bytes, checked against the manifest. */
  readAsset(sha256: string): Promise<Uint8Array>;
}

function parseJson(bytes: Uint8Array, name: string): unknown {
  try {
    return JSON.parse(decoder.decode(bytes));
  } catch {
    throw new ArchiveError('invalid', `${name} in the archive cannot be read.`);
  }
}

function check<T>(schema: z.ZodType<T>, value: unknown, name: string): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ArchiveError('invalid', `${name} in the archive is not valid.`);
  return parsed.data;
}

/**
 * Reads an archive and checks it whole: the manifest, that the files are exactly the ones it
 * lists, the checksum of every row file, and that the rows and asset files agree. Asset bytes
 * are checked again when read.
 */
export async function openArchive(zip: ZipArchive): Promise<OpenedArchive> {
  const manifestEntry = zip.get('manifest.json');
  if (!manifestEntry || manifestEntry.isDirectory) {
    throw new ArchiveError(
      'not-an-archive',
      'The file is not a MyNote archive (it has no manifest.json).',
    );
  }
  if (manifestEntry.size > ARCHIVE_LIMITS.maxSmallFileBytes) {
    throw new ArchiveError('invalid', 'The archive’s manifest is too large.');
  }
  const raw = parseJson(await zip.read(manifestEntry), 'manifest.json') as {
    format?: unknown;
    version?: unknown;
  };
  if (raw?.format !== ARCHIVE_FORMAT) {
    throw new ArchiveError('not-an-archive', 'The file is not a MyNote archive.');
  }
  if (typeof raw.version === 'number' && raw.version > ARCHIVE_VERSION) {
    throw new ArchiveError(
      'newer-version',
      'The archive was made by a newer version of MyNote. Update MyNote to open it.',
    );
  }
  const manifest = check(manifestSchema, raw, 'manifest.json');

  // The archive holds exactly the files the manifest lists, and nothing else.
  const names = zip.entries.filter((e) => !e.isDirectory).map((e) => e.name);
  const listed = new Set(Object.keys(manifest.files));
  for (const name of names) {
    if (name !== 'manifest.json' && !listed.has(name)) {
      throw new ArchiveError(
        'mismatch',
        `The archive holds a file its manifest does not list (${name}).`,
      );
    }
  }
  for (const name of listed) {
    const entry = zip.get(name);
    if (!entry || entry.isDirectory) {
      throw new ArchiveError('mismatch', `A file the manifest lists is missing (${name}).`);
    }
    if (entry.size !== manifest.files[name]!.size) {
      throw new ArchiveError('checksum', `A file in the archive has the wrong size (${name}).`);
    }
  }

  const readVerified = async (name: string): Promise<Uint8Array> => {
    const expected = manifest.files[name];
    const entry = zip.get(name);
    if (!expected || !entry)
      throw new ArchiveError('mismatch', `${name} is missing from the archive.`);
    const bytes = await zip.read(entry);
    if (bytes.length !== expected.size || sha256(bytes) !== expected.sha256) {
      throw new ArchiveError(
        'checksum',
        `A file in the archive does not match its checksum (${name}).`,
      );
    }
    return bytes;
  };
  const readSmall = async (name: string) => {
    if ((manifest.files[name]?.size ?? 0) > ARCHIVE_LIMITS.maxSmallFileBytes) {
      throw new ArchiveError('too-large', `${name} in the archive is too large.`);
    }
    return parseJson(await readVerified(name), name);
  };

  const meta = check(metaSchema, await readSmall('meta.json'), 'meta.json');
  const readChunks = async <T>(names: readonly string[], schema: z.ZodType<T>): Promise<T[]> => {
    const out: T[] = [];
    for (const name of names) {
      const text = decoder.decode(await readVerified(name));
      for (const line of text.split('\n')) {
        if (line === '') continue;
        let value: unknown;
        try {
          value = JSON.parse(line);
        } catch {
          throw new ArchiveError('invalid', `${name} in the archive cannot be read.`);
        }
        out.push(check(schema, value, name));
      }
    }
    return out;
  };
  const blocks = (await readChunks(manifest.blockFiles, blockSchema)) as ArchiveBlock[];
  // The history came with version 3; an older archive has none.
  const hasHistory = manifest.version >= 3;
  if (hasHistory !== (manifest.historyFiles !== undefined)) {
    throw new ArchiveError('invalid', 'manifest.json in the archive is not valid.');
  }
  const historyFiles = manifest.historyFiles ?? [];
  const history = (await readChunks(historyFiles, historySchema)) as ArchiveHistoryRow[];
  const assets = decoder
    .decode(await readVerified('assets.jsonl'))
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new ArchiveError('invalid', 'assets.jsonl in the archive cannot be read.');
      }
      return check(assetSchema, value, 'assets.jsonl') as ArchiveAsset;
    });
  const imports = check(importsSchema, await readSmall('imports.json'), 'imports.json');
  // Saved sites came with version 2; a version 1 archive has none.
  const hasSites = manifest.version >= 2;
  const sites = hasSites ? check(sitesSchema, await readSmall('sites.json'), 'sites.json') : [];

  const counts = {
    blocks: blocks.length,
    assets: assets.length,
    importRuns: imports.importRuns.length,
    origins: imports.origins.length,
    ...(hasSites ? { sites: sites.length } : {}),
    ...(hasHistory ? { history: history.length } : {}),
  };
  if (JSON.stringify(counts) !== JSON.stringify(manifest.counts)) {
    throw new ArchiveError(
      'mismatch',
      'The archive’s rows do not match the counts in its manifest.',
    );
  }
  // Every asset row has its file, and every file under assets/ has its row.
  const assetFiles = new Set(
    [...listed].filter((n) => n.startsWith('assets/')).map((n) => n.slice('assets/'.length)),
  );
  const assetRows = new Set(assets.map((a) => a.sha256));
  for (const asset of assets) {
    const file = manifest.files[`assets/${asset.sha256}`];
    if (!file || file.sha256 !== asset.sha256 || file.size !== asset.size) {
      throw new ArchiveError(
        'mismatch',
        `A stored file is missing from the archive (${asset.sha256}).`,
      );
    }
  }
  for (const name of assetFiles) {
    if (!assetRows.has(name)) {
      throw new ArchiveError('mismatch', `The archive holds a file no asset uses (${name}).`);
    }
  }
  const expectedFiles = new Set([
    'meta.json',
    'assets.jsonl',
    'imports.json',
    ...(hasSites ? ['sites.json'] : []),
    ...manifest.blockFiles,
    ...historyFiles,
    ...[...assetRows].map((s) => `assets/${s}`),
  ]);
  for (const name of listed) {
    if (!expectedFiles.has(name)) {
      throw new ArchiveError(
        'mismatch',
        `The archive holds a file MyNote does not know (${name}).`,
      );
    }
  }

  return {
    manifest,
    rows: {
      meta,
      blocks,
      assets,
      importRuns: imports.importRuns,
      origins: imports.origins,
      sites,
      history,
    },
    readAsset: (hash) => readVerified(`assets/${hash}`),
  };
}
