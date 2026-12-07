// Dirty set → change batch (ARCHITECTURE.md §8.2, §8.3). Pure, so it is unit-tested without an editor.
import type { BlockChange } from './changes';
import { reconcileSiblingKeys } from './ordering';
import type { EditorBlock, Registry } from './registry';
import { encodeEditorBlock } from './rows';

/** Read access to the editor's current document. */
export interface DocumentView {
  getBlock(id: string): EditorBlock | undefined;
  /** The parent's ID; the editor's root for top-level blocks. */
  getParentId(id: string): string | undefined;
  /** Children of a block (or of the root) in document order. */
  getChildIds(parentId: string): readonly string[];
}

export interface BatchState {
  /** `id → sort_key` of every saved block in the editor (§6.4). */
  sortKeys: Map<string, string>;
  /** Last saved `content` per block, for IDs BlockNote does not keep (table rows and cells). */
  contents: Map<string, unknown>;
}

export interface BuildBatchInput {
  registry: Registry;
  rootId: string;
  view: DocumentView;
  state: BatchState;
  dirty: ReadonlySet<string>;
  deleted: ReadonlySet<string>;
  /** UI state BlockNote keeps outside the block (a toggle being open), merged into props. */
  uiState?: (block: EditorBlock) => Record<string, unknown>;
}

export interface BuiltBatch {
  changes: BlockChange[];
  /** Sort keys and contents to record once the batch is acknowledged (or before, see save queue). */
  sortKeys: Map<string, string>;
  contents: Map<string, unknown>;
  /** Saved blocks that are no longer in the editor. */
  removed: string[];
}

export function buildBatch(input: BuildBatchInput): BuiltBatch {
  const { registry, rootId, view, state } = input;
  const present = new Set<string>();
  for (const id of input.dirty) if (view.getBlock(id)) present.add(id);
  // A deleted block that is back (undo) is saved like any other change.
  for (const id of input.deleted) if (view.getBlock(id)) present.add(id);

  // Keys: reconcile the children of every parent that has a changed child.
  const parents = new Set<string>();
  for (const id of present) {
    const parentId = view.getParentId(id);
    if (parentId !== undefined) parents.add(parentId);
  }
  const keyed = new Map<string, string>(); // new or changed keys
  const parentOf = new Map<string, string>();
  for (const parentId of parents) {
    const childIds = view.getChildIds(parentId);
    for (const id of childIds) parentOf.set(id, parentId);
    const assigned = reconcileSiblingKeys(
      childIds.map((id) => ({ id, key: state.sortKeys.get(id), dirty: present.has(id) })),
    );
    for (const [id, key] of assigned) keyed.set(id, key);
  }
  // A sibling outside the save whose key had to change is saved too.
  const toSave = new Set([...present, ...keyed.keys()]);

  const changes: BlockChange[] = [];
  const sortKeys = new Map<string, string>();
  const contents = new Map<string, unknown>();
  for (const id of toSave) {
    const block = view.getBlock(id)!;
    const parentId = parentOf.get(id) ?? view.getParentId(id) ?? rootId;
    const sortKey = keyed.get(id) ?? state.sortKeys.get(id)!;
    sortKeys.set(id, sortKey);
    const source = input.uiState
      ? { ...block, props: { ...block.props, ...input.uiState(block) } }
      : block;
    const encoded = encodeEditorBlock(registry, source, state.contents.get(id));
    if (encoded.placementOnly) {
      changes.push({ op: 'place', id, parentId, sortKey });
    } else {
      changes.push({
        op: 'upsert',
        id,
        type: encoded.type,
        parentId,
        sortKey,
        content: encoded.content,
        props: encoded.props,
      });
      contents.set(id, encoded.content);
    }
  }

  const removed: string[] = [];
  for (const id of input.deleted) {
    if (present.has(id)) continue;
    // Blocks created and deleted between two saves never reached the store.
    if (!state.sortKeys.has(id)) continue;
    changes.push({ op: 'delete', id });
    removed.push(id);
  }
  return { changes, sortKeys, contents, removed };
}

/** A DocumentView over the editor's top-level blocks (BlockNote's `editor.document`). */
export function documentViewFromBlocks(
  rootId: string,
  blocks: readonly EditorBlock[],
): DocumentView {
  const byId = new Map<string, { block: EditorBlock; parentId: string }>();
  const children = new Map<string, string[]>();
  const stack: { list: readonly EditorBlock[]; parentId: string }[] = [
    { list: blocks, parentId: rootId },
  ];
  while (stack.length > 0) {
    const { list, parentId } = stack.pop()!;
    children.set(
      parentId,
      list.map((b) => b.id),
    );
    for (const block of list) {
      byId.set(block.id, { block, parentId });
      if (block.children.length > 0) stack.push({ list: block.children, parentId: block.id });
    }
  }
  return {
    getBlock: (id) => byId.get(id)?.block,
    getParentId: (id) => byId.get(id)?.parentId,
    getChildIds: (id) => children.get(id) ?? [],
  };
}
