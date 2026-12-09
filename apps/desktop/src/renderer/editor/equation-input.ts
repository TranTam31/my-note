// Making equations as in Notion (PLAN.md P11.5). Ctrl+Shift+E turns the selected text into an
// inline equation (or starts an empty one), and typing `$$x^2$$` in text makes one. The caret
// ends inside the new equation's source, which opens its popup (BlockNote's
// `SourceInlineContentWithPreviewExtension`); for a typed one it ends after it. The slash menu's
// block equation opens its popup at once.
import { createExtension } from '@blocknote/core';
import { closeHistory } from 'prosemirror-history';
import type { Node as PmNode } from 'prosemirror-model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state';
import type { MyNoteEditor } from './schema';

/** Whether inline equations may go where this text block is: not in code or another equation. */
function takesEquations(parent: PmNode): boolean {
  return (
    parent.inlineContent &&
    !parent.type.spec.code &&
    parent.type.name !== 'equation' &&
    parent.type.name !== 'inlineEquation'
  );
}

/**
 * The selection (or nothing) replaced by an inline equation holding its text, with the caret at
 * the end of the source. Null where an equation cannot go (code, a selection across blocks).
 */
export function inlineEquationFromSelection(state: EditorState): Transaction | null {
  const type = state.schema.nodes.inlineEquation;
  const { $from, $to } = state.selection;
  if (!type || !$from.sameParent($to) || !takesEquations($from.parent)) return null;
  // The source is plain text: mentions and other inline nodes in the selection are left out.
  const text = state.doc.textBetween($from.pos, $to.pos, '', '').replace(/\n/g, ' ');
  const node = type.create({}, text ? state.schema.text(text) : null);
  const tr = state.tr.replaceWith($from.pos, $to.pos, node);
  return tr.setSelection(TextSelection.create(tr.doc, $from.pos + 1 + text.length));
}

/** After a typed `$`: `$$source$$` just before the caret becomes an inline equation. */
export function equationShortcut(state: EditorState): Transaction | null {
  const type = state.schema.nodes.inlineEquation;
  const { selection } = state;
  if (!type || !selection.empty) return null;
  const { $from } = selection;
  if (!takesEquations($from.parent)) return null;
  if ($from.marks().some((mark) => mark.type.name === 'code')) return null;
  const before = $from.parent.textBetween(
    Math.max(0, $from.parentOffset - 2_000),
    $from.parentOffset,
    undefined,
    '￼',
  );
  const match = /\$\$([^$￼\n]+)\$\$$/.exec(before);
  if (!match || match[1]!.trim() === '') return null;
  const start = $from.pos - match[0].length;
  const source = match[1]!.trim();
  const tr = state.tr.replaceWith(start, $from.pos, type.create({}, state.schema.text(source)));
  return tr.setSelection(TextSelection.create(tr.doc, start + source.length + 2));
}

/** Opens the source popup of the block equation the caret is in (a new one from the menu). */
export function openBlockEquation(editor: MyNoteEditor): void {
  const { block } = editor.getTextCursorPosition();
  if (block.type !== 'equation') return;
  const extension = editor.getExtension('sourceBlockWithPreview') as
    { store: { setState(update: (state: object) => object): void } } | undefined;
  editor.setTextCursorPosition(block.id, 'end');
  extension?.store.setState((state) => ({ ...state, popupOpen: block.id }));
  editor.focus();
}

export const equationInputExtension = createExtension({
  key: 'mynoteEquationInput',
  keyboardShortcuts: {
    'Mod-Shift-e': ({ editor }) => {
      const view = editor.prosemirrorView;
      const tr = inlineEquationFromSelection(view.state);
      if (!tr) return false;
      view.dispatch(tr.scrollIntoView());
      return true;
    },
  },
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteEquationShortcut'),
      props: {
        handleTextInput: (view, from, to, text) => {
          if (text !== '$' || from !== to) return false;
          const typed = view.state.tr.insertText(text, from, to);
          if (!equationShortcut(view.state.apply(typed))) return false;
          // The `$` first, then the equation as its own undo step: Ctrl+Z gives back `$$x$$`.
          view.dispatch(typed);
          view.dispatch(closeHistory(equationShortcut(view.state)!).scrollIntoView());
          return true;
        },
      },
    }),
  ],
});
