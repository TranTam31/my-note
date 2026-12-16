// Converting a Notion journal already in the workspace into the Journal (ARCHITECTURE.md §14.3,
// PLAN.md P14.8). The plan is the model's (`planJournalConversion`); here it is previewed without
// writing, then written in one transaction that copies, never moves: the source pages stay as
// they were. Before the transaction ends every written block is read back and compared with the
// plan, and the text written is counted against the source; any difference undoes it all.
import { createHash, randomUUID } from 'node:crypto';
import {
  allowsChild,
  blockTypes,
  isWeekStart,
  keyBetween,
  keysBetween,
  PAGE_TYPES,
  planJournalConversion,
  remapMentions,
  richTextToPlain,
  rowPlain,
  weekDays,
  type BlockRow,
  type ConversionPlan,
  type ConvertChoices,
  type ConvertNotice,
  type Inline,
  type IsoDate,
  type PlannedBlock,
} from '@mynote/model';
import { eq, sql } from 'drizzle-orm';
import { canonicalJson, derivedText } from './blocks';
import { StoreError } from './errors';
import { findJournal, findWeek } from './journal';
import { blocks, meta } from './schema';
import {
  definitionOf,
  getRow,
  immediate,
  inJournal,
  invalid,
  liveChildren,
  MAX_DEPTH,
  parseProps,
  writeLinks,
  type Db,
  type OperationOptions,
} from './tree';
import type { WorkspaceDb } from './workspace';

export interface JournalConversionInput {
  /** The page the Notion journal lives under. */
  rootId: string;
  /** Today on this computer: writing dated after it is reported. */
  today: IsoDate;
  choices?: ConvertChoices;
}

export interface JournalConversionPreview {
  rootId: string;
  title: string;
  /** Names the source as read: the conversion refuses to run if it changed since. */
  sourceHash: string;
  weeks: {
    weekStart: IsoDate;
    title?: string;
    days: number;
    blocks: number;
    /** The week is in the Journal already: its blocks stay, the new ones go first in each day. */
    existing: boolean;
  }[];
  notices: ConvertNotice[];
  stats: ConversionPlan['stats'];
  /** When this page was converted before (a second run would copy everything again). */
  convertedAt?: number;
}

export interface JournalConversionResult {
  weeks: number;
  createdWeeks: number;
  days: number;
  blocks: number;
  firstWeek?: IsoDate;
  lastWeek?: IsoDate;
}

interface SourceRow extends BlockRow {
  createdAt: number;
}

const markerKey = (rootId: string) => `journal_conversion:${rootId}`;

/** The live subtree under the source page, the page included, parents before children. */
function loadSource(db: Db, rootId: string): SourceRow[] {
  const root = getRow(db, rootId);
  if (!root || root.deletedAt !== null) throw new StoreError('not-found', 'This page is gone.');
  if (root.type !== 'page') throw invalid('Only a page can be converted into the Journal.');
  if (inJournal(db, rootId)) throw invalid('This page is in the Journal already.');
  const rows = db.all<{
    id: string;
    type: string;
    parent_id: string | null;
    sort_key: string;
    content: string | null;
    props: string;
    created_at: number;
  }>(sql`
    WITH RECURSIVE tree AS (
      SELECT id, 0 AS depth FROM blocks WHERE id = ${rootId} AND deleted_at IS NULL
      UNION ALL
      SELECT c.id, t.depth + 1 FROM blocks c JOIN tree t ON c.parent_id = t.id
      WHERE c.deleted_at IS NULL AND t.depth < ${MAX_DEPTH}
    )
    SELECT b.id, b.type, b.parent_id, b.sort_key, b.content, b.props, b.created_at
    FROM tree JOIN blocks b ON b.id = tree.id ORDER BY tree.depth, b.id`);
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    parentId: r.parent_id,
    sortKey: r.sort_key,
    content: r.content === null ? null : (JSON.parse(r.content) as unknown),
    props: JSON.parse(r.props) as unknown,
    createdAt: r.created_at,
  }));
}

