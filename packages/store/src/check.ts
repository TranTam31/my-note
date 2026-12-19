// Workspace check: verifies the invariants of ARCHITECTURE.md §6.11 and reports every problem.
import {
  allowsChild,
  blockTypes,
  inWeek,
  isIsoDate,
  JOURNAL_REFUSED_TYPES,
  TERM_REFUSED_TYPES,
  isWebTabUrl,
  keyBetween,
  referencedAssets,
  type Registry,
} from '@mynote/model';
import { sql } from 'drizzle-orm';
import { canonicalJson, derivedText } from './blocks';
import { expectedTermSources } from './study';
import { expectedBlockTopics } from './topics';
import type { SqliteConnection, WorkspaceDb } from './workspace';

export interface WorkspaceProblem {
  /** Stable kind, for tests and for a future repair command. */
  kind:
    | 'root'
    | 'missing-parent'
    | 'cycle'
    | 'containment'
    | 'unknown-type'
    | 'invalid-props'
    | 'invalid-content'
    | 'derived-text'
    | 'links'
    | 'search-index'
    | 'missing-asset'
    | 'saved-site'
    | 'journal'
    | 'history'
    | 'topics'
    | 'study'
    | 'term-sources';
  blockId?: string;
  message: string;
}

interface Row {
  id: string;
  type: string;
  parent_id: string | null;
  content: string | null;
  props: string;
  text: string;
  search_text: string;
  deleted_at: number | null;
}

