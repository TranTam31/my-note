// Pages may sit at the top level of a page, inside toggles and in columns only (§6.5). A page block that ends
// up anywhere else (dragged or indented into a list item, left inside a block turned into another
// type, moved by Ctrl+Shift+↑/↓) moves out to just after that block. The fix is appended to the
// transaction that caused it, so it is part of the same undo step. Blocks that hold no children
// (dividers, code, media, tables) give back anything nested under them the same way.
import { createExtension } from '@blocknote/core';
import { blockTypes } from '@mynote/model';
import type { Node as PmNode } from 'prosemirror-model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state';

interface Found {
  /** Position and node of the misplaced page's block container. */
  pos: number;
  node: PmNode;
  /** Its block group, removed whole when the page is its only child. */
  groupPos: number;
  group: PmNode;
  /** The block it goes after. */
  targetPos: number;
  target: PmNode;
}

/** Whether a block may hold pages: toggle list items, toggle headings and columns. */
function holdsPages(block: PmNode): boolean {
  if (block.type.name === 'column') return true;
  const content = block.type.name === 'blockContainer' ? block.firstChild : null;
  if (!content) return false;
  return (
    content.type.name === 'toggleListItem' ||
    (content.type.name === 'heading' && content.attrs.isToggleable === true)
  );
}

function isPageContainer(node: PmNode): boolean {
  return node.type.name === 'blockContainer' && node.firstChild?.type.name === 'page';
}

/** The first misplaced page, outermost first. */
function findMisplaced(doc: PmNode): Found | null {
  let found: Found | null = null;
  // `holder` holds blocks (a block group, or a layout block such as a column) and starts at
  // `holderPos`; `ancestors` are the blocks around it with their positions, outermost first.
  const visit = (
    holder: PmNode,
    holderPos: number,
    ancestors: { pos: number; node: PmNode }[],
  ): void => {
    holder.forEach((block, offset) => {
      if (found) return;
      const pos = holderPos + 1 + offset;
      const parent = ancestors.at(-1);
      if (isPageContainer(block) && parent && !holdsPages(parent.node)) {
        // Go after the outermost run of ancestors that may not hold pages.
        let index = ancestors.length - 1;
        while (index > 0 && !holdsPages(ancestors[index - 1]!.node)) index -= 1;
        found = {
          pos,
          node: block,
          groupPos: holderPos,
          group: holder,
          targetPos: ancestors[index]!.pos,
          target: ancestors[index]!.node,
        };
        return;
      }
      const inner = [...ancestors, { pos, node: block }];
      if (block.type.name === 'blockContainer') {
        const content = block.firstChild;
        const group = block.lastChild;
        if (content && group && group !== content && group.type.name === 'blockGroup')
          visit(group, pos + 1 + content.nodeSize, inner);
      } else if (block.type.isInGroup('bnBlock')) {
        // A layout block (column list, column) holds its blocks directly.
        visit(block, pos, inner);
      }
    });
  };
  // The document's top-level block group: its blocks have no parent block.
  doc.forEach((group, offset) => {
    if (found || group.type.name !== 'blockGroup') return;
    visit(group, offset, []);
  });
  return found;
}

export function fixMisplacedPages(state: EditorState): Transaction | null {
  let tr: Transaction | null = null;
  for (let i = 0; i < 1_000; i += 1) {
    const doc = tr ? tr.doc : state.doc;
    const found = findMisplaced(doc);
    if (!found) break;
    tr ??= state.tr;
    const end = found.targetPos + found.target.nodeSize;
    if (found.group.childCount === 1)
      tr.delete(found.groupPos, found.groupPos + found.group.nodeSize);
    else tr.delete(found.pos, found.pos + found.node.nodeSize);
    tr.insert(tr.mapping.slice(tr.mapping.maps.length - 1).map(end), found.node);
  }
  return tr;
}

/**
 * Editor types that hold no children (dividers, code, media, tables): the store refuses a child
 * under them, so a save would fail for good. Tab or a drop can nest a block there in BlockNote.
 */
const CHILDLESS = new Set(
  blockTypes.definitions
    .filter((d) => d.canContain === 'none' && d.editor)
    .map((d) => d.editor!.editorType),
);

/** The first container of a childless type that has children, with its child group. */
function findNestedUnderChildless(
  doc: PmNode,
): { pos: number; node: PmNode; groupPos: number; group: PmNode } | null {
  let found: { pos: number; node: PmNode; groupPos: number; group: PmNode } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name !== 'blockContainer') return true;
    const content = node.firstChild;
    const group = node.lastChild;
    if (
      content &&
      CHILDLESS.has(content.type.name) &&
      group &&
      group !== content &&
      group.type.name === 'blockGroup'
    ) {
      found = { pos, node, groupPos: pos + 1 + content.nodeSize, group };
      return false;
    }
    return true;
  });
  return found;
}

/** Children under a childless block move out to just after it, in order. */
export function fixChildrenOfChildless(state: EditorState): Transaction | null {
  let tr: Transaction | null = null;
  for (let i = 0; i < 1_000; i += 1) {
    const found = findNestedUnderChildless(tr ? tr.doc : state.doc);
    if (!found) break;
    tr ??= state.tr;
    const { selection } = tr;
    const inner = found.groupPos + 1;
    const innerEnd = found.groupPos + found.group.nodeSize - 1;
    const end = found.pos + found.node.nodeSize;
    tr.delete(found.groupPos, found.groupPos + found.group.nodeSize);
    const at = tr.mapping.slice(tr.mapping.maps.length - 1).map(end);
    tr.insert(at, found.group.content);
    // The caret was in a moved block: it moves with it (deleting would leave it before them).
    if (selection instanceof TextSelection && selection.from >= inner && selection.to <= innerEnd) {
      tr.setSelection(
        TextSelection.create(tr.doc, at + selection.anchor - inner, at + selection.head - inner),
      );
    }
  }
  return tr;
}

export const pageContainmentExtension = createExtension({
  key: 'mynotePageContainment',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynotePageContainment'),
      appendTransaction: (transactions, _old, state) => {
        if (!transactions.some((tr) => tr.docChanged)) return null;
        const pages = fixMisplacedPages(state);
        const next = pages ? state.apply(pages) : state;
        const children = fixChildrenOfChildless(next);
        if (!children) return pages;
        if (!pages) return children;
        for (const step of children.steps) pages.step(step);
        return pages;
      },
    }),
  ],
});
