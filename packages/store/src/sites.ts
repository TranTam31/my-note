// Sites saved to the web tabs' start page (PLAN.md P12.3): an address, a name and an icon, in the
// order the person arranged them. Each operation is one immediate transaction.
import { randomUUID } from 'node:crypto';
import { isWebTabUrl, keyBetween } from '@mynote/model';
import { asc, eq } from 'drizzle-orm';
import { StoreError } from './errors';
import * as schema from './schema';
import type { WorkspaceDb } from './workspace';

export interface SavedSite {
  id: string;
  url: string;
  title: string;
  iconAssetId: string | null;
}

/** The longest name kept; longer ones are cut. */
export const SITE_TITLE_MAX = 200;

const invalid = (message: string) => new StoreError('invalid-change', message);

/** A site's address: http or https only, as the web tabs accept it. */
function checkedUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed.length > 8_192 || !isWebTabUrl(trimmed)) {
    throw invalid('A saved site needs an http or https address.');
  }
  return trimmed;
}

/** The name shown under the icon: the given one, or the address's host. */
function checkedTitle(title: string, url: string): string {
  const trimmed = title.trim().replace(/\s+/g, ' ').slice(0, SITE_TITLE_MAX);
  if (trimmed) return trimmed;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function checkedIcon(db: WorkspaceDb, iconAssetId: string | null): string | null {
  if (iconAssetId === null) return null;
  const found = db
    .select({ id: schema.assets.id })
    .from(schema.assets)
    .where(eq(schema.assets.id, iconAssetId))
    .get();
  if (!found) throw invalid('The site’s icon is not a stored file.');
  return iconAssetId;
}

type SiteRow = typeof schema.savedSites.$inferSelect;
const toSite = (row: SiteRow): SavedSite => ({
  id: row.id,
  url: row.url,
  title: row.title,
  iconAssetId: row.iconAssetId,
});

function ordered(db: WorkspaceDb): SiteRow[] {
  return db
    .select()
    .from(schema.savedSites)
    .orderBy(asc(schema.savedSites.sortKey), asc(schema.savedSites.id))
    .all();
}

export function listSites(db: WorkspaceDb): SavedSite[] {
  return ordered(db).map(toSite);
}

/** Saves a site after the others. */
export function addSite(
  db: WorkspaceDb,
  input: { url: string; title: string; iconAssetId?: string | null },
  now = Date.now(),
): SavedSite {
  return db.transaction(
    (tx) => {
      const url = checkedUrl(input.url);
      const rows = ordered(tx);
      const row: SiteRow = {
        id: randomUUID(),
        url,
        title: checkedTitle(input.title, url),
        iconAssetId: checkedIcon(tx, input.iconAssetId ?? null),
        sortKey: keyBetween(rows.at(-1)?.sortKey ?? null, null),
        createdAt: now,
        updatedAt: now,
      };
      tx.insert(schema.savedSites).values(row).run();
      return toSite(row);
    },
    { behavior: 'immediate' },
  );
}

function existing(db: WorkspaceDb, id: string): SiteRow {
  const row = db.select().from(schema.savedSites).where(eq(schema.savedSites.id, id)).get();
  if (!row) throw new StoreError('not-found', 'That saved site no longer exists.');
  return row;
}

/** Changes a site's address, name or icon. */
export function updateSite(
  db: WorkspaceDb,
  input: { id: string; url?: string; title?: string; iconAssetId?: string | null },
  now = Date.now(),
): SavedSite {
  return db.transaction(
    (tx) => {
      const row = existing(tx, input.id);
      const url = input.url === undefined ? row.url : checkedUrl(input.url);
      const next: SiteRow = {
        ...row,
        url,
        title: input.title === undefined ? row.title : checkedTitle(input.title, url),
        iconAssetId:
          input.iconAssetId === undefined ? row.iconAssetId : checkedIcon(tx, input.iconAssetId),
        updatedAt: now,
      };
      tx.update(schema.savedSites).set(next).where(eq(schema.savedSites.id, row.id)).run();
      return toSite(next);
    },
    { behavior: 'immediate' },
  );
}

export function removeSite(db: WorkspaceDb, id: string): void {
  db.transaction(
    (tx) => {
      existing(tx, id);
      tx.delete(schema.savedSites).where(eq(schema.savedSites.id, id)).run();
    },
    { behavior: 'immediate' },
  );
}

/** Moves a site to just before `beforeId`, or to the end when it is null. */
export function moveSite(
  db: WorkspaceDb,
  input: { id: string; beforeId: string | null },
  now = Date.now(),
): SavedSite[] {
  return db.transaction(
    (tx) => {
      existing(tx, input.id);
      if (input.beforeId === input.id) return listSites(tx);
      const others = ordered(tx).filter((row) => row.id !== input.id);
      const at =
        input.beforeId === null
          ? others.length
          : others.findIndex((row) => row.id === input.beforeId);
      if (at < 0) throw new StoreError('not-found', 'That saved site no longer exists.');
      const sortKey = keyBetween(others[at - 1]?.sortKey ?? null, others[at]?.sortKey ?? null);
      tx.update(schema.savedSites)
        .set({ sortKey, updatedAt: now })
        .where(eq(schema.savedSites.id, input.id))
        .run();
      return listSites(tx);
    },
    { behavior: 'immediate' },
  );
}
