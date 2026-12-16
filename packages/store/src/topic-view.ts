// The topic view (PLAN.md P14.7, ARCHITECTURE.md §14.3), built in five steps: the topic and its
// sub-topics from the tree; the blocks and pages carrying them, from `block_topics`; each tagged
// block dated by its ancestors (a Journal day, a Journal week, or the day it was created in a
// page); each tagged page and its sub-pages shown through their edit activity; and, optionally,
// untagged blocks that mention one of those pages. Everything is dated, filtered by its own date
// and grouped by week (by the week's Monday), newest first, and read a few weeks at a time.
import {
  blockTypes,
  daysBetween,
  isIsoDate,
  localDate,
  topicWithDescendants,
  weekStartOf,
  type BlockRow,
  type IsoDate,
  type JournalDayProps,
  type JournalWeekProps,
  type Registry,
  type Topic,
  type TopicSource,
  TOPIC_VIEW_MAX_WEEKS,
} from '@mynote/model';
import { sql } from 'drizzle-orm';
import { loadTree } from './blocks';
import { StoreError } from './errors';
import { findJournal } from './journal';
import { topicTree } from './topics';
import { CHUNK, liveChildren, MAX_DEPTH } from './tree';
import type { WorkspaceDb } from './workspace';

/** Weeks returned at once unless asked otherwise. */
export const TOPIC_VIEW_WEEKS = 6;

export interface TopicViewInput {
  topicId: string;
  /** Sub-topics included (the default) or this level only. */
  subTopics: boolean;
  /** Only items dated on or after / on or before these days. */
  from?: IsoDate | undefined;
  to?: IsoDate | undefined;
  /** Sources shown; counts cover every source. */
  sources: readonly TopicSource[];
  /** Read the weeks before this Monday (the next part of the list). */
  before?: IsoDate | undefined;
  weeks?: number | undefined;
}

export interface TopicPageRef {
  id: string;
  title: string;
  icon?: string;
  /** Titles of the pages and databases above it, outermost first. */
  path: string[];
}

export type TopicItem =
  | {
      kind: 'block';
      source: 'journal' | 'blocks' | 'mentions';
      /** The block shown; `rows` holds it first, then its live subtree. */
      id: string;
      date: IsoDate;
      /** A Journal week's own block: dated by the week, shown before its days. */
      weekLevel?: true;
      /** The Journal week holding a Journal block. */
      weekId?: string;
      rows: BlockRow[];
      /** The page holding a block in a page or a mention outside the Journal. */
      page?: TopicPageRef;
      /** A mention: the tagged page (or sub-page) it mentions. */
      mentions?: TopicPageRef;
    }
  | {
      kind: 'activity';
      date: IsoDate;
      page: TopicPageRef;
      /** Tagged itself, or below a tagged page. */
      via: 'tagged' | 'sub-page';
      added: number;
      changed: number;
      removed: number;
    };

export interface TopicWeek {
  weekStart: IsoDate;
  /** The Journal's week, when it is stored. */
  weekId?: string;
  title?: string;
  items: TopicItem[];
}

export interface TopicView {
  topic: Topic;
  /** The topics shown: the topic, and its sub-topics unless this level only. */
  topicIds: string[];
  /** Items in the date range per source, whichever sources are shown. */
  counts: Record<TopicSource, number>;
  /** Tagged pages and their sub-pages. */
  pageCount: number;
  weeks: TopicWeek[];
  /** The Monday to pass as `before` for the next weeks, or null at the end. */
  next: IsoDate | null;
}

interface ChainRow {
  id: string;
  type: string;
  parent_id: string | null;
  sort_key: string;
  props: string;
  deleted_at: number | null;
  created_at: number;
}

interface Placed {
  source: 'journal' | 'blocks' | 'mentions';
  id: string;
  date: IsoDate;
  weekLevel: boolean;
  weekId?: string;
  page?: string;
  mentions?: string;
  /** Sort keys from the top down: the block's place in its document. */
  order: string;
}

type Light =
  | (Placed & { kind: 'block' })
  | {
      kind: 'activity';
      source: 'pages';
      date: IsoDate;
      page: string;
      via: 'tagged' | 'sub-page';
      added: number;
      changed: number;
      removed: number;
    };

function chunks<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

function list(ids: readonly string[]) {
  return sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
}

