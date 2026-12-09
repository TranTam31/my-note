// Dividers as Notion makes them. Typing `---` at the start of a line makes a divider: an empty
// line becomes one, and a line with text keeps its text and gets the divider above it (BlockNote's
// own shortcut turned the whole line into the divider and lost the text, so the schema drops it).
// After the slash menu makes a divider, BlockNote leaves the selection on it, so what is typed
// next goes nowhere: the caret moves to a new empty line below, in the same undo step.
import { createExtension } from '@blocknote/core';
import { closeHistory } from 'prosemirror-history';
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

/** Block content types where `---` stays text: code keeps every character typed. */
const LITERAL = new Set(['codeBlock']);

/**
 * The conversion once `---` has just been typed at the start of a line (caret right after it),
 * or null. An empty line becomes the divider, with the caret on a new line below it; a line with
 * text after the caret keeps it, with the divider inserted above.
 */
export function dividerShortcut(state: EditorState): Transaction | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $from = selection.$from;
  const content = $from.parent;
  if (!content.inlineContent || LITERAL.has(content.type.name)) return null;
  if ($from.parentOffset !== 3 || content.textBetween(0, 3) !== '---') return null;
  const containerDepth = $from.depth - 1;
  if (containerDepth < 1 || $from.node(containerDepth).type.name !== 'blockContainer') return null;
  const { schema } = state;
  const tr = state.tr;
  if (content.content.size === 3) {
    // Nothing else on the line: it becomes the divider, and typing goes on below.
    tr.replaceWith($from.before(), $from.after(), schema.nodes.divider!.create());
    const after = tr.mapping.map($from.after(containerDepth));
    tr.insert(after, schema.nodes.blockContainer!.create(null, schema.nodes.paragraph!.create()));
    return tr.setSelection(TextSelection.create(tr.doc, after + 2));
  }
  // Text after the caret: the divider goes above, and the caret stays at the start of the text.
  tr.delete($from.pos - 3, $from.pos);
  tr.insert(
    $from.before(containerDepth),
    schema.nodes.blockContainer!.create(null, schema.nodes.divider!.create()),
  );
  return tr;
}

export const dividerCaretExtension = createExtension({
  key: 'mynoteDividerCaret',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteDividerShortcut'),
      props: {
        handleTextInput: (view, from, to, text) => {
          if (text !== '-' || from !== to) return false;
          const typed = view.state.tr.insertText(text, from, to);
          const tr = dividerShortcut(view.state.apply(typed));
          if (!tr) return false;
          // The dash first, then the divider as its own undo step: Ctrl+Z gives back `---`.
          view.dispatch(typed);
          view.dispatch(closeHistory(dividerShortcut(view.state)!).scrollIntoView());
          return true;
        },
      },
    }),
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
