// Block selection (ARCHITECTURE.md §3.2, PLAN.md P4.1): a run of sibling blocks selected as
// blocks, not text. Pure: the editor is read through `SelectionDoc`, so this is unit-tested.

export interface SelectionDoc {
  /** Children in document order; the editor's root ID gives the top-level blocks. */
  childIds(parentId: string): readonly string[];
  /** The parent's ID; the root ID for top-level blocks; undefined when the block is gone. */
  parentId(id: string): string | undefined;
  /** A closed toggle: its children are hidden, so arrows skip them. */
  isCollapsed(id: string): boolean;
  /**
   * A column: a wrapper with nothing of its own to select. Arrows pass through it to its blocks,
   * and Shift+↑ past its first block selects the column list around it.
   */
  isLayout?(id: string): boolean;
}

/** The first and last selected blocks; always siblings. `head` moves with Shift+arrows. */
export interface BlockRange {
  anchor: string;
  head: string;
}

export const single = (id: string): BlockRange => ({ anchor: id, head: id });

/** The selected blocks in document order, or [] when the range no longer holds. */
export function selectedIds(doc: SelectionDoc, range: BlockRange): string[] {
  const parent = doc.parentId(range.anchor);
  if (parent === undefined || doc.parentId(range.head) !== parent) return [];
  const siblings = doc.childIds(parent);
  const a = siblings.indexOf(range.anchor);
  const h = siblings.indexOf(range.head);
  if (a < 0 || h < 0) return [];
  return siblings.slice(Math.min(a, h), Math.max(a, h) + 1);
}

/** Every visible block in document order (children of closed toggles are hidden). */
export function visibleOrder(doc: SelectionDoc, rootId: string): string[] {
  const out: string[] = [];
  const walk = (parentId: string) => {
    for (const id of doc.childIds(parentId)) {
      if (!doc.isLayout?.(id)) out.push(id);
      if (!doc.isCollapsed(id)) walk(id);
    }
  };
  walk(rootId);
  return out;
}

/**
 * Arrow without Shift: one block, the visible block above the first selected block or below the
 * last one (into a toggle's children, onto a whole table). Stays put at either end.
 */
export function step(
  doc: SelectionDoc,
  rootId: string,
  range: BlockRange,
  direction: -1 | 1,
): BlockRange {
  const ids = selectedIds(doc, range);
  if (ids.length === 0) return range;
  const order = visibleOrder(doc, rootId);
  const from = direction < 0 ? ids[0]! : ids.at(-1)!;
  let index = order.indexOf(from);
  if (direction > 0) {
    // Below the last selected block means after its visible subtree.
    const subtree = new Set(visibleOrder(doc, from));
    while (index + 1 < order.length && subtree.has(order[index + 1]!)) index += 1;
  }
  const next = order[index + direction];
  return next === undefined ? single(from) : single(next);
}

/**
 * Shift+arrow: the head moves to its previous or next sibling. Past the first sibling, the
 * selection becomes the parent block (which holds them all); past the last, it stays.
 */
export function extend(
  doc: SelectionDoc,
  rootId: string,
  range: BlockRange,
  direction: -1 | 1,
): BlockRange {
  if (selectedIds(doc, range).length === 0) return range;
  const parent = doc.parentId(range.head)!;
  const siblings = doc.childIds(parent);
  const next = siblings[siblings.indexOf(range.head) + direction];
  if (next !== undefined) return { anchor: range.anchor, head: next };
  if (direction < 0 && parent !== rootId) {
    let holder = parent;
    while (holder !== rootId && doc.isLayout?.(holder)) holder = doc.parentId(holder) ?? rootId;
    return holder === rootId ? range : single(holder);
  }
  return range;
}

/** Ctrl+A in block mode: every top-level block. */
export function selectAll(doc: SelectionDoc, rootId: string): BlockRange | null {
  const top = doc.childIds(rootId);
  return top.length === 0 ? null : { anchor: top[0]!, head: top.at(-1)! };
}

/** After the selected blocks are deleted: the block to select next (below, else above). */
export function afterDelete(
  doc: SelectionDoc,
  rootId: string,
  ids: readonly string[],
): string | null {
  const order = visibleOrder(doc, rootId);
  const gone = new Set<string>();
  for (const id of ids) for (const inner of [id, ...visibleOrder(doc, id)]) gone.add(inner);
  const first = order.indexOf(ids[0]!);
  for (let i = first + 1; i < order.length; i += 1) if (!gone.has(order[i]!)) return order[i]!;
  for (let i = first - 1; i >= 0; i -= 1) if (!gone.has(order[i]!)) return order[i]!;
  return null;
}
