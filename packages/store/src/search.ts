// Full-text search over page titles and block text (ARCHITECTURE.md §6.9).
//
// Page titles come first. They are few (one row per page), so every live page title is checked
// against the query directly. Block text goes through FTS5 by word prefixes: the index that keeps
// accents when every word was typed with a mark (a partly accented word asked for as its
// Vietnamese spellings, `exactSpellings`) or with Match accents, otherwise the folded one. Matches are read newest first without
// sorting, so a word found in nearly every block costs no more than a rare one. Each candidate is
// then checked against the rules and the options (`matchSearch`: the marks typed must be there;
// case, whole words and every mark with the toggles of PLAN.md P13.5b) and against the trash (the block and every block above it must be live). The first `POOL`
// matching blocks are ranked by their score.
import {
  blockSearchText,
  blockTypes,
  foldForSearch,
  ftsQuery,
  matchSearch,
  parseSearchQuery,
  SEARCH_TEXT_VERSION,
  searchIndexFor,
  searchSnippet,
  type MatchOptions,
  type Range,
  type Registry,
  type SearchWord,
} from '@mynote/model';
import type Database from 'better-sqlite3-multiple-ciphers';
import { eq } from 'drizzle-orm';
import { meta } from './schema';
import { MAX_DEPTH } from './tree';
import type { SqliteConnection, WorkspaceDb } from './workspace';

type Statement<P extends unknown[], R> = Database.Statement<P, R>;

export interface SearchHit {
  /** The matching block (a page for a title match). */
  id: string;
  type: string;
  /** A page title matched, rather than a block's text. */
  isPage: boolean;
  /** The page that opens: the block's page, or the page itself. */
  pageId: string;
  pageTitle: string;
  pageIcon?: string;
  /** Titles above the page, from the top (a record's database included). */
  path: string[];
  /** The text to show, cut around the first match when long. */
  snippet: string;
  /** Matched ranges in `snippet`. */
  ranges: Range[];
}

export interface SearchOptions {
  /** Most results returned (default 50). */
  limit?: number;
  registry?: Registry;
  /** Match case, whole words, every accent (PLAN.md P13.5b). */
  match?: MatchOptions;
}

export const SEARCH_LIMIT = 50;
/** Matching blocks ranked against each other; later matches (older rows) are not read. */
const POOL = 200;
/**
 * FTS rows read at most. Rows are rejected when an accent typed does not match or the block is in
 * the trash; past this many the list ends with what it found.
 */
const MAX_SCANNED = 20_000;

interface Row {
  seq: number;
  id: string;
  type: string;
  text: string;
  /** Read for blocks, not titles. */
  search_text?: string;
}

interface Node {
  id: string;
  type: string;
  parent_id: string | null;
  deleted_at: number | null;
  text: string;
  props: string;
}

interface Crumb {
  id: string;
  title: string;
  icon?: string;
  isPage: boolean;
}

/** What a block's descendants inherit: whether every block so far is live, and the titles above. */
interface Context {
  live: boolean;
  trail: Crumb[];
}

interface Statements {
  node: Statement<[string], Node>;
  titles: Statement<string[], Row>;
  /** By the folded index. */
  blocks: Statement<string[], Row>;
  /** By the index that keeps accents. */
  exactBlocks: Statement<string[], Row>;
}

const cache = new WeakMap<SqliteConnection, Map<string, Statements>>();

function statementsFor(sqlite: SqliteConnection, pageTypes: readonly string[]): Statements {
  let byTypes = cache.get(sqlite);
  if (!byTypes) {
    byTypes = new Map();
    cache.set(sqlite, byTypes);
  }
  const key = pageTypes.join(',');
  let statements = byTypes.get(key);
  if (!statements) {
    const list = pageTypes.map(() => '?').join(', ');
    statements = {
      node: sqlite.prepare(
        'SELECT id, type, parent_id, deleted_at, text, props FROM blocks WHERE id = ?',
      ),
      // The first condition repeats the partial index `blocks_containers` word for word: SQLite
      // uses a partial index only when the query states its condition.
      titles: sqlite.prepare(
        `SELECT seq, id, type, text FROM blocks
         WHERE type IN ('page', 'database') AND type IN (${list})
           AND deleted_at IS NULL AND text <> ''`,
      ),
      blocks: blockStatement(sqlite, 'blocks_fts', list),
      exactBlocks: blockStatement(sqlite, 'blocks_fts_exact', list),
    };
    byTypes.set(key, statements);
  }
  return statements;
}

