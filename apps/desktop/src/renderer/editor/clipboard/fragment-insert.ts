// Inserts a prepared fragment (new IDs, mentions remapped) into an editor: ordinary blocks in one
// transaction, so one undo step removes them all (§3.5); pages it carries are copied or moved in
// the worker afterwards and arrive as patches (§8.5), since a page's body is not in the editor.
import {
  blockTypes,
  fragmentToEditorBlocks,
  pagesAsMentions,
  type FragmentBlock,
} from '@mynote/model';
import type { Position, TreeChange } from '../../../shared/bridge';
import { call, errorMessage } from '../../services/bridge';
import { restorePage } from '../../services/page-actions';
import { bumpRevision } from '../../services/workspace';
import type { MyNoteEditor } from '../schema';

export interface InsertContext {
  editor: MyNoteEditor;
  rootId: string;
  /** Saves the editor (new parents must exist before pages go in them). */
  flush(): Promise<boolean>;
  /** Marks blocks for saving even if unchanged (a fresh empty line a page goes next to). */
  ensureSaved(ids: readonly string[]): void;
  applyChange(change: TreeChange): Promise<void>;
  /**
   * Pages may not go here (a Journal week, §14.3): pasted pages become mentions of themselves, and
   * a cut page goes back where it was.
   */
  pagesAsMentions?: boolean;
}

/** Where the blocks go: next to a block, or instead of an empty one. */
export type InsertAnchor = { after: string } | { before: string } | { replace: string };

/** What happens to pages in the fragment: copied (new IDs), moved (a cut, same IDs), or left out. */
export type PageMode = 'copy' | 'move' | 'drop';

export interface InsertResult {
  /** Top-level blocks inserted in the editor, in order. */
  inserted: string[];
  /** Messages for pages that could not be copied or moved. */
  pageErrors: string[];
}

interface PagePlacement {
  sourceId: string;
  /** New ID of the page block's parent in the fragment; null at the top level. */
  parentId: string | null;
  /** Siblings in the fragment (new IDs), to find its place once the others are in. */
  before: string[];
  after: string[];
}

function strip(
  blocks: readonly FragmentBlock[],
  parentId: string | null,
  sources: ReadonlyMap<string, string>,
  pages: PagePlacement[],
): FragmentBlock[] {
  const out: FragmentBlock[] = [];
  blocks.forEach((block, index) => {
    // Pages and databases travel by ID: copied or moved in the worker, never inserted as blocks.
    if (blockTypes.get(block.type)?.placementOnly) {
      pages.push({
        sourceId: sources.get(block.id) ?? block.id,
        parentId,
        before: blocks.slice(0, index).map((b) => b.id),
        after: blocks.slice(index + 1).map((b) => b.id),
      });
      return;
    }
    out.push({ ...block, children: strip(block.children, block.id, sources, pages) });
  });
  return out;
}

/**
 * `sources` maps the fragment's new IDs back to the IDs they were copied from (pages are copied or
 * moved from their source page).
 */
export async function insertFragment(
  ctx: InsertContext,
  blocks: readonly FragmentBlock[],
  sources: ReadonlyMap<string, string>,
  anchor: InsertAnchor,
  pageMode: PageMode,
): Promise<InsertResult> {
  const { editor } = ctx;
  if (ctx.pagesAsMentions && pageMode !== 'drop') {
    const mentioned = pagesAsMentions(blockTypes, blocks, sources);
    const result = await insertFragment(
      { ...ctx, pagesAsMentions: false },
      mentioned.blocks,
      sources,
      anchor,
      'drop',
    );
    // A cut put its pages in the trash (their blocks left the source page): take them back out.
    if (pageMode === 'move') for (const id of mentioned.pages) await restorePage(id);
    return result;
  }
  const pages: PagePlacement[] = [];
  const ordinary = strip(blocks, null, sources, pages);
  const anchorId =
    'after' in anchor ? anchor.after : 'before' in anchor ? anchor.before : anchor.replace;
  const topParent = editor.getParentBlock(anchorId)?.id ?? ctx.rootId;
  // An empty block being replaced stays until the pages are placed when it is their only neighbor.
  const keepReplaced = 'replace' in anchor && ordinary.length === 0 && pages.length > 0;

  let inserted: string[] = [];
  if (ordinary.length > 0 || 'replace' in anchor) {
    editor.transact(() => {
      if (ordinary.length > 0) {
        const editorBlocks = fragmentToEditorBlocks(blockTypes, ordinary) as never[];
        const placement = 'before' in anchor ? 'before' : 'after';
        inserted = editor.insertBlocks(editorBlocks, anchorId, placement).map((b) => b.id);
      }
      if ('replace' in anchor && !keepReplaced && editor.getBlock(anchorId)) {
        editor.removeBlocks([anchorId]);
      }
    });
  }

  const pageErrors: string[] = [];
  if (pages.length > 0 && pageMode !== 'drop') {
    if (editor.getBlock(anchorId)) ctx.ensureSaved([anchorId]);
    if (!(await ctx.flush())) {
      return {
        inserted,
        pageErrors: ['The page could not be saved, so its subpages were not pasted.'],
      };
    }
    const present = (id: string) => editor.getBlock(id) !== undefined;
    for (const page of pages) {
      const parentId = page.parentId ?? topParent;
      const prev = [...page.before].reverse().find(present);
      const next = page.after.find(present);
      let position: Position = {};
      if (prev) position = { after: prev };
      else if (next) position = { before: next };
      else if (page.parentId === null && present(anchorId)) {
        position = 'before' in anchor ? { before: anchorId } : { after: anchorId };
      }
      try {
        // Pages copied or moved here are known to the editor before their patch arrives.
        const change =
          pageMode === 'move'
            ? (await call('blocks.move', { id: page.sourceId, parentId, position, revive: true }))
                .change
            : (await call('pages.duplicate', { id: page.sourceId, parentId, position })).change;
        await ctx.applyChange(change);
        if (page.parentId === null) inserted.push(change.rows[0]!.id);
      } catch (error) {
        pageErrors.push(errorMessage(error));
      }
    }
    if (keepReplaced && editor.getBlock(anchorId)) editor.removeBlocks([anchorId]);
    bumpRevision();
  } else if (pages.length > 0) {
    pageErrors.push('Pages from another workspace cannot be pasted here.');
  }
  return { inserted, pageErrors };
}