function hashOf(rows: readonly SourceRow[]): string {
  const hash = createHash('sha256');
  for (const row of rows) {
    hash.update(
      canonicalJson([row.id, row.type, row.parentId, row.sortKey, row.content, row.props]),
    );
    hash.update('\n');
  }
  return hash.digest('hex');
}

function plan(rows: readonly SourceRow[], input: JournalConversionInput): ConversionPlan {
  return planJournalConversion({
    rootId: input.rootId,
    rows,
    today: input.today,
    ...(input.choices ? { choices: input.choices } : {}),
  });
}

function convertedAt(db: Db, rootId: string): number | undefined {
  const value = db
    .select()
    .from(meta)
    .where(eq(meta.key, markerKey(rootId)))
    .get()?.value;
  if (!value) return undefined;
  const at = (JSON.parse(value) as { at?: unknown }).at;
  return typeof at === 'number' ? at : undefined;
}

/** What the conversion would write, and every guess it makes, without writing anything. */
export function previewJournalConversion(
  db: WorkspaceDb,
  input: JournalConversionInput,
): JournalConversionPreview {
  const rows = loadSource(db, input.rootId);
  const planned = plan(rows, input);
  const root = rows.find((r) => r.id === input.rootId)!;
  const at = convertedAt(db, input.rootId);
  return {
    rootId: input.rootId,
    title: (root.props as { title?: string }).title ?? '',
    sourceHash: hashOf(rows),
    weeks: planned.weeks.map((week) => ({
      weekStart: week.weekStart,
      ...(week.title ? { title: week.title } : {}),
      days: week.days.length,
      blocks: week.items.length + week.days.reduce((n, d) => n + d.blocks.length, 0),
      existing: findWeek(db, week.weekStart) !== undefined,
    })),
    notices: planned.notices,
    stats: planned.stats,
    ...(at !== undefined ? { convertedAt: at } : {}),
  };
}

/** One row to write, as checked and as expected when read back. */
interface Written {
  id: string;
  type: string;
  parentId: string;
  sortKey: string;
  content: unknown;
  props: unknown;
  createdAt: number;
}

/**
 * Writes the conversion the user reviewed, in one transaction. Refuses when the source changed
 * since `sourceHash` was read, or when this page was converted before.
 */