/** Newest first in the index's own order: no sort, so reading stops when the pool is full. */
function blockStatement(
  sqlite: SqliteConnection,
  table: 'blocks_fts' | 'blocks_fts_exact',
  pageTypes: string,
): Statement<string[], Row> {
  return sqlite.prepare(`
    SELECT b.seq, b.id, b.type, b.text, b.search_text
    FROM ${table} f JOIN blocks b ON b.seq = f.rowid
    WHERE ${table} MATCH ? AND b.deleted_at IS NULL AND b.type NOT IN (${pageTypes})
    ORDER BY f.rowid DESC`);
}

function iconOf(props: string): string | undefined {
  try {
    const icon = (JSON.parse(props) as { icon?: unknown }).icon;
    return typeof icon === 'string' && icon ? icon : undefined;
  } catch {
    return undefined;
  }
}

interface Scored {
  row: Row;
  score: number;
}

/** Best first; among equals, the newer row. */
const byScore = (a: Scored, b: Scored) => b.score - a.score || b.row.seq - a.row.seq;

/** The folded words of a text, joined: equal for a title that is exactly the query. */
const foldedWords = (text: string) =>
  parseSearchQuery(text)
    .map((w) => w.folded)
    .join(' ');

/** Page titles and block text matching a query, page titles first, at most `limit`. */
export function searchBlocks(
  sqlite: SqliteConnection,
  query: string,
  options: SearchOptions = {},
): SearchHit[] {
  const words = parseSearchQuery(query);
  if (words.length === 0) return [];
  const registry = options.registry ?? blockTypes;
  const limit = options.limit ?? SEARCH_LIMIT;
  const match = options.match ?? {};
  const pageTypes = registry.definitions.filter((d) => d.isPage).map((d) => d.type);
  const statements = statementsFor(sqlite, pageTypes);
  const contextOf = contextReader(statements.node, registry);
  const hits: SearchHit[] = [];

  const take = (candidates: Scored[], isPage: boolean) => {
    candidates.sort(byScore);
    for (const { row } of candidates) {
      if (hits.length >= limit) return;
      const hit = toHit(row, isPage, words, match, contextOf(row.id));
      if (hit) hits.push(hit);
    }
  };

  // 1. Page titles. A title that is exactly the query goes to the top.
  const titles: Scored[] = [];
  const whole = words.map((w) => w.folded).join(' ');
  for (const row of statements.titles.iterate(...pageTypes)) {
    const found = matchSearch(row.text.normalize('NFC'), words, match);
    if (!found) continue;
    titles.push({ row, score: found.score + (foldedWords(row.text) === whole ? 1000 : 0) });
  }
  take(titles, true);
  if (hits.length >= limit) return hits;

  // 2. Block text, newest first, until the pool is full.
  const exact = searchIndexFor(words, match) === 'exact';
  const statement = exact ? statements.exactBlocks : statements.blocks;
  const pool: Scored[] = [];
  let scanned = 0;
  for (const row of statement.iterate(ftsQuery(words, exact, match), ...pageTypes)) {
    scanned += 1;
    if (scanned > MAX_SCANNED) break;
    const found = matchSearch(withHiddenTerms(row), words, match);
    if (!found || !contextOf(row.id).live) continue;
    pool.push({ row, score: found.score });
    if (pool.length >= POOL) break; // leaving the loop ends the statement
  }
  take(pool, false);
  return hits;
}

/**
 * A block's text and, after it, the hidden terms its `search_text` keeps (web mentions'
 * addresses), so pasting a mention's address finds it. Snippets are cut from the text alone.
 */
function withHiddenTerms(row: Row): string {
  const text = row.text.normalize('NFC');
  const shown = foldForSearch(row.text);
  const stored = row.search_text ?? '';
  return stored.length > shown.length && stored.startsWith(shown)
    ? text + stored.slice(shown.length)
    : text;
}

