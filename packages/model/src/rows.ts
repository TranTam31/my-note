// Rows as the store returns them, the tree built from them, and the codec entry points.
import type { EditorBlock, Registry } from './registry';

/** One `blocks` row as loaded for an editor (§8.1). */
export interface BlockRow {
  id: string;
  type: string;
  parentId: string | null;
  sortKey: string;
  content: unknown;
  props: unknown;
}

export interface TreeNode {
  row: BlockRow;
  children: TreeNode[];
}

/** Fractional keys compare as plain strings (code units), the same as SQLite's BINARY collation. */
export function compareKeys(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sibling order: `sort_key`, then `id` for ties (§6.2). */
export function compareSiblings(
  a: { sortKey: string; id: string },
  b: { sortKey: string; id: string },
): number {
  return compareKeys(a.sortKey, b.sortKey) || compareKeys(a.id, b.id);
}

/** Builds the children of `rootId` from loaded rows; rows whose parent was not loaded are dropped. */
export function buildTree(rootId: string, rows: readonly BlockRow[]): TreeNode[] {
  const nodes = new Map<string, TreeNode>();
  for (const row of rows) nodes.set(row.id, { row, children: [] });
  const top: TreeNode[] = [];
  for (const node of nodes.values()) {
    const parentId = node.row.parentId;
    if (parentId === rootId) top.push(node);
    else if (parentId !== null) nodes.get(parentId)?.children.push(node);
  }
  const sort = (list: TreeNode[]) => {
    list.sort((a, b) => compareSiblings(a.row, b.row));
    for (const node of list) sort(node.children);
  };
  sort(top);
  return top;
}

export class UnsupportedBlockError extends Error {
  constructor(readonly blockType: string) {
    super(`Block type ${blockType} cannot be edited here.`);
  }
}

/** Stored row → editor block (with its loaded children). */
export function rowToEditorBlock(registry: Registry, node: TreeNode): EditorBlock {
  const definition = registry.get(node.row.type);
  if (!definition?.editor) throw new UnsupportedBlockError(node.row.type);
  const { props, content } = definition.editor.decode({
    props: node.row.props,
    content: node.row.content,
  });
  return {
    id: node.row.id,
    type: definition.editor.editorType,
    props,
    content,
    children: node.children.map((child) => rowToEditorBlock(registry, child)),
  };
}

export interface EncodedBlock {
  type: string;
  props: unknown;
  content: unknown;
  /** Saved as placement only (§8.3). */
  placementOnly: boolean;
}

/** Editor block → stored type, props and content. */
export function encodeEditorBlock(
  registry: Registry,
  block: EditorBlock,
  previousContent: unknown,
): EncodedBlock {
  const definition = registry.forEditorBlock(block);
  if (!definition?.editor) throw new UnsupportedBlockError(block.type);
  const { props, content } = definition.editor.encode(block, previousContent ?? null);
  return {
    type: definition.type,
    props,
    content,
    placementOnly: definition.placementOnly === true,
  };
}