export function convertJournal(
  db: WorkspaceDb,
  input: JournalConversionInput & { sourceHash: string },
  options: OperationOptions = {},
): JournalConversionResult {
  const registry = options.registry ?? blockTypes;
  const now = options.now ?? Date.now();
  return immediate(db, (tx) => {
    const rows = loadSource(tx, input.rootId);
    if (hashOf(rows) !== input.sourceHash) {
      throw invalid('The journal changed since it was reviewed: review it again.');
    }
    if (convertedAt(tx, input.rootId) !== undefined) {
      throw invalid('This page was converted into the Journal before.');
    }
    const journalId = findJournal(tx);
    if (!journalId) throw new StoreError('not-found', 'This workspace has no Journal.');
    const planned = plan(rows, input);

    const byId = new Map(rows.map((r) => [r.id, r]));
    const children = new Map<string, SourceRow[]>();
    for (const row of rows) {
      if (row.parentId === null) continue;
      const list = children.get(row.parentId) ?? [];
      list.push(row);
      children.set(row.parentId, list);
    }
    for (const list of children.values())
      list.sort((a, b) =>
        a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : a.id < b.id ? -1 : 1,
      );

    // Every copied block gets its new ID first, so a mention can point forward to one.
    const newIds = new Map<string, string>();
    const assign = (id: string) => {
      newIds.set(id, randomUUID());
      if (!PAGE_TYPES.has(byId.get(id)!.type))
        for (const child of children.get(id) ?? []) assign(child.id);
    };
    const copies = (list: readonly PlannedBlock[]) =>
      list.flatMap((b) => (b.kind === 'copy' ? [b.sourceId] : []));
    for (const week of planned.weeks) {
      for (const id of copies(week.items)) assign(id);
      for (const day of week.days) for (const id of copies(day.blocks)) assign(id);
    }
    // A repeat left out points to the copy of the block kept in its place.
    const targets = new Map(newIds);
    const resolve = (id: string): string => {
      let at = id;
      for (let i = 0; i < 100 && planned.aliases[at] !== undefined; i++) at = planned.aliases[at]!;
      return at;
    };
    for (const from of Object.keys(planned.aliases)) {
      const to = newIds.get(resolve(from));
      if (to) targets.set(from, to);
    }
    const remap = <T>(content: T): T => remapMentions(content, targets);

    const written: Written[] = [];
    let chars = 0;
    const paragraph = registry.get('paragraph')!;
    const insert = (row: Written, parentType: string) => {
      const definition = definitionOf(registry, row.type);
      const parentDefinition = definitionOf(registry, parentType);
      if (!allowsChild(parentDefinition, definition) || PAGE_TYPES.has(row.type)) {
        throw invalid(`A ${row.type} block cannot go inside a ${parentType} block.`);
      }
      const props = parseProps(definition, row.props);
      let content: unknown = null;
      if (definition.content) {
        const parsed = definition.content.safeParse(row.content);
        if (!parsed.success) throw invalid(`Invalid ${row.type} content.`);
        content = parsed.data;
      } else if (row.content !== null && row.content !== undefined) {
        throw invalid(`A ${row.type} block has no content.`);
      }
      tx.insert(blocks)
        .values({
          id: row.id,
          type: row.type,
          parentId: row.parentId,
          sortKey: row.sortKey,
          content,
          props,
          ...derivedText(definition, props, content),
          createdAt: row.createdAt,
          updatedAt: now,
        })
        .run();
      writeLinks(tx, row.id, definition, props, content);
      written.push({ ...row, props, content });
    };
    const newParagraph = (
      parentId: string,
      parentType: string,
      sortKey: string,
      content: Inline[],
      createdAt: number,
    ) => {
      insert(
        {
          id: randomUUID(),
          type: 'paragraph',
          parentId,
          sortKey,
          content,
          props: paragraph.props.parse({}),
          createdAt,
        },
        parentType,
      );
      chars += richTextToPlain(content).length;
    };
    /** Copies a source block and its subtree; a page or database becomes a mention of it. */
    const copy = (sourceId: string, parentId: string, parentType: string, sortKey: string) => {
      const source = byId.get(sourceId)!;
      if (PAGE_TYPES.has(source.type)) {
        const title = rowPlain(source);
        insert(
          {
            id: newIds.get(sourceId)!,
            type: 'paragraph',
            parentId,
            sortKey,
            content: [{ type: 'mention', targetId: sourceId }],
            props: paragraph.props.parse({}),
            createdAt: source.createdAt,
          },
          parentType,
        );
        chars += title.length;
        return;
      }
      insert(
        {
          id: newIds.get(sourceId)!,
          type: source.type,
          parentId,
          sortKey,
          content: remap(source.content),
          props: source.props,
          createdAt: source.createdAt,
        },
        parentType,
      );
      chars += rowPlain(source).length;
      for (const child of children.get(sourceId) ?? [])
        copy(child.id, newIds.get(sourceId)!, source.type, child.sortKey);
    };
    /** Writes planned blocks under `parentId`, between two sort keys. */
    const place = (
      list: readonly PlannedBlock[],
      parentId: string,
      parentType: string,
      before: string | null,
      after: string | null,
      createdAt: number,
    ) => {
      const keys = keysBetween(before, after, list.length);
      list.forEach((block, i) => {
        if (block.kind === 'copy') copy(block.sourceId, parentId, parentType, keys[i]!);
        else newParagraph(parentId, parentType, keys[i]!, remap(block.content), createdAt);
      });
    };
    const sourceTime = (week: (typeof planned.weeks)[number]) =>
      Math.min(...week.sources.map((id) => byId.get(id)?.createdAt ?? now));

    let createdWeeks = 0;
    let days = 0;
    const weekIds = new Set<string>();
    for (const week of planned.weeks) {
      if (!isWeekStart(week.weekStart)) throw invalid(`${week.weekStart} is not a Monday.`);
      const createdAt = sourceTime(week);
      const existing = findWeek(tx, week.weekStart);
      if (!existing) {
        const siblings = liveChildren(tx, journalId);
        const startOf = (row: { props: unknown }) => (row.props as { weekStart: string }).weekStart;
        const next = siblings.findIndex((w) => startOf(w) > week.weekStart);
        const prev = next < 0 ? siblings.at(-1) : siblings[next - 1];
        const weekId = randomUUID();
        const props = { weekStart: week.weekStart, ...(week.title ? { title: week.title } : {}) };
        insert(
          {
            id: weekId,
            type: 'journalWeek',
            parentId: journalId,
            sortKey: keyBetween(prev?.sortKey ?? null, next < 0 ? null : siblings[next]!.sortKey),
            content: null,
            props,
            createdAt,
          },
          'journal',
        );
        weekIds.add(weekId);
        createdWeeks += 1;
        const keys = keysBetween(null, null, 8);
        if (week.items.length > 0)
          place(week.items, weekId, 'journalWeek', null, keys[0]!, createdAt);
        else newParagraph(weekId, 'journalWeek', keyBetween(null, keys[0]!), [], createdAt);
        weekDays(week.weekStart).forEach((date, i) => {
          const dayId = randomUUID();
          insert(
            {
              id: dayId,
              type: 'journalDay',
              parentId: weekId,
              sortKey: keys[i + 1]!,
              content: null,
              props: { date },
              createdAt,
            },
            'journalWeek',
          );
          const planDay = week.days.find((d) => d.date === date);
          if (planDay) {
            place(planDay.blocks, dayId, 'journalDay', null, null, createdAt);
            days += 1;
          } else newParagraph(dayId, 'journalDay', keyBetween(null, null), [], createdAt);
        });
        continue;
      }
      // A week already in the Journal: what is there stays; the week's new blocks go after its
      // own, and each day's before what the day holds.
      weekIds.add(existing.id);
      const own = liveChildren(tx, existing.id);
      const firstDay = own.findIndex((row) => row.type === 'journalDay');
      const lastOwn = firstDay < 0 ? own.at(-1) : own[firstDay - 1];
      place(
        week.items,
        existing.id,
        'journalWeek',
        lastOwn?.sortKey ?? null,
        firstDay < 0 ? null : own[firstDay]!.sortKey,
        createdAt,
      );
      for (const planDay of week.days) {
        const day = own.find(
          (row) =>
            row.type === 'journalDay' && (row.props as { date: string }).date === planDay.date,
        );
        if (!day) throw invalid(`The day ${planDay.date} is missing from its week.`);
        const first = liveChildren(tx, day.id)[0];
        place(planDay.blocks, day.id, 'journalDay', null, first?.sortKey ?? null, createdAt);
        days += 1;
      }
    }

    // Read back: every block as planned, and the text written equals the text placed.
    for (const row of written) {
      const stored = getRow(tx, row.id);
      if (
        !stored ||
        stored.parentId !== row.parentId ||
        stored.type !== row.type ||
        canonicalJson(stored.content) !== canonicalJson(row.content) ||
        canonicalJson(stored.props) !== canonicalJson(row.props)
      ) {
        throw new StoreError('internal', 'A converted block did not read back as written.');
      }
    }
    if (chars !== planned.stats.placedChars) {
      throw new StoreError(
        'internal',
        `The conversion wrote ${chars} characters of ${planned.stats.placedChars}; nothing was kept.`,
      );
    }
    for (const id of weekIds) {
      const dayCount = liveChildren(tx, id).filter((r) => r.type === 'journalDay').length;
      if (dayCount !== 7) throw new StoreError('internal', 'A converted week lost a day.');
    }

    tx.insert(meta)
      .values({
        key: markerKey(input.rootId),
        value: JSON.stringify({ at: now, weeks: planned.weeks.length }),
      })
      .run();
    const weekStarts = planned.weeks.map((w) => w.weekStart);
    return {
      weeks: planned.weeks.length,
      createdWeeks,
      days,
      blocks: written.length,
      ...(weekStarts.length > 0 ? { firstWeek: weekStarts[0]!, lastWeek: weekStarts.at(-1)! } : {}),
    };
  });
}