/** Checks every block, live or deleted. Returns an empty list for a healthy workspace. */
export function checkWorkspace(
  db: WorkspaceDb,
  sqlite: SqliteConnection,
  registry: Registry = blockTypes,
): WorkspaceProblem[] {
  const problems: WorkspaceProblem[] = [];
  const rows = db.all<Row>(
    sql`SELECT id, type, parent_id, content, props, text, search_text, deleted_at FROM blocks`,
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const assetIds = new Set(db.all<{ id: string }>(sql`SELECT id FROM assets`).map((a) => a.id));

  // 1. Exactly one workspace root; every other block's parent exists.
  const roots = rows.filter((row) => row.parent_id === null);
  if (roots.length !== 1 || roots[0]!.type !== 'workspace') {
    problems.push({ kind: 'root', message: `Expected one workspace root, found ${roots.length}.` });
  }
  for (const row of rows) {
    if (row.type === 'workspace' && row.parent_id !== null) {
      problems.push({ kind: 'root', blockId: row.id, message: 'A workspace block has a parent.' });
    }
    if (row.parent_id !== null && !byId.has(row.parent_id)) {
      problems.push({
        kind: 'missing-parent',
        blockId: row.id,
        message: 'The parent does not exist.',
      });
    }
  }

  // 2. No cycles: every block reaches a root.
  const reaches = new Map<string, boolean>();
  for (const row of rows) {
    const path: string[] = [];
    const onPath = new Set<string>();
    let current: Row | undefined = row;
    let result = true;
    while (current && current.parent_id !== null) {
      const known = reaches.get(current.id);
      if (known !== undefined) {
        result = known;
        break;
      }
      if (onPath.has(current.id)) {
        result = false;
        break;
      }
      onPath.add(current.id);
      path.push(current.id);
      current = byId.get(current.parent_id);
    }
    for (const id of path) reaches.set(id, result);
    if (!result && row.parent_id !== null && byId.has(row.parent_id)) {
      problems.push({
        kind: 'cycle',
        blockId: row.id,
        message: 'The block is part of a parent cycle.',
      });
    }
  }

  // 3–5. Types, containment, schemas, derived text and links.
  const links = new Map<string, Set<string>>();
  for (const link of db.all<{ source_id: string; target_id: string }>(
    sql`SELECT source_id, target_id FROM block_links`,
  )) {
    const set = links.get(link.source_id) ?? new Set<string>();
    set.add(link.target_id);
    links.set(link.source_id, set);
  }
  for (const row of rows) {
    const definition = registry.get(row.type);
    if (!definition) {
      problems.push({
        kind: 'unknown-type',
        blockId: row.id,
        message: `Unknown type ${row.type}.`,
      });
      continue;
    }
    const parent = row.parent_id === null ? undefined : byId.get(row.parent_id);
    const parentDefinition = parent && registry.get(parent.type);
    if (parentDefinition && !allowsChild(parentDefinition, definition)) {
      problems.push({
        kind: 'containment',
        blockId: row.id,
        message: `A ${parent.type} block holds a ${row.type} block.`,
      });
    }
    const props = JSON.parse(row.props) as unknown;
    const content = row.content === null ? null : (JSON.parse(row.content) as unknown);
    if (!definition.props.safeParse(props).success) {
      problems.push({ kind: 'invalid-props', blockId: row.id, message: 'Props fail the schema.' });
      continue;
    }
    const contentOk = definition.content
      ? definition.content.safeParse(content).success
      : content === null;
    if (!contentOk) {
      problems.push({
        kind: 'invalid-content',
        blockId: row.id,
        message: 'Content fails the schema.',
      });
      continue;
    }
    const expected = derivedText(definition, props, content);
    if (expected.text !== row.text || expected.searchText !== row.search_text) {
      problems.push({
        kind: 'derived-text',
        blockId: row.id,
        message: 'Stored text is out of date.',
      });
    }
    const expectedLinks = canonicalJson([...new Set(definition.links({ props, content }))].sort());
    const storedLinks = canonicalJson([...(links.get(row.id) ?? [])].sort());
    if (expectedLinks !== storedLinks) {
      problems.push({ kind: 'links', blockId: row.id, message: 'Stored links are out of date.' });
    }
    links.delete(row.id);
    // 6. Every asset a block refers to exists (its file is checked at open, §6.9).
    for (const assetId of referencedAssets(props, content)) {
      if (!assetIds.has(assetId)) {
        problems.push({
          kind: 'missing-asset',
          blockId: row.id,
          message: `Asset ${assetId} does not exist.`,
        });
      }
    }
  }
  for (const sourceId of links.keys()) {
    problems.push({
      kind: 'links',
      blockId: sourceId,
      message: 'Links from a block that does not exist.',
    });
  }

  problems.push(...checkJournal(rows, byId));
  problems.push(...checkHistory(db, byId));
  problems.push(...checkTopics(db, registry));
  problems.push(...checkStudy(rows, byId));
  problems.push(...checkTermSources(db));

  // 7. Saved sites (PLAN.md P12.3): a web address, a valid position, an icon that exists.
  const sites = db.all<{ id: string; url: string; sort_key: string; icon_asset_id: string | null }>(
    sql`SELECT id, url, sort_key, icon_asset_id FROM saved_sites`,
  );
  for (const site of sites) {
    let validKey = true;
    try {
      keyBetween(site.sort_key, null);
    } catch {
      validKey = false;
    }
    if (!isWebTabUrl(site.url) || !validKey) {
      problems.push({ kind: 'saved-site', message: `Saved site ${site.id} is invalid.` });
    }
    if (site.icon_asset_id !== null && !assetIds.has(site.icon_asset_id)) {
      problems.push({
        kind: 'missing-asset',
        message: `Asset ${site.icon_asset_id} of saved site ${site.id} does not exist.`,
      });
    }
  }

  // 5. Both full-text indexes match their content table.
  for (const table of ['blocks_fts', 'blocks_fts_exact']) {
    try {
      sqlite.prepare(`INSERT INTO ${table}(${table}, rank) VALUES ('integrity-check', 1)`).run();
    } catch (error) {
      problems.push({
        kind: 'search-index',
        message: `Search index ${table} check failed: ${String(error)}`,
      });
    }
  }
  return problems;
}

/**
 * 9. The edit history (§14.1): a known kind and a real date; the block and its page exist (purging
 * deletes both their rows); `before` is empty for a block created that day and a block row
 * otherwise. `before` is not checked against the registry: it may predate a format change.
 */
function checkHistory(db: WorkspaceDb, byId: ReadonlyMap<string, Row>): WorkspaceProblem[] {
  const problems: WorkspaceProblem[] = [];
  const entries = db.all<{
    block_id: string;
    day: string;
    page_id: string;
    kind: string;
    before: string | null;
  }>(sql`SELECT block_id, day, page_id, kind, before FROM block_history`);
  for (const entry of entries) {
    const problem = (message: string) =>
      problems.push({ kind: 'history', blockId: entry.block_id, message });
    if (!['created', 'changed', 'deleted'].includes(entry.kind) || !isIsoDate(entry.day)) {
      problem(`A history row has an invalid kind or day (${entry.kind}, ${entry.day}).`);
      continue;
    }
    if (!byId.has(entry.block_id)) problem('History of a block that does not exist.');
    if (!byId.has(entry.page_id)) problem('History counted under a page that does not exist.');
    const before = entry.before === null ? null : (JSON.parse(entry.before) as unknown);
    if (entry.kind === 'created' ? before !== null : !isBlockState(before)) {
      problem(`The ${entry.kind} history row of ${entry.day} has an invalid earlier state.`);
    }
  }
  return problems;
}

function isBlockState(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.type === 'string' &&
    (v.parentId === null || typeof v.parentId === 'string') &&
    typeof v.sortKey === 'string' &&
    typeof v.props === 'object' &&
    v.props !== null &&
    'content' in v
  );
}