function toHit(
  row: Row,
  isPage: boolean,
  words: readonly SearchWord[],
  match: MatchOptions,
  context: Context,
): SearchHit | null {
  if (!context.live) return null;
  let pageIndex = -1;
  for (let i = context.trail.length - 1; i >= 0; i -= 1) {
    if (context.trail[i]!.isPage) {
      pageIndex = i;
      break;
    }
  }
  if (pageIndex < 0) return null; // not inside a page
  const page = context.trail[pageIndex]!;
  const snippet = searchSnippet(row.text, words, undefined, match);
  return {
    id: row.id,
    type: row.type,
    isPage,
    pageId: page.id,
    pageTitle: page.title,
    ...(page.icon ? { pageIcon: page.icon } : {}),
    path: context.trail.slice(0, pageIndex).map((crumb) => crumb.title),
    snippet: snippet.text,
    ranges: snippet.ranges,
  };
}

/**
 * Contexts of blocks, memoized for one query: a block is live when it and every block above it
 * are; its trail lists the pages and databases above it, and itself.
 */
function contextReader(
  node: Statement<[string], Node>,
  registry: Registry,
): (id: string) => Context {
  const contexts = new Map<string, Context>();
  return (id) => {
    const known = contexts.get(id);
    if (known) return known;
    // Walk up to a block already known (or the root), then fill in contexts on the way down.
    const chain: Node[] = [];
    let context: Context = { live: false, trail: [] };
    for (let next: string | null = id; next !== null;) {
      const cached = contexts.get(next);
      if (cached) {
        context = cached;
        break;
      }
      const row = node.get(next);
      if (!row || chain.length > MAX_DEPTH) {
        context = { live: false, trail: [] }; // a broken chain: never shown
        break;
      }
      chain.push(row);
      if (row.parent_id === null) {
        context = { live: true, trail: [] }; // above the workspace root
        break;
      }
      next = row.parent_id;
    }
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const row = chain[i]!;
      const isPage = registry.get(row.type)?.isPage === true;
      const icon = isPage ? iconOf(row.props) : undefined;
      const crumb: Crumb | null =
        row.parent_id !== null && (isPage || row.type === 'database')
          ? { id: row.id, title: row.text, isPage, ...(icon ? { icon } : {}) }
          : null;
      context = {
        live: context.live && row.deleted_at === null,
        trail: crumb ? [...context.trail, crumb] : context.trail,
      };
      contexts.set(row.id, context);
    }
    return context;
  };
}

const SEARCH_VERSION_KEY = 'search_text_version';

function parseContent(content: string | null): unknown {
  if (content === null) return null;
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return null;
  }
}

/**
 * Rewrites `search_text` written under an older `blockSearchText` (§6.2), once per workspace. The
 * FTS triggers update the index with each row. Returns how many rows changed.
 */
export function refreshSearchText(
  db: WorkspaceDb,
  sqlite: SqliteConnection,
  registry: Registry = blockTypes,
): number {
  const stored = db.select().from(meta).where(eq(meta.key, SEARCH_VERSION_KEY)).get();
  if (stored && Number(stored.value) >= SEARCH_TEXT_VERSION) return 0;
  let changed = 0;
  sqlite.transaction(() => {
    const update = sqlite.prepare('UPDATE blocks SET search_text = ? WHERE seq = ?');
    const rows = sqlite
      .prepare<
        [],
        {
          seq: number;
          type: string;
          text: string;
          content: string | null;
          props: string;
          search_text: string;
        }
      >('SELECT seq, type, text, content, props, search_text FROM blocks')
      .all();
    for (const row of rows) {
      const content = parseContent(row.content);
      const definition = registry.get(row.type);
      let extra: string[] = [];
      try {
        extra = definition?.searchTerms?.({ props: parseContent(row.props), content }) ?? [];
      } catch {
        // Props this version cannot read: the workspace check reports them.
      }
      const folded = blockSearchText(row.text, content, extra);
      if (folded === row.search_text) continue;
      update.run(folded, row.seq);
      changed += 1;
    }
    sqlite
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(SEARCH_VERSION_KEY, String(SEARCH_TEXT_VERSION));
  })();
  return changed;
}
