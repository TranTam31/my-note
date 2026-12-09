// After `---` (or the slash menu) turns a line into a divider, BlockNote leaves the selection on
// the divider, so what is typed next goes nowhere. As in Notion, the caret moves to a new empty
// line below it. The line is added to the transaction that made the divider: one undo step.
import { createExtension } from '@blocknote/core';
import type { Node as PmNode } from 'prosemirror-model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state';

/** The block container the selection is on, with its position. */
function selectedContainer(state: EditorState): { pos: number; node: PmNode } | null {
  const { selection } = state;
  if (selection instanceof NodeSelection && selection.node.type.name === 'blockContainer') {
    return { pos: selection.from, node: selection.node };
  }
  const $from = selection.$from;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'blockContainer') return { pos: $from.before(depth), node };
  }
  // A node selection of the divider itself: its parent is the container.
  if (selection instanceof NodeSelection && $from.parent.type.name === 'blockContainer') {
    return { pos: $from.before($from.depth), node: $from.parent };
  }
  return null;
}

/** Whether `doc` already had this block as a divider (Backspace below one selects it). */
function wasDivider(doc: PmNode, id: unknown): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.type.name === 'blockContainer' && node.attrs.id === id) {
      found = node.firstChild?.type.name === 'divider';
      return false;
    }
    return true;
  });
  return found;
}

export function caretAfterDivider(old: EditorState, state: EditorState): Transaction | null {
  const found = selectedContainer(state);
  if (!found || found.node.firstChild?.type.name !== 'divider') return null;
  if (wasDivider(old.doc, found.node.attrs.id)) return null;
  const { schema } = state;
  const line = schema.nodes.blockContainer!.create(null, schema.nodes.paragraph!.create());
  const after = found.pos + found.node.nodeSize;
  const tr = state.tr.insert(after, line);
  // Inside the new container (+1) and its paragraph (+1).
  return tr.setSelection(TextSelection.create(tr.doc, after + 2));
}

export const dividerCaretExtension = createExtension({
  key: 'mynoteDividerCaret',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteDividerCaret'),
      appendTransaction: (transactions, old, state) => {
        // Only for an edit typed or picked here: not undo/redo, not patches from elsewhere.
        const typed = transactions.some(
          (tr) =>
            tr.docChanged &&
            tr.getMeta('history$') === undefined &&
            tr.getMeta('addToHistory') !== false,
        );
        return typed ? caretAfterDivider(old, state) : null;
      },
    }),
  ],
});
