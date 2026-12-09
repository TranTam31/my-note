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

/**
 * After a typed `$`: `$$source$$` just before the caret becomes an inline equation. As in Notion,
 * the text between may carry marks, inline code included (TeX copied from elsewhere, or imported
 * as code before inline equations existed, PLAN.md P11.10): the source is its plain text.
 */
export function equationShortcut(state: EditorState): Transaction | null {
  const type = state.schema.nodes.inlineEquation;
  const { selection } = state;
  if (!type || !selection.empty) return null;
  const { $from } = selection;
  if (!takesEquations($from.parent)) return null;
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

/** Where an open source's text is drawn: BlockNote's popup under its equation. */
const OPEN_SOURCE = '.bn-preview-with-source-popup[data-open="true"] .bn-source-block-popup pre';

/** Selects the whole source the caret is in (an equation that has just opened), as Notion does. */
export function selectWholeSource(state: EditorState): Transaction | null {
  const { $from } = state.selection;
  const name = $from.parent.type.name;
  if (name !== 'equation' && name !== 'inlineEquation') return null;
  if ($from.start() === $from.end()) return null;
  return state.tr.setSelection(TextSelection.create(state.doc, $from.start(), $from.end()));
}

/** A BlockNote extension store (TanStack): block popups by ID, inline ones by position. */
interface PopupStore<S> {
  state: S;
  subscribe(listener: () => void): (() => void) | { unsubscribe(): void };
}

function watch<S>(store: PopupStore<S> | undefined, signal: AbortSignal, listener: () => void) {
  const stop = store?.subscribe(listener);
  signal.addEventListener('abort', () => {
    if (typeof stop === 'function') stop();
    else stop?.unsubscribe();
  });
}

export const equationInputExtension = createExtension(({ editor }) => ({
  key: 'mynoteEquationInput',
  // Opening a source by clicking its equation (or Enter on a block equation) selects all of it,
  // so a paste or typing replaces it at once; a second click places the caret. The selection is
  // made in a microtask, right after BlockNote has put the caret in the source: a timer would
  // run after keys already typed (Chromium runs input before timers).
  mount: ({ dom, signal }) => {
    const selectAll = () =>
      queueMicrotask(() => {
        const view = editor.prosemirrorView;
        const tr = view && selectWholeSource(view.state);
        if (tr) view.dispatch(tr);
      });

    // Block equations open through BlockNote's store (a click on the drawing, or Enter).
    const blocks = (
      editor.getExtension('sourceBlockWithPreview') as
        { store?: PopupStore<{ popupOpen?: string }> } | undefined
    )?.store;
    let open = blocks?.state.popupOpen;
    watch(blocks, signal, () => {
      const next = blocks!.state.popupOpen;
      // A new, empty equation (the slash menu) keeps its caret: typing has already started.
      const content = next === undefined ? undefined : editor.getBlock(next)?.content;
      if (next !== undefined && next !== open && Array.isArray(content) && content.length > 0) {
        selectAll();
      }
      open = next;
    });

    // Inline equations open when the caret enters them; only a click on the drawing selects all
    // (arrowing into one keeps the caret where it came in).
    // The flag is set while a click on a drawing is dispatched; BlockNote's handler for it then
    // opens the source through the store.
    let clicked = false;
    dom.addEventListener(
      'click',
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        // The press has usually put the caret inside already; the click opens it for good.
        clicked = target?.closest('.bn-inline-content-section .bn-preview-container') != null;
      },
      { capture: true, signal },
    );
    const inline = (
      editor.getExtension('sourceInlineContentWithPreview') as
        { store?: PopupStore<{ selected?: number }> } | undefined
    )?.store;
    watch(inline, signal, () => {
      if (clicked && inline!.state.selected !== undefined) {
        clicked = false;
        selectAll();
      }
    });
  },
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
        handleDOMEvents: {
          // BlockNote draws an open source below its equation, outside the equation's own box.
          // ProseMirror places the caret itself on a press, and reads a point outside a block's
          // box as "after the block", so every click in the source put the caret at its end. A
          // press there gets the browser's own caret instead, which ProseMirror then reads back.
          mousedown: (_view, event) =>
            event.button === 0 &&
            event.target instanceof Element &&
            event.target.closest(OPEN_SOURCE) !== null,
        },
      },
    }),
  ],
}));
