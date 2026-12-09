// Code blocks as Notion edits them (PLAN.md P11.3, ARCHITECTURE.md §7.4):
// - Every code block's language is one the editor knows. BlockNote throws, and the page cannot be
//   shown, when a block names a language its picker lacks; a paste of ```js stored "js". Any
//   block a transaction touches is moved to the known id in the same transaction.
// - A new empty code block starts in the language last picked.
// - Typing ``` at the start of a line makes a code block at once (BlockNote waits for a space);
//   the rest of the line becomes its code, and undo gives back the backticks.
// - Tab and Shift+Tab indent and outdent every selected line, Ctrl+A selects the code only, and
//   ArrowDown on the last line of the page's last block leaves it for a new line.
import { createExtension } from '@blocknote/core';
import { codeLanguageId, isCodeLanguageId } from '@mynote/model';
import { closeHistory } from 'prosemirror-history';
import type { Node as PmNode } from 'prosemirror-model';
import {
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from 'prosemirror-state';
import { lastCodeLanguage } from './code-language-memory';

const CODE = 'codeBlock';
const INDENT = '  ';

/** Ranges of the final document that the transactions changed (attribute steps included). */
function changedRanges(transactions: readonly Transaction[]): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  const toFinal = (pos: number, assoc: number, t: number, rest: Transaction['mapping']) => {
    let mapped = rest.map(pos, assoc);
    for (const later of transactions.slice(t + 1)) mapped = later.mapping.map(mapped, assoc);
    return mapped;
  };
  transactions.forEach((tr, t) => {
    tr.steps.forEach((step, i) => {
      const rest = tr.mapping.slice(i + 1);
      const json = step.toJSON() as { stepType?: string; pos?: number };
      if (json.stepType === 'attr' && typeof json.pos === 'number') {
        const pos = toFinal(json.pos, 1, t, rest);
        ranges.push({ from: pos, to: pos + 1 });
      }
      tr.mapping.maps[i]!.forEach((_oldFrom, _oldTo, from, to) => {
        ranges.push({ from: toFinal(from, -1, t, rest), to: toFinal(to, 1, t, rest) });
      });
    });
  });
  return ranges;
}

