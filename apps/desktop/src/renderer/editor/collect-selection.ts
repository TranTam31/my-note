// What Ctrl+Shift+C collects (ARCHITECTURE.md §14.6, PLAN.md P15.5): the text selection inside
// one block's text (a paragraph, a list item, a table cell…), at most 200 characters on one line,
// with the sentence around it cut from that text. Code and equations are not collected.
import { sentenceAround, TERM_PHRASE_MAX, termKey } from '@mynote/model';
import type { Node as PMNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import type { CollectSelection } from './saving/open-editors';

/** Block content types whose text is not collected. */
const NOT_COLLECTED = new Set(['codeBlock', 'equation', 'inlineEquation']);

/** A leaf's text in a block's text: a line break for a hard break, a mention's own leaf text. */
function leafText(node: PMNode): string {
  if (node.type.name === 'hardBreak') return '\n';
  const own = node.type.spec.leafText;
  return own ? own(node) : '';
}

const textOf = (parent: PMNode, from: number, to: number) =>
  parent.textBetween(from, to, undefined, leafText);

/** Reads what would be collected from the editor's selection, or why nothing can be. */
export function collectSelection(state: EditorState): CollectSelection {
  const { selection } = state;
  if (selection.empty) return { ok: false, reason: 'Select a word or phrase to collect.' };
  const { $from, $to } = selection;
  const parent = $from.parent;
  if (parent !== $to.parent || $from.start() !== $to.start() || !parent.isTextblock) {
    return { ok: false, reason: 'Select text inside one block to collect it.' };
  }
  if (NOT_COLLECTED.has(parent.type.name)) {
    return { ok: false, reason: 'Code and equations are not collected.' };
  }
  let blockId: string | null = null;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name === 'blockContainer' && typeof node.attrs.id === 'string') {
      blockId = node.attrs.id;
      break;
    }
  }
  if (!blockId) return { ok: false, reason: 'Select text inside one block to collect it.' };
  const text = textOf(parent, 0, parent.content.size);
  let start = textOf(parent, 0, $from.parentOffset).length;
  let end = start + textOf(parent, $from.parentOffset, $to.parentOffset).length;
  // Spaces selected around the words are left out.
  while (start < end && /\s/u.test(text[start]!)) start += 1;
  while (end > start && /\s/u.test(text[end - 1]!)) end -= 1;
  const phrase = text.slice(start, end);
  if (!termKey(phrase)) return { ok: false, reason: 'Select words to collect, not only marks.' };
  if (phrase.includes('\n')) return { ok: false, reason: 'Select a phrase within one line.' };
  if (phrase.length > TERM_PHRASE_MAX) {
    return { ok: false, reason: `Select at most ${TERM_PHRASE_MAX} characters to collect.` };
  }
  const around = sentenceAround(text, start, end);
  return {
    ok: true,
    target: { phrase, ...around, blockId, from: selection.from, to: selection.to },
  };
}