/** Each block with its ancestors up to the workspace root (itself first): one query per chunk. */
function chains(db: WorkspaceDb, ids: readonly string[]): Map<string, ChainRow[]> {
  const out = new Map<string, (ChainRow & { depth: number })[]>();
  for (const part of chunks(ids)) {
    const rows = db.all<ChainRow & { start: string; depth: number }>(sql`
      WITH RECURSIVE up(start, id, depth) AS (
        SELECT id, id, 0 FROM blocks WHERE id IN (${list(part)})
        UNION ALL
        SELECT up.start, b.parent_id, up.depth + 1 FROM up JOIN blocks b ON b.id = up.id
        WHERE b.parent_id IS NOT NULL AND up.depth < ${MAX_DEPTH}
      )
      SELECT up.start, up.depth, b.id, b.type, b.parent_id, b.sort_key, b.props, b.deleted_at,
        b.created_at
      FROM up JOIN blocks b ON b.id = up.id`);
    for (const row of rows) {
      const chain = out.get(row.start) ?? [];
      chain.push(row);
      out.set(row.start, chain);
    }
  }
  const sorted = new Map<string, ChainRow[]>();
  for (const [id, chain] of out)
    sorted.set(
      id,
      chain.sort((a, b) => a.depth - b.depth),
    );
  return sorted;
}

/** Live, with every ancestor live, up to the root. */
function liveChain(chain: readonly ChainRow[] | undefined): chain is ChainRow[] {
  return (
    !!chain &&
    chain.length > 0 &&
    chain.every((row) => row.deleted_at === null) &&
    chain.at(-1)!.parent_id === null
  );
}

function propsOf<T>(row: ChainRow): T {
  return JSON.parse(row.props) as T;
}