/** Whether `doc` holds a code block in the block container with this id. */
function hadCodeBlock(doc: PmNode, id: unknown): boolean {
  let found = false;
  doc.descendants((node) => {
    if (found) return false;
    if (node.type.name === 'blockContainer' && node.attrs.id === id) {
      found = node.firstChild?.type.name === CODE;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * The fixes for code blocks the transactions touched: unknown languages to known ids, and a new
 * empty block (typed, not undone, pasted or patched in) to the last language picked.
 */
export function codeLanguageFixes(
  transactions: readonly Transaction[],
  old: EditorState,
  state: EditorState,
  last: string,
): Transaction | null {
  const typed = transactions.some(
    (tr) =>
      tr.docChanged &&
      tr.getMeta('history$') === undefined &&
      tr.getMeta('addToHistory') !== false &&
      tr.getMeta('uiEvent') !== 'paste',
  );
  const fixes = new Map<number, string>();
  const size = state.doc.content.size;
  for (const { from, to } of changedRanges(transactions)) {
    state.doc.nodesBetween(Math.max(0, from), Math.min(size, Math.max(from, to)), (node, pos) => {
      if (node.type.name !== CODE) return true;
      const language = String(node.attrs.language ?? 'text');
      if (!isCodeLanguageId(language)) {
        fixes.set(pos, codeLanguageId(language));
      } else if (typed && language === 'text' && last !== 'text' && node.content.size === 0) {
        const container = state.doc.resolve(pos).parent;
        if (!hadCodeBlock(old.doc, container.attrs.id)) fixes.set(pos, last);
      }
      return false;
    });
  }
  if (fixes.size === 0) return null;
  const tr = state.tr;
  for (const [pos, language] of fixes) tr.setNodeAttribute(pos, 'language', language);
  return tr;
}

/**
 * The conversion once ``` has just been typed at the start of a text line (caret right after
 * it), or null: the line becomes a code block holding the rest of the line, caret at its start.
 */
export function codeFenceShortcut(state: EditorState, language: string): Transaction | null {
  const { selection, schema } = state;
  if (!selection.empty) return null;
  const $from = selection.$from;
  const content = $from.parent;
  if (!content.inlineContent || content.type.name === CODE) return null;
  if ($from.parentOffset !== 3 || content.textBetween(0, 3) !== '```') return null;
  if ($from.depth < 2 || $from.node($from.depth - 1).type.name !== 'blockContainer') return null;
  const rest = content.textBetween(3, content.content.size, '\n', ' ');
  const code = schema.nodes[CODE]!.create({ language }, rest ? schema.text(rest) : null);
  const start = $from.before();
  const tr = state.tr.replaceWith(start, $from.after(), code);
  return tr.setSelection(TextSelection.create(tr.doc, start + 1));
}

/** The code block holding the whole selection: its node and where its text starts. */
function selectedCode(state: EditorState): { node: PmNode; start: number } | null {
  const { $from, $to } = state.selection;
  if ($from.parent.type.name !== CODE || !$from.sameParent($to)) return null;
  return { node: $from.parent, start: $from.start() };
}

/** Starts (offsets in the code) of the lines the selection touches. */
function touchedLines(text: string, from: number, to: number): number[] {
  const starts: number[] = [];
  let start = text.lastIndexOf('\n', from - 1) + 1;
  for (;;) {
    starts.push(start);
    const next = text.indexOf('\n', start);
    // A selection that ends at the very start of a line does not take that line.
    if (next === -1 || next + 1 >= to) break;
    start = next + 1;
  }
  return starts;
}

/** Indents (or outdents) each line the selection touches, or null when nothing changes. */
export function indentCodeLines(state: EditorState, outdent: boolean): Transaction | null {
  const code = selectedCode(state);
  if (!code) return null;
  const text = code.node.textContent;
  const from = state.selection.from - code.start;
  const to = state.selection.to - code.start;
  const tr = state.tr;
  // From the last line up, so earlier positions stay valid.
  for (const line of touchedLines(text, from, to).reverse()) {
    const at = code.start + line;
    if (!outdent) {
      tr.insertText(INDENT, at);
      continue;
    }
    const lead = /^( {1,2}|\t)/.exec(text.slice(line))?.[0].length ?? 0;
    if (lead > 0) tr.delete(at, at + lead);
  }
  return tr.docChanged ? tr : null;
}

/** The parts of ProseMirror's view the key handler uses. */
interface View {
  state: EditorState;
  dispatch(tr: Transaction): void;
  endOfTextblock(dir: 'down'): boolean;
}

function handleKeyDown(view: View, event: KeyboardEvent): boolean {
  const { state } = view;
  const code = selectedCode(state);
  if (!code) return false;
  const mod = event.ctrlKey || event.metaKey;
  if (event.key === 'Tab' && !mod && !event.altKey) {
    // A caret alone: BlockNote inserts the indent. A selection, or Shift: every touched line.
    if (!event.shiftKey && state.selection.empty) return false;
    const tr = indentCodeLines(state, event.shiftKey);
    if (tr) view.dispatch(tr);
    // Shift+Tab never leaves the code block or unnests it.
    return true;
  }
  if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'a') {
    const end = code.start + code.node.content.size;
    // A second Ctrl+A selects the page, as elsewhere.
    if (state.selection.from === code.start && state.selection.to === end) return false;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, code.start, end)));
    return true;
  }
  if (event.key === 'ArrowDown' && !mod && !event.shiftKey && !event.altKey) {
    if (!state.selection.empty || !view.endOfTextblock('down')) return false;
    const $from = state.selection.$from;
    const after = $from.after($from.depth - 1);
    // Only when nothing follows: otherwise the caret moves to the next block as usual.
    if (Selection.findFrom(state.doc.resolve(after), 1, true)) return false;
    const { schema } = state;
    const tr = state.tr.insert(
      after,
      schema.nodes.blockContainer!.create(null, schema.nodes.paragraph!.create()),
    );
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 2)).scrollIntoView());
    return true;
  }
  return false;
}

export const codeBlockInputExtension = createExtension({
  key: 'mynoteCodeBlockInput',
  // Before BlockNote's code block keys (Tab inserts an indent there, over any selection).
  runsBefore: ['code-block-keyboard-shortcuts'],
  prosemirrorPlugins: [
    new Plugin({
      key: new PluginKey('mynoteCodeBlockInput'),
      props: {
        handleKeyDown,
        handleTextInput: (view, from, to, text) => {
          if (text !== '`' || from !== to) return false;
          const typed = view.state.tr.insertText(text, from, to);
          const language = lastCodeLanguage();
          if (!codeFenceShortcut(view.state.apply(typed), language)) return false;
          // The backtick first, then the code block as its own undo step: Ctrl+Z gives back ```.
          view.dispatch(typed);
          view.dispatch(closeHistory(codeFenceShortcut(view.state, language)!).scrollIntoView());
          return true;
        },
      },
      appendTransaction: (transactions, old, state) =>
        transactions.some((tr) => tr.docChanged)
          ? codeLanguageFixes(transactions, old, state, lastCodeLanguage())
          : null,
    }),
  ],
});
