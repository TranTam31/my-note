// The workspace database schema. Every ordinary table is defined here; drizzle-kit generates the
// SQL migrations in ../migrations from this file (ARCHITECTURE.md §5.2, §6.10). The FTS5 table
// and its triggers are in a hand-written migration (drizzle-kit cannot model virtual tables).
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

/** Every block, page and the workspace root (§6.2). */
export const blocks = sqliteTable(
  'blocks',
  {
    /** Stable row number for the full-text index; explicit so `VACUUM` cannot renumber it. */
    seq: integer('seq').primaryKey({ autoIncrement: true }),
    id: text('id').notNull().unique(),
    type: text('type').notNull(),
    parentId: text('parent_id').references((): AnySQLiteColumn => blocks.id),
    sortKey: text('sort_key').notNull(),
    content: text('content', { mode: 'json' }),
    props: text('props', { mode: 'json' })
      .notNull()
      .default(sql`'{}'`),
    text: text('text').notNull().default(''),
    searchText: text('search_text').notNull().default(''),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
  },
  (t) => [
    index('blocks_children').on(t.parentId, t.sortKey),
    index('blocks_containers')
      .on(t.type)
      .where(sql`type IN ('page', 'database')`),
    index('blocks_deleted')
      .on(t.deletedAt)
      .where(sql`deleted_at IS NOT NULL`),
  ],
);

/** Mention targets per block, rebuilt for one block when its content changes (§6.9). */
export const blockLinks = sqliteTable(
  'block_links',
  {
    sourceId: text('source_id').notNull(),
    targetId: text('target_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sourceId, t.targetId] }),
    index('block_links_target').on(t.targetId),
  ],
);

/** Results of applied change batches, so a resent batch is not applied twice (§6.9). */
export const appliedBatches = sqliteTable(
  'applied_batches',
  {
    batchId: text('batch_id').primaryKey(),
    requestHash: text('request_hash').notNull(),
    result: text('result', { mode: 'json' }).notNull(),
    appliedAt: integer('applied_at').notNull(),
  },
  (t) => [index('applied_batches_time').on(t.appliedAt)],
);

/** Workspace-level facts: workspace ID, root block ID, creation time. */
export const meta = sqliteTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/**
 * Files stored in the workspace folder, one per distinct content (§6.9). `path` is relative to
 * the workspace's `assets` folder; the media type comes from the file's first bytes.
 */
export const assets = sqliteTable('assets', {
  id: text('id').primaryKey(),
  sha256: text('sha256').notNull().unique(),
  path: text('path').notNull(),
  mediaType: text('media_type').notNull(),
  size: integer('size').notNull(),
  /** How it arrived: `paste`, `drop`, `file`, `preview` (§6.9). */
  source: text('source'),
  createdAt: integer('created_at').notNull(),
});

/** One import (§6.9, §11.2): what was imported, from where, and its report. */
export const importRuns = sqliteTable('import_runs', {
  id: text('id').primaryKey(),
  /** The importer: `notion-html`, later `markdown`, `csv`. */
  source: text('source').notNull(),
  /** The file or folder name the user chose. */
  name: text('name').notNull(),
  report: text('report', { mode: 'json' }).notNull(),
  createdAt: integer('created_at').notNull(),
});

/** Where each imported block came from (§6.9). Each import is a new copy; nothing is merged. */
export const importOrigins = sqliteTable(
  'import_origins',
  {
    importRunId: text('import_run_id')
      .notNull()
      .references(() => importRuns.id),
    sourceSystem: text('source_system').notNull(),
    sourceId: text('source_id').notNull(),
    localId: text('local_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.importRunId, t.sourceSystem, t.sourceId] }),
    index('import_origins_local').on(t.localId),
  ],
);

/**
 * Sites saved to the web tabs' start page (PLAN.md P12.3), in their order. Kept in the workspace,
 * so archives and backups carry them; the icon is an asset (a PNG the renderer made).
 */
export const savedSites = sqliteTable(
  'saved_sites',
  {
    id: text('id').primaryKey(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    iconAssetId: text('icon_asset_id').references(() => assets.id),
    sortKey: text('sort_key').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('saved_sites_order').on(t.sortKey)],
);

/**
 * Edit history kept per day (§14.1): at most one row per block per local day, with the block as
 * it was before that day's first change (`before`, empty for a block created that day). `page_id`
 * is the nearest page, database or Journal week, so a deleted block still counts for its page.
 */
export const blockHistory = sqliteTable(
  'block_history',
  {
    blockId: text('block_id').notNull(),
    /** The writing computer's local date, `YYYY-MM-DD`. */
    day: text('day').notNull(),
    pageId: text('page_id').notNull(),
    kind: text('kind', { enum: ['created', 'changed', 'deleted'] }).notNull(),
    before: text('before', { mode: 'json' }),
  },
  (t) => [
    primaryKey({ columns: [t.blockId, t.day] }),
    index('block_history_page').on(t.pageId, t.day),
    index('block_history_day').on(t.day),
  ],
);

/**
 * Which blocks carry which topic (§14.3): derived from each block's `props.topics`, so every topic
 * query reads an index instead of every block's props. Written by triggers on `blocks` in the
 * same statement as the props (migration `0008_block_topics`), so every write path keeps it, and
 * rebuildable from the props (`rebuildBlockTopics`). Only tagged blocks have rows; a deleted
 * block keeps its rows until it is purged. The Journal's own `topics` prop is the tree, not an
 * assignment, and has none.
 */
export const blockTopics = sqliteTable(
  'block_topics',
  {
    blockId: text('block_id').notNull(),
    topicId: text('topic_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.blockId, t.topicId] }),
    index('block_topics_topic').on(t.topicId),
  ],
);

/**
 * The pages and blocks each term was collected from (§14.6): derived from each term's
 * `props.contexts`, so a page's chips are one indexed read. Written by triggers on `blocks` in the
 * same statement as the props (migration `0009_term_sources`), so every write path keeps it, and
 * rebuildable from the props (`rebuildTermSources`). A deleted term keeps its rows until it is
 * purged; readers join the live terms.
 */
export const termSources = sqliteTable(
  'term_sources',
  {
    termId: text('term_id').notNull(),
    pageId: text('page_id').notNull(),
    blockId: text('block_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.termId, t.blockId] }), index('term_sources_page').on(t.pageId)],
);
