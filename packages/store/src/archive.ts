// The store's half of the native archive (ARCHITECTURE.md §11.3): every row of a workspace as one
// consistent snapshot, and a new workspace built from such rows. The ZIP, the manifest and the
// checksums are `@mynote/import/files`; this side never trusts the rows either: each block is
// checked against the registry, links and search text are derived again, and the finished
// workspace must pass the workspace check, or nothing is left in the folder.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { blockTypes, keyBetween, type Registry } from '@mynote/model';
import Database from 'better-sqlite3-multiple-ciphers';
import { asc } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { writeAssetFile } from './assets';
import { derivedText } from './blocks';
import { checkWorkspace } from './check';
import { StoreError } from './errors';
import { acquireWriterLock } from './lock';
import * as schema from './schema';
import { refreshSearchText } from './search';
import { writeLinks } from './tree';
import { DATABASE_FILE, type WorkspaceDb } from './workspace';

export interface WorkspaceBlockRow {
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

export interface WorkspaceAssetRow {
  id: string;
  sha256: string;
  mediaType: string;
  size: number;
  source: string | null;
  createdAt: number;
}

/** Every row that makes a workspace, as an archive carries them (links and search text are derived). */
export interface WorkspaceRows {
  meta: Record<string, string>;
  blocks: WorkspaceBlockRow[];
  assets: WorkspaceAssetRow[];
  importRuns: { id: string; source: string; name: string; report: unknown; createdAt: number }[];
  origins: { importRunId: string; sourceSystem: string; sourceId: string; localId: string }[];
  /** Saved sites of the start page (PLAN.md P12.3); none in archives written before them. */
  sites: WorkspaceSiteRow[];
  /** Edit history by day (§14.1); none in archives written before it. */
  history: WorkspaceHistoryRow[];
}

export interface WorkspaceHistoryRow {
  blockId: string;
  day: string;
  pageId: string;
  kind: 'created' | 'changed' | 'deleted';
  before: unknown;
}

export interface WorkspaceSiteRow {
  id: string;
  url: string;
  title: string;
  iconAssetId: string | null;
  sortKey: string;
  createdAt: number;
  updatedAt: number;
}

/** Every row, trash included, read in one transaction so they agree with each other. */
export function collectWorkspaceRows(db: WorkspaceDb): WorkspaceRows {
  return db.transaction((tx) => {
    const meta: Record<string, string> = {};
    for (const row of tx.select().from(schema.meta).all()) meta[row.key] = row.value;
    const blocks = tx
      .select({
        seq: schema.blocks.seq,
        id: schema.blocks.id,
        type: schema.blocks.type,
        parentId: schema.blocks.parentId,
        sortKey: schema.blocks.sortKey,
        content: schema.blocks.content,
        props: schema.blocks.props,
        createdAt: schema.blocks.createdAt,
        updatedAt: schema.blocks.updatedAt,
        deletedAt: schema.blocks.deletedAt,
      })
      .from(schema.blocks)
      .orderBy(asc(schema.blocks.seq))
      .all();
    const assets = tx
      .select({
        id: schema.assets.id,
        sha256: schema.assets.sha256,
        mediaType: schema.assets.mediaType,
        size: schema.assets.size,
        source: schema.assets.source,
        createdAt: schema.assets.createdAt,
      })
      .from(schema.assets)
      .orderBy(asc(schema.assets.createdAt), asc(schema.assets.id))
      .all();
    const importRuns = tx.select().from(schema.importRuns).all();
    const origins = tx.select().from(schema.importOrigins).all();
    const sites = tx
      .select()
      .from(schema.savedSites)
      .orderBy(asc(schema.savedSites.sortKey), asc(schema.savedSites.id))
      .all();
    const history = tx
      .select()
      .from(schema.blockHistory)
      .orderBy(asc(schema.blockHistory.day), asc(schema.blockHistory.blockId))
      .all();
    return { meta, blocks, assets, importRuns, origins, sites, history };
  });
}

/** True when `dir` does not exist or holds nothing. */
export function isEmptyFolder(dir: string): boolean {
  if (!existsSync(dir)) return true;
  try {
    return readdirSync(dir).length === 0;
  } catch {
    return false;
  }
}

export interface RestoreInput {
  /** The new workspace's folder: missing or empty. */
  dir: string;
  migrationsFolder: string;
  rows: WorkspaceRows;
  /** An asset's bytes by its hash (already checked by the archive reader; checked again here). */
  readAsset(sha256: string): Promise<Uint8Array>;
  registry?: Registry;
  /**
   * A new workspace ID for the copy, when the archive's own is already known on this device
   * (another copy of the same workspace would share its tabs and links).
   */
  newWorkspaceId?: string;
}

export interface RestoreResult {
  workspaceId: string;
  rootId: string;
  blocks: number;
  assets: number;
}

const restoreError = (message: string) => new StoreError('invalid-change', message);

/** Undoes a failed restore: the folder is removed if the restore made it, emptied otherwise. */
export function leaveFolderAsFound(dir: string, created: boolean): void {
  const remove = (path: string) =>
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  if (created) remove(dir);
  else for (const name of readdirSync(dir)) remove(join(dir, name));
}

/**
 * Builds a new workspace in `dir` from archive rows, keeping every ID and timestamp. On any
 * failure the folder is left as it was found (removed when this created it).
 */
export async function restoreWorkspace(input: RestoreInput): Promise<RestoreResult> {
  const { dir, rows } = input;
  const registry = input.registry ?? blockTypes;
  if (!isEmptyFolder(dir)) {
    throw new StoreError('invalid-change', 'Choose an empty folder for the new workspace.');
  }
  const created = !existsSync(dir);
  mkdirSync(dir, { recursive: true });
  const lock = acquireWriterLock(dir);
  let sqlite: Database.Database | null = null;
  try {
    validateRows(rows, registry);
    for (const asset of rows.assets) {
      writeAssetFile(dir, await input.readAsset(asset.sha256), asset.sha256, asset.size);
    }
    sqlite = new Database(join(dir, DATABASE_FILE));
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('synchronous = FULL');
    sqlite.pragma('foreign_keys = ON');
    const db = drizzle({ client: sqlite, schema });
    migrate(db, { migrationsFolder: input.migrationsFolder });
    const connection = sqlite;
    connection.transaction(() => {
      // Rows arrive in their original order, not parents first: foreign keys are checked at commit.
      connection.pragma('defer_foreign_keys = ON');
      const meta = { ...rows.meta };
      if (input.newWorkspaceId) meta.workspace_id = input.newWorkspaceId;
      for (const [key, value] of Object.entries(meta))
        db.insert(schema.meta).values({ key, value }).run();
      for (const block of rows.blocks) {
        const definition = registry.get(block.type)!;
        db.insert(schema.blocks)
          .values({
            seq: block.seq,
            id: block.id,
            type: block.type,
            parentId: block.parentId,
            sortKey: block.sortKey,
            content: block.content ?? null,
            props: block.props as Record<string, unknown>,
            ...derivedText(definition, block.props, block.content ?? null),
            createdAt: block.createdAt,
            updatedAt: block.updatedAt,
            deletedAt: block.deletedAt,
          })
          .run();
        writeLinks(db, block.id, definition, block.props, block.content ?? null);
      }
      for (const asset of rows.assets) {
        db.insert(schema.assets)
          .values({ ...asset, path: `${asset.sha256.slice(0, 2)}/${asset.sha256}` })
          .run();
      }
      for (const run of rows.importRuns) db.insert(schema.importRuns).values(run).run();
      for (const origin of rows.origins) db.insert(schema.importOrigins).values(origin).run();
      for (const site of rows.sites) db.insert(schema.savedSites).values(site).run();
      for (const entry of rows.history) {
        db.insert(schema.blockHistory)
          .values({ ...entry, before: entry.before ?? null })
          .run();
      }
    })();
    refreshSearchText(db, sqlite);
    const problems = checkWorkspace(db, sqlite, registry);
    if (problems.length > 0) {
      throw restoreError(`The archive does not make a valid workspace: ${problems[0]!.message}`);
    }
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
    sqlite.close();
    sqlite = null;
    lock.release();
    return {
      workspaceId: input.newWorkspaceId ?? rows.meta.workspace_id!,
      rootId: rows.meta.root_block_id!,
      blocks: rows.blocks.length,
      assets: rows.assets.length,
    };
  } catch (error) {
    sqlite?.close();
    lock.release();
    leaveFolderAsFound(dir, created);
    // SQLite refusing a row (a foreign key, a duplicate) means the rows are not a workspace;
    // anything else (an asset that fails its checksum as it is read) is passed on as it is.
    if (error instanceof Database.SqliteError) {
      throw restoreError(`The archive does not make a valid workspace: ${error.message}`);
    }
    throw error;
  }
}

/** What can be checked before anything is written. The workspace check does the rest. */
function validateRows(rows: WorkspaceRows, registry: Registry): void {
  const workspaceId = rows.meta.workspace_id;
  const rootId = rows.meta.root_block_id;
  if (!workspaceId || !rootId) throw restoreError('The archive has no workspace ID or root.');
  const ids = new Set<string>();
  const seqs = new Set<number>();
  for (const block of rows.blocks) {
    if (!registry.get(block.type)) {
      throw restoreError(
        `The archive holds a ${block.type} block, which this version of MyNote does not know.`,
      );
    }
    const definition = registry.get(block.type)!;
    if (!definition.props.safeParse(block.props).success) {
      throw restoreError(`A ${block.type} block in the archive has invalid settings.`);
    }
    const content = block.content ?? null;
    if (definition.content ? !definition.content.safeParse(content).success : content !== null) {
      throw restoreError(`A ${block.type} block in the archive has invalid content.`);
    }
    if (ids.has(block.id) || seqs.has(block.seq)) throw restoreError('A block appears twice.');
    ids.add(block.id);
    seqs.add(block.seq);
    try {
      keyBetween(block.sortKey, null);
    } catch {
      throw restoreError('A block has an invalid position.');
    }
  }
  const root = rows.blocks.find((b) => b.id === rootId);
  if (!root || root.type !== 'workspace' || root.parentId !== null) {
    throw restoreError('The archive’s workspace root is missing.');
  }
  const hashes = new Set<string>();
  for (const asset of rows.assets) {
    if (hashes.has(asset.sha256)) throw restoreError('A stored file appears twice.');
    hashes.add(asset.sha256);
  }
}
