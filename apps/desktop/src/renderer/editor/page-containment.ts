// Pages may sit at the top level of a page and inside toggles only (§6.5). A page block that ends
// up anywhere else (dragged or indented into a list item, left inside a block turned into another
// type, moved by Ctrl+Shift+↑/↓) moves out to just after that block. The fix is appended to the
// transaction that caused it, so it is part of the same undo step.
import { createExtension } from '@blocknote/core';
import type { Node as PmNode } from 'prosemirror-model';
import { Plugin, PluginKey, type EditorState, type Transaction } from 'prosemirror-state';

interface Found {
  /** Position and node of the misplaced page's block container. */
  pos: number;
  node: PmNode;
  /** Its block group, removed whole when the page is its only child. */
  groupPos: number;
  group: PmNode;
  /** The block container it goes after. */
  targetPos: number;
  target: PmNode;
}

/** Whether a block container may hold pages: toggle list items and toggle headings. */
function holdsPages(container: PmNode): boolean {
  const content = container.firstChild;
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
  // Ancestor block containers of the current position, with their positions (outermost first).
  const walk = (node: PmNode, pos: number, containers: { pos: number; node: PmNode }[]) => {
    node.forEach((child, offset) => {
      if (found) return;
      const childPos = pos + offset;
      if (child.type.name === 'blockGroup') {
        child.forEach((container, inner) => {
          if (found) return;
          const containerPos = childPos + 1 + inner;
          const parent = containers.at(-1);
          if (isPageContainer(container) && parent && !holdsPages(parent.node)) {
            // Go after the outermost run of ancestors that may not hold pages.
            let index = containers.length - 1;
            while (index > 0 && !holdsPages(containers[index - 1]!.node)) index -= 1;
            found = {
              pos: containerPos,
              node: container,
              groupPos: childPos,
              group: child,
              targetPos: containers[index]!.pos,
              target: containers[index]!.node,
            };
            return;
          }
          walk(container, containerPos + 1, [
            ...containers,
            { pos: containerPos, node: container },
          ]);
        });
      }
    });
  };
  // The document's top-level block group: its containers have no parent container.
  doc.forEach((group, offset) => {
    if (found || group.type.name !== 'blockGroup') return;
    group.forEach((container, inner) => {
      if (found) return;
      const containerPos = offset + 1 + inner;
      walk(container, containerPos + 1, [{ pos: containerPos, node: container }]);
    });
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

export const pageContainmentExtension = createExtension({
  key: 'mynotePageContainment',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynotePageContainment'),
      appendTransaction: (transactions, _old, state) =>
        transactions.some((tr) => tr.docChanged) ? fixMisplacedPages(state) : null,
    }),
  ],
});
