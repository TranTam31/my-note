// Store patches for an open editor (ARCHITECTURE.md §8.5): what to remove, insert or move so the
// editor shows a worker operation's result. Pure, so it is unit-tested without BlockNote.
import {
  compareSiblings,
  encodeEditorBlock,
  type BlockRow,
  type DocumentView,
  type EditorBlock,
  type Registry,
} from '@mynote/model';
import type { TreeChange } from '../../../shared/bridge';

export type PatchOp =
  | { kind: 'remove'; id: string }
  | {
      kind: 'place';
      row: BlockRow;
      /** Where the block goes: before or after a sibling, or as the only child of `parentId`. */
      anchor: { before: string } | { after: string } | { parentId: string };
      /** The block is in the editor already. */
      present: boolean;
      /** Its stored type changed (Turn into → Page): replace it instead of moving it. */
      replace: boolean;
    };

export interface PlanInput {
  rootId: string;
  view: DocumentView;
  /** `id → sort_key` of the editor's saved blocks. */
  sortKeys: ReadonlyMap<string, string>;
  registry: Registry;
  change: TreeChange;
}

export function planPatch({ rootId, view, sortKeys, registry, change }: PlanInput): PatchOp[] {
  const ops: PatchOp[] = [];
  const removed = new Set<string>();
  for (const id of change.removed) {
    if (view.getBlock(id)) {
      ops.push({ kind: 'remove', id });
      removed.add(id);
    }
  }
  const isRemoved = (id: string): boolean => {
    for (let current: string | undefined = id; current; current = view.getParentId(current)) {
      if (removed.has(current)) return true;
      if (current === rootId) return false;
    }
    return false;
  };
  for (const row of change.rows) {
    const block = view.getBlock(row.id);
    const parentId = row.parentId;
    const hosted =
      parentId !== null &&
      parentId !== row.id &&
      (parentId === rootId || view.getBlock(parentId) !== undefined) &&
      !isRemoved(parentId);
    if (!hosted) {
      if (block && !removed.has(row.id)) ops.push({ kind: 'remove', id: row.id });
      continue;
    }
    const replace = block !== undefined && registry.forEditorBlock(block)?.type !== row.type;
    // Insert before the first saved sibling that sorts after the row; unsaved siblings (no key
    // yet) stay attached to the sibling before them.
    const siblings = view.getChildIds(parentId).filter((id) => id !== row.id);
    const next = siblings.find((id) => {
      const key = sortKeys.get(id);
      return key !== undefined && compareSiblings({ id, sortKey: key }, row) > 0;
    });
    const anchor =
      next !== undefined
        ? { before: next }
        : siblings.length > 0
          ? { after: siblings.at(-1)! }
          : { parentId };
    ops.push({ kind: 'place', row, anchor, present: block !== undefined, replace });
  }
  return ops;
}

/** Whether a present block already sits where `anchor` says (nothing to move). */
export function alreadyPlaced(
  view: DocumentView,
  rootId: string,
  id: string,
  op: Extract<PatchOp, { kind: 'place' }>,
): boolean {
  const parentId = view.getParentId(id) ?? rootId;
  if (parentId !== op.row.parentId) return false;
  const siblings = view.getChildIds(parentId);
  const at = siblings.indexOf(id);
  const anchor = op.anchor;
  if ('before' in anchor) return siblings[at + 1] === anchor.before;
  if ('after' in anchor) return siblings[at - 1] === anchor.after;
  return siblings.length === 1;
}

/** JSON with sorted object keys, so equal values compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );
}

/**
 * Whether a block the editor shows holds other props or content than its stored row, so the
 * patch must refresh it (a repair from a Notion export changes blocks in place, P11.10). Page and
 * database blocks are placement only: their data is not the editor's.
 */
export function showsOtherData(registry: Registry, block: EditorBlock, row: BlockRow): boolean {
  let encoded;
  try {
    encoded = encodeEditorBlock(registry, block, row.content);
  } catch {
    return false;
  }
  if (encoded.placementOnly || encoded.type !== row.type) return false;
  return (
    canonical(encoded.props) !== canonical(row.props ?? {}) ||
    canonical(encoded.content) !== canonical(row.content)
  );
}
