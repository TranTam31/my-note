// Spellcheck of the text already on a page (PLAN.md P13.6, ARCHITECTURE.md §9.4). Chromium checks
// text that was there before typing only after a click the page lets through: it then checks the
// whole editable root while idle. ProseMirror (1.44) handles mouse presses itself, cancelling
// `mousedown` and placing the caret by script, and nothing a page can do from script starts that
// check (toggling `spellcheck`, focus, edits and selection commands were all tried). So the press
// that brings the focus into an editor is left to the browser when it is a plain click in text: the
// caret lands where Chromium puts it, ProseMirror reads it as it reads any selection change, and
// Chromium checks the page. Presses ProseMirror must see stay with it: links and inline nodes
// (their click handlers run from its mouse handling), tables (cell selection), modifier and
// double clicks, and presses while the editor already has the focus, except the first one on an
// editor (MyNote may have focused it from script, as when a page opens).
import { createExtension } from '@blocknote/core';
import { Plugin, PluginKey, TextSelection } from 'prosemirror-state';

/** What the decision reads of ProseMirror's view. */
interface ViewLike {
  dom: Element;
  hasFocus(): boolean;
  editable: boolean;
  state: { selection: unknown };
}

/** Editors that have had a press left to the browser. */
const pressed = new WeakSet<Element>();

/** Whether this press may be left to the browser. */
export function leaveToBrowser(view: ViewLike, event: MouseEvent): boolean {
  if ((view.hasFocus() && pressed.has(view.dom)) || !view.editable) return false;
  if (event.button !== 0 || event.detail > 1) return false;
  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
  if (!(view.state.selection instanceof TextSelection)) return false;
  const target = event.target instanceof Element ? event.target : null;
  if (!target?.closest('.bn-inline-content')) return false;
  if (target.closest('a, table, [contenteditable="false"], [data-inline-content-type]'))
    return false;
  pressed.add(view.dom);
  return true;
}

export const spellcheckClickExtension = createExtension({
  key: 'mynoteSpellcheckClick',
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteSpellcheckClick'),
      props: {
        handleDOMEvents: {
          mousedown: (view, event) => leaveToBrowser(view, event),
        },
      },
    }),
  ],
});