/**
 * 8. The Journal (§14.3), over live blocks: at most one Journal; no page or database anywhere
 * under it; one week per Monday; each day inside its week's dates, once.
 */
function checkJournal(rows: readonly Row[], byId: ReadonlyMap<string, Row>): WorkspaceProblem[] {
  const problems: WorkspaceProblem[] = [];
  const live = rows.filter((row) => row.deleted_at === null);
  const journals = live.filter((row) => row.type === 'journal');
  if (journals.length > 1) {
    problems.push({ kind: 'journal', message: `Expected one Journal, found ${journals.length}.` });
  }
  const weeks = new Map<string, string>();
  const days = new Map<string, Set<string>>();
  for (const row of live) {
    const props = JSON.parse(row.props) as { weekStart?: string; date?: string };
    if (row.type === 'journalWeek' && props.weekStart) {
      if (weeks.has(props.weekStart)) {
        problems.push({
          kind: 'journal',
          blockId: row.id,
          message: `Two weeks start on ${props.weekStart}.`,
        });
      }
      weeks.set(props.weekStart, row.id);
    }
    if (row.type === 'journalDay' && props.date && row.parent_id) {
      const week = byId.get(row.parent_id);
      const weekStart = week && (JSON.parse(week.props) as { weekStart?: string }).weekStart;
      if (!weekStart || !inWeek(weekStart, props.date)) {
        problems.push({
          kind: 'journal',
          blockId: row.id,
          message: `The day ${props.date} is not in its week.`,
        });
      }
      const seen = days.get(row.parent_id) ?? new Set<string>();
      if (seen.has(props.date)) {
        problems.push({
          kind: 'journal',
          blockId: row.id,
          message: `The day ${props.date} appears twice in its week.`,
        });
      }
      seen.add(props.date);
      days.set(row.parent_id, seen);
    }
    if (JOURNAL_REFUSED_TYPES.includes(row.type)) {
      let current = row.parent_id === null ? undefined : byId.get(row.parent_id);
      for (let depth = 0; current && depth < 10_000; depth += 1) {
        if (current.deleted_at !== null) break;
        if (current.type === 'journal') {
          problems.push({
            kind: 'journal',
            blockId: row.id,
            message: `A ${row.type} sits in the Journal.`,
          });
          break;
        }
        current = current.parent_id === null ? undefined : byId.get(current.parent_id);
      }
    }
  }
  return problems;
}

