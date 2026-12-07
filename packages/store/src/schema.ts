// The workspace database schema. Every ordinary table is defined here; drizzle-kit generates the
// SQL migrations in ../migrations from this file (ARCHITECTURE.md §5.2, §6.10).
// P1 has only `meta`; P2 adds `blocks`, `block_links` and `applied_batches`.
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Workspace-level facts: workspace ID, creation time. */
export const meta = sqliteTable('meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
