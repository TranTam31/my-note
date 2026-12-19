// Ctrl+Shift+H applies the last text or highlight colour used, as in Notion ("cmd/ctrl + shift + H:
// apply the last text or highlight color you used", notion.com/help/keyboard-shortcuts). The
// colour is remembered from any colour mark added or removed in an editor (BlockNote's formatting
// toolbar), for every editor while the app runs; before any is used, the key highlights in yellow.
import { createExtension } from '@blocknote/core';
import { Plugin, PluginKey } from 'prosemirror-state';

const COLOR_MARKS = new Set(['textColor', 'backgroundColor']);

/** The last colour used: a mark to add (its type and attributes), or a colour type taken off. */
type LastColor =
  { kind: 'add'; type: string; attrs: Record<string, unknown> } | { kind: 'remove'; type: string };

let last: LastColor | null = null;

/** BlockNote's yellow highlight, the first time. */
const FIRST: LastColor = { kind: 'add', type: 'backgroundColor', attrs: { stringValue: 'yellow' } };

export const highlightShortcutExtension = createExtension(() => ({
  key: 'mynoteHighlightShortcut',
  keyboardShortcuts: {
    'Mod-Shift-h': ({ editor }) => {
      const view = editor.prosemirrorView;
      const { from, to, empty } = view.state.selection;
      if (empty) return false;
      const color = last ?? FIRST;
      const type = view.state.schema.marks[color.type];
      if (!type) return false;
      const tr =
        color.kind === 'add'
          ? view.state.tr.addMark(from, to, type.create(color.attrs))
          : view.state.tr.removeMark(from, to, type);
      view.dispatch(tr);
      return true;
    },
  },
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteLastColor'),
      appendTransaction: (transactions) => {
        for (const tr of transactions) {
          for (const step of tr.steps) {
            const json = step.toJSON() as {
              stepType?: string;
              mark?: { type: string; attrs?: Record<string, unknown> };
            };
            if (!json.mark || !COLOR_MARKS.has(json.mark.type)) continue;
            if (json.stepType === 'addMark') {
              last = { kind: 'add', type: json.mark.type, attrs: { ...json.mark.attrs } };
            } else if (json.stepType === 'removeMark') {
              last = { kind: 'remove', type: json.mark.type };
            }
          }
        }
        return null;
      },
    }),
  ],
}));
