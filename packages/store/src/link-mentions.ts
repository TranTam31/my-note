// Turn links into mentions across a workspace (PLAN.md P11.11). Links whose text is their own
// address (`bareLinkAddress`) are what Notion's export makes of a link mention, and of a pasted
// address the user would have made one. The renderer fetches previews through the main process,
// then hands them here a few at a time; every call is one transaction, so a cancel or a closed
// window keeps what is done, and running again finds only the links still bare. Blocks in the
// trash (a trashed page's blocks included) are left alone. The Journal's blocks count too, each
// week standing for a page; `rootId` keeps to one subtree (the Journal's ⋯ menu, §14.3).
import {
  bareLinkAddresses,
  blockTypes,
  replaceBareLinks,
  webMentionFromPreview,
  type LinkPreview,
  type Registry,
} from '@mynote/model';
import { and, eq, isNull, like } from 'drizzle-orm';
import { derivedText } from './blocks';
import { HistoryRecorder } from './history';
import { blocks } from './schema';
import { immediate, rowColumns, toBlockRow, type Row, type TreeChange } from './tree';
import type { WorkspaceDb } from './workspace';

export interface BareLinks {
  /** Distinct addresses, in the order first met. */
  urls: string[];
  /** Bare links in all, repeats included. */
  links: number;
  /** Pages (and database records, and Journal weeks) holding them. */
  pages: number;
}

export interface LinkMentionResult {
  /** Links that became web mentions. */
  links: number;
  /** Blocks changed. */
  blocks: number;
  change: TreeChange;
}

/** A fetched preview for an address as it is written in the links (`source`). */
export interface SourcedPreview {
  source: string;
  preview: LinkPreview;
}

type Reader = Pick<WorkspaceDb, 'select'>;

/** Where to look: the whole workspace, or the blocks under (and including) one block. */
export interface LinkScope {
  rootId?: string;
}

/** Blocks that stand for a page in the counts: pages, and the Journal's weeks. */
const PAGE_LIKE = new Set(['page', 'journalWeek']);

/**
 * Present blocks with rich text that may hold a bare link (the JSON has the word "link"), outside
 * the trash, each with the page (or Journal week) it is on.
 */
function blocksWithLinks(
  db: Reader,
  registry: Registry,
  scope: LinkScope = {},
): { row: Row; pageId: string }[] {
  const candidates = db
    .select(rowColumns)
    .from(blocks)
    .where(and(isNull(blocks.deletedAt), like(blocks.content, '%"link"%')))
    .all()
    .filter((row) => registry.get(row.type)?.content && bareLinkAddresses(row.content).length > 0);
  if (candidates.length === 0) return [];

  // Up through parents: a block whose ancestor is deleted (missing here) is in the trash.
  const tree = new Map<string, { parentId: string | null; type: string }>();
  for (const block of db
    .select({ id: blocks.id, parentId: blocks.parentId, type: blocks.type })
    .from(blocks)
    .where(isNull(blocks.deletedAt))
    .all()) {
    tree.set(block.id, { parentId: block.parentId, type: block.type });
  }
  const out: { row: Row; pageId: string }[] = [];
  for (const row of candidates) {
    let pageId: string | null = null;
    let id: string | null = row.id;
    let live = false;
    let inScope = scope.rootId === undefined;
    for (let depth = 0; id !== null && depth < 10_000; depth++) {
      const node = tree.get(id);
      if (!node) break;
      if (pageId === null && PAGE_LIKE.has(node.type)) pageId = id;
      if (id === scope.rootId) inScope = true;
      if (node.parentId === null) live = true;
      id = node.parentId;
    }
    if (live && inScope && pageId !== null) out.push({ row, pageId });
  }
  return out;
}

/** The bare links of the workspace, for the count shown before anything is fetched. */
export function findBareLinks(
  db: WorkspaceDb,
  scope: LinkScope = {},
  registry: Registry = blockTypes,
): BareLinks {
  const urls = new Set<string>();
  const pages = new Set<string>();
  let links = 0;
  for (const { row, pageId } of blocksWithLinks(db, registry, scope)) {
    const found = bareLinkAddresses(row.content);
    links += found.length;
    found.forEach((url) => urls.add(url));
    pages.add(pageId);
  }
  return { urls: [...urls], links, pages: pages.size };
}

/**
 * Turns every bare link whose address has a preview into a web mention, in one transaction.
 * Content the registry would refuse after the change is left as it was.
 */
export function mentionBareLinks(
  db: WorkspaceDb,
  previews: readonly SourcedPreview[],
  scope: LinkScope = {},
  registry: Registry = blockTypes,
): LinkMentionResult {
  const bySource = new Map(previews.map((p) => [p.source, p.preview]));
  return immediate(db, (tx) => {
    const now = Date.now();
    const history = new HistoryRecorder(tx, { registry, now });
    const changed: Row[] = [];
    let links = 0;
    if (bySource.size === 0) return { links, blocks: 0, change: { rows: [], removed: [] } };
    for (const { row } of blocksWithLinks(tx, registry, scope)) {
      const definition = registry.get(row.type)!;
      const replaced = replaceBareLinks(row.content, (address) => {
        const preview = bySource.get(address);
        return preview ? webMentionFromPreview(preview) : undefined;
      });
      if (!replaced || !definition.content!.safeParse(replaced.content).success) continue;
      const content = replaced.content;
      const { text, searchText } = derivedText(definition, row.props, content);
      history.change(row);
      tx.update(blocks)
        .set({ content, text, searchText, updatedAt: now })
        .where(eq(blocks.id, row.id))
        .run();
      changed.push({ ...row, content });
      links += replaced.count;
    }
    return {
      links,
      blocks: changed.length,
      change: { rows: changed.map(toBlockRow), removed: [] },
    };
  });
}