/** `block_topics` holds exactly the topics the props assign (§14.3): it is derived, never edited. */
function checkTopics(db: WorkspaceDb, registry: Registry): WorkspaceProblem[] {
  const problems: WorkspaceProblem[] = [];
  const key = (row: { blockId: string; topicId: string }) => `${row.blockId} ${row.topicId}`;
  const expected = new Set(expectedBlockTopics(db, registry).map(key));
  const stored = db
    .all<{ block_id: string; topic_id: string }>(sql`SELECT block_id, topic_id FROM block_topics`)
    .map((row) => ({ blockId: row.block_id, topicId: row.topic_id }));
  for (const row of stored) {
    if (expected.delete(key(row))) continue;
    problems.push({
      kind: 'topics',
      blockId: row.blockId,
      message: `block_topics lists topic ${row.topicId}, which the block does not carry.`,
    });
  }
  for (const missing of expected) {
    const [blockId, topicId] = missing.split(' ');
    problems.push({
      kind: 'topics',
      blockId: blockId!,
      message: `block_topics misses topic ${topicId!}.`,
    });
  }
  return problems;
}

/**
 * 10. English study (§14.6), over live blocks: at most one study, with exactly one vocabulary;
 * terms' keys unique; no page or database anywhere under a term.
 */
function checkStudy(rows: readonly Row[], byId: ReadonlyMap<string, Row>): WorkspaceProblem[] {
  const problems: WorkspaceProblem[] = [];
  const live = rows.filter((row) => row.deleted_at === null);
  const studies = live.filter((row) => row.type === 'study');
  if (studies.length > 1) {
    problems.push({ kind: 'study', message: `Expected one study, found ${studies.length}.` });
  }
  for (const study of studies) {
    const vocabularies = live.filter((r) => r.type === 'vocabulary' && r.parent_id === study.id);
    if (vocabularies.length !== 1) {
      problems.push({
        kind: 'study',
        blockId: study.id,
        message: `Expected one vocabulary in the study, found ${vocabularies.length}.`,
      });
    }
  }
  const keys = new Map<string, string>();
  for (const row of live) {
    if (row.type === 'term') {
      const { key } = JSON.parse(row.props) as { key?: string };
      if (typeof key === 'string') {
        if (keys.has(key)) {
          problems.push({
            kind: 'study',
            blockId: row.id,
            message: `Two terms have the key "${key}".`,
          });
        }
        keys.set(key, row.id);
      }
    }
    if (TERM_REFUSED_TYPES.includes(row.type)) {
      let current = row.parent_id === null ? undefined : byId.get(row.parent_id);
      for (let depth = 0; current && depth < 10_000; depth += 1) {
        if (current.deleted_at !== null) break;
        if (current.type === 'term') {
          problems.push({
            kind: 'study',
            blockId: row.id,
            message: `A ${row.type} sits in a term.`,
          });
          break;
        }
        current = current.parent_id === null ? undefined : byId.get(current.parent_id);
      }
    }
  }
  return problems;
}

/** `term_sources` holds exactly the places the terms' contexts name: derived, never edited. */
function checkTermSources(db: WorkspaceDb): WorkspaceProblem[] {
  const problems: WorkspaceProblem[] = [];
  const key = (row: { termId: string; pageId: string; blockId: string }) =>
    `${row.termId} ${row.pageId} ${row.blockId}`;
  const expected = new Set(expectedTermSources(db).map(key));
  const stored = db
    .all<{ term_id: string; page_id: string; block_id: string }>(
      sql`SELECT term_id, page_id, block_id FROM term_sources`,
    )
    .map((row) => ({ termId: row.term_id, pageId: row.page_id, blockId: row.block_id }));
  for (const row of stored) {
    if (expected.delete(key(row))) continue;
    problems.push({
      kind: 'term-sources',
      blockId: row.termId,
      message: `term_sources lists block ${row.blockId}, which the term's contexts do not name.`,
    });
  }
  for (const missing of expected) {
    const [termId, , blockId] = missing.split(' ');
    problems.push({
      kind: 'term-sources',
      blockId: termId!,
      message: `term_sources misses block ${blockId!}.`,
    });
  }
  return problems;
}