/** The topic view's items for one topic, a few weeks at a time. */
export function topicView(
  db: WorkspaceDb,
  input: TopicViewInput,
  registry: Registry = blockTypes,
): TopicView {
  const tree = topicTree(db);
  const topic = tree.find((t) => t.id === input.topicId);
  if (!topic) throw new StoreError('not-found', 'This topic was deleted.');
  for (const day of [input.from, input.to, input.before]) {
    if (day !== undefined && !isIsoDate(day)) {
      throw new StoreError('invalid-change', 'The range of days is not valid.');
    }
  }
  const weekCount = Math.min(input.weeks ?? TOPIC_VIEW_WEEKS, TOPIC_VIEW_MAX_WEEKS);
  // 1. The topic and its sub-topics.
  const topicIds = input.subTopics ? topicWithDescendants(tree, topic.id) : [topic.id];

  const pageTypes = new Set(
    registry.definitions.filter((d) => d.isPage || d.placementOnly).map((d) => d.type),
  );

  // 2. Blocks and pages carrying a topic in the set.
  const tagged = new Set<string>();
  for (const part of chunks(topicIds)) {
    for (const row of db.all<{ block_id: string }>(
      sql`SELECT DISTINCT block_id FROM block_topics WHERE topic_id IN (${list(part)})`,
    )) {
      tagged.add(row.block_id);
    }
  }
  const taggedChains = chains(db, [...tagged]);

  // 3. Each tagged block dated by its ancestors; tagged pages kept for step 4.
  const placed: Placed[] = [];
  const taggedPages = new Set<string>();
  const needCreated: Placed[] = [];
  const place = (
    chain: ChainRow[],
    source: Placed['source'],
    skip: (row: ChainRow) => boolean,
  ): Placed | null => {
    const [self, ...above] = chain;
    if (!self || above.some(skip)) return null;
    const order = chain
      .map((row) => row.sort_key)
      .reverse()
      .join('/');
    for (const row of above) {
      if (row.type === 'journalDay') {
        const week = above.find((a) => a.type === 'journalWeek');
        return {
          source: source === 'blocks' ? 'journal' : source,
          id: self.id,
          date: propsOf<JournalDayProps>(row).date,
          weekLevel: false,
          ...(week ? { weekId: week.id } : {}),
          order,
        };
      }
      if (row.type === 'journalWeek') {
        return {
          source: source === 'blocks' ? 'journal' : source,
          id: self.id,
          date: propsOf<JournalWeekProps>(row).weekStart,
          weekLevel: true,
          weekId: row.id,
          order,
        };
      }
      if (pageTypes.has(row.type)) {
        const item: Placed = {
          source,
          id: self.id,
          date: localDate(new Date(self.created_at)),
          weekLevel: false,
          page: row.id,
          order,
        };
        needCreated.push(item);
        return item;
      }
    }
    return null;
  };
  for (const id of tagged) {
    const chain = taggedChains.get(id);
    if (!liveChain(chain)) continue;
    const self = chain[0]!;
    if (pageTypes.has(self.type)) {
      if (!chain.some((row) => row.type === 'journal')) taggedPages.add(self.id);
      continue;
    }
    if (self.type === 'journal' || self.type === 'journalWeek' || self.type === 'journalDay') {
      continue;
    }
    // A block inside another tagged block shows once, at the outer one.
    const item = place(chain, 'blocks', (row) => tagged.has(row.id) && !pageTypes.has(row.type));
    if (item) placed.push(item);
  }

  // 4. Tagged pages and their sub-pages, through their activity.
  const pages = new Map<string, 'tagged' | 'sub-page'>();
  for (const id of taggedPages) pages.set(id, 'tagged');
  const types = list([...pageTypes]);
  for (const part of chunks([...taggedPages])) {
    for (const row of db.all<{ id: string }>(sql`
      WITH RECURSIVE down(id, type, depth) AS (
        SELECT id, type, 0 FROM blocks WHERE id IN (${list(part)}) AND deleted_at IS NULL
        UNION ALL
        SELECT c.id, c.type, d.depth + 1 FROM blocks c JOIN down d ON c.parent_id = d.id
        WHERE c.deleted_at IS NULL AND d.depth < ${MAX_DEPTH}
      )
      SELECT DISTINCT id FROM down WHERE depth > 0 AND type IN (${types})`)) {
      if (!pages.has(row.id)) pages.set(row.id, 'sub-page');
    }
  }
  const activity: Light[] = [];
  const pageIds = [...pages.keys()];
  for (const part of chunks(pageIds)) {
    const rows = db.all<{ page_id: string; day: IsoDate; kind: string; n: number }>(sql`
      SELECT page_id, day, kind, count(*) AS n FROM block_history
      WHERE page_id IN (${list(part)})
        ${input.from ? sql`AND day >= ${input.from}` : sql``}
        ${input.to ? sql`AND day <= ${input.to}` : sql``}
      GROUP BY page_id, day, kind`);
    const byKey = new Map<string, Extract<Light, { kind: 'activity' }>>();
    for (const row of rows) {
      const key = `${row.page_id}|${row.day}`;
      let item = byKey.get(key);
      if (!item) {
        item = {
          kind: 'activity',
          source: 'pages',
          date: row.day,
          page: row.page_id,
          via: pages.get(row.page_id)!,
          added: 0,
          changed: 0,
          removed: 0,
        };
        byKey.set(key, item);
        activity.push(item);
      }
      if (row.kind === 'created') item.added += row.n;
      else if (row.kind === 'deleted') item.removed += row.n;
      else item.changed += row.n;
    }
  }

  // Optional source: untagged blocks that mention a page in the set, outside those pages.
  const mentioning = new Map<string, string>();
  for (const part of chunks(pageIds)) {
    for (const row of db.all<{ source_id: string; target_id: string }>(sql`
      SELECT source_id, target_id FROM block_links WHERE target_id IN (${list(part)})`)) {
      if (!tagged.has(row.source_id) && !mentioning.has(row.source_id)) {
        mentioning.set(row.source_id, row.target_id);
      }
    }
  }
  const mentionChains = chains(db, [...mentioning.keys()]);
  for (const [id, target] of mentioning) {
    const chain = mentionChains.get(id);
    if (!liveChain(chain) || pageTypes.has(chain[0]!.type)) continue;
    const item = place(
      chain,
      'mentions',
      (row) => (tagged.has(row.id) && !pageTypes.has(row.type)) || pages.has(row.id),
    );
    if (item) placed.push({ ...item, mentions: target });
  }

  // A block in a page is dated by the day it was created, from the history when it has one.
  for (const part of chunks(needCreated.map((p) => p.id))) {
    const created = new Map(
      db
        .all<{ block_id: string; day: IsoDate }>(
          sql`
          SELECT block_id, min(day) AS day FROM block_history
          WHERE kind = 'created' AND block_id IN (${list(part)}) GROUP BY block_id`,
        )
        .map((row) => [row.block_id, row.day]),
    );
    for (const item of needCreated) {
      const day = created.get(item.id);
      if (day) item.date = day;
    }
  }

  // 5. Filtered by each item's own date, counted, grouped by week.
  const inRange = (date: IsoDate) =>
    (!input.from || date >= input.from) && (!input.to || date <= input.to);
  const all: Light[] = [
    ...placed.map((p) => ({ ...p, kind: 'block' as const })),
    ...activity,
  ].filter((item) => inRange(item.date));
  const counts: Record<TopicSource, number> = { journal: 0, blocks: 0, pages: 0, mentions: 0 };
  for (const item of all) counts[item.source] += 1;
  const shown = new Set(input.sources);
  const byWeek = new Map<IsoDate, Light[]>();
  for (const item of all) {
    if (!shown.has(item.source)) continue;
    const week = weekStartOf(item.date);
    const items = byWeek.get(week) ?? [];
    items.push(item);
    byWeek.set(week, items);
  }
  const weekStarts = [...byWeek.keys()]
    .filter((w) => !input.before || w < input.before)
    .sort((a, b) => (a < b ? 1 : -1));
  const page = weekStarts.slice(0, weekCount);

  const journalWeeks = new Map<IsoDate, { id: string; title?: string }>();
  const journalId = findJournal(db);
  if (journalId && page.length > 0) {
    for (const row of liveChildren(db, journalId)) {
      const props = row.props as Partial<JournalWeekProps>;
      if (row.type === 'journalWeek' && props.weekStart) {
        journalWeeks.set(props.weekStart, {
          id: row.id,
          ...(props.title ? { title: props.title } : {}),
        });
      }
    }
  }

  // Pages named by the items returned: their titles and paths, in one query.
  const named = new Set<string>();
  for (const week of page) {
    for (const item of byWeek.get(week)!) {
      if (item.page) named.add(item.page);
      if (item.kind === 'block' && item.mentions) named.add(item.mentions);
    }
  }
  const pageChains = chains(db, [...named]);
  const refOf = (id: string): TopicPageRef => {
    const chain = pageChains.get(id) ?? [];
    const props = (chain[0] ? propsOf<{ title?: string; icon?: string }>(chain[0]) : {}) as {
      title?: string;
      icon?: string;
    };
    return {
      id,
      title: props.title ?? '',
      ...(props.icon ? { icon: props.icon } : {}),
      path: chain
        .slice(1)
        .filter((row) => pageTypes.has(row.type))
        .map((row) => propsOf<{ title?: string }>(row).title ?? '')
        .reverse(),
    };
  };

  const rank: Record<TopicSource, number> = { journal: 0, blocks: 1, mentions: 2, pages: 3 };
  const weeks: TopicWeek[] = page.map((weekStart) => {
    const items = byWeek
      .get(weekStart)!
      .sort(
        (a, b) =>
          Number(b.kind === 'block' && b.weekLevel) - Number(a.kind === 'block' && a.weekLevel) ||
          daysBetween(b.date, a.date) ||
          rank[a.source] - rank[b.source] ||
          (a.kind === 'block' && b.kind === 'block' ? (a.order < b.order ? -1 : 1) : 0),
      );
    const stored = journalWeeks.get(weekStart);
    return {
      weekStart,
      ...(stored ? { weekId: stored.id } : {}),
      ...(stored?.title ? { title: stored.title } : {}),
      items: items.flatMap((item): TopicItem[] => {
        if (item.kind === 'activity') {
          const { source: _source, page: pageId, ...rest } = item;
          return [{ ...rest, page: refOf(pageId) }];
        }
        let rows: BlockRow[];
        try {
          const tree = loadTree(db, item.id, registry);
          rows = [tree.root, ...tree.rows];
        } catch {
          return [];
        }
        return [
          {
            kind: 'block',
            source: item.source,
            id: item.id,
            date: item.date,
            ...(item.weekLevel ? { weekLevel: true as const } : {}),
            ...(item.weekId ? { weekId: item.weekId } : {}),
            rows,
            ...(item.page ? { page: refOf(item.page) } : {}),
            ...(item.mentions ? { mentions: refOf(item.mentions) } : {}),
          },
        ];
      }),
    };
  });
  return {
    topic,
    topicIds,
    counts,
    pageCount: pages.size,
    weeks,
    next: weekStarts.length > page.length ? page.at(-1)! : null,
  };
}
