// What Ctrl+Shift+C reads from the editor (ARCHITECTURE.md §14.6, PLAN.md P15.5): the selection
// inside one block's text, its sentence and offsets, and the refusals. A small schema shaped like
// BlockNote's (blockGroup > blockContainer[id] > content) stands in for the editor.
import { Schema, type Node as PMNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { collectSelection } from '../../../apps/desktop/src/renderer/editor/collect-selection';

const schema = new Schema({
  nodes: {
    doc: { content: 'blockGroup' },
    blockGroup: { content: 'blockContainer+' },
    blockContainer: { content: 'blockContent blockGroup?', attrs: { id: { default: null } } },
    paragraph: { group: 'blockContent', content: 'inline*' },
    codeBlock: { group: 'blockContent', content: 'text*', code: true },
    table: { group: 'blockContent', content: 'tableRow+' },
    tableRow: { content: 'tableCell+' },
    tableCell: { content: 'tableParagraph' },
    tableParagraph: { content: 'inline*' },
    text: { group: 'inline' },
    hardBreak: { group: 'inline', inline: true },
    mention: { group: 'inline', inline: true, atom: true, leafText: () => 'Sleep notes' },
  },
});

const t = (text: string) => schema.text(text);
const block = (id: string, content: PMNode) => schema.node('blockContainer', { id }, [content]);
const paragraph = (...inline: PMNode[]) => schema.node('paragraph', null, inline);

function stateWith(blocks: PMNode[]): EditorState {
  return EditorState.create({
    doc: schema.node('doc', null, [schema.node('blockGroup', null, blocks)]),
  });
}

/** Selects the first occurrence of `text` in the document (within one text node). */
function select(state: EditorState, text: string, nth = 0): EditorState {
  let found = -1;
  let seen = 0;
  state.doc.descendants((node, pos) => {
    if (found !== -1 || !node.isText) return;
    const at = node.text!.indexOf(text);
    if (at !== -1 && seen++ === nth) found = pos + at;
  });
  if (found === -1) throw new Error(`"${text}" not found`);
  return state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, found, found + text.length)),
  );
}

describe('collectSelection', () => {
  it('reads the phrase, its sentence and the block it is in', () => {
    const state = stateWith([
      block('a', paragraph(t('I go to the gym. I work out three times a week. Then I rest.'))),
    ]);
    const read = collectSelection(select(state, 'work out'));
    expect(read).toMatchObject({
      ok: true,
      target: {
        phrase: 'work out',
        sentence: 'I work out three times a week.',
        start: 2,
        end: 10,
        blockId: 'a',
      },
    });
  });

  it('leaves out spaces selected around the words, and counts hard breaks and mentions', () => {
    const state = stateWith([
      block(
        'a',
        paragraph(
          t('See '),
          schema.node('mention'),
          t(' first.'),
          schema.node('hardBreak'),
          t('Then wind down slowly'),
        ),
      ),
    ]);
    const read = collectSelection(select(state, ' wind down '));
    expect(read).toMatchObject({
      ok: true,
      target: { phrase: 'wind down', sentence: 'Then wind down slowly', start: 5, end: 14 },
    });
    if (!read.ok) return;
    // The ProseMirror selection is kept whole, to be put back.
    expect(read.target.to - read.target.from).toBe(' wind down '.length);
  });

  it('takes a table cell’s text, under the table block', () => {
    const cell = (text: string) =>
      schema.node('tableCell', null, [schema.node('tableParagraph', null, [t(text)])]);
    const table = schema.node('table', null, [
      schema.node('tableRow', null, [cell('hit the gym'), cell('đi tập gym')]),
    ]);
    const read = collectSelection(select(stateWith([block('tbl', table)]), 'the gym'));
    expect(read).toMatchObject({
      ok: true,
      target: { phrase: 'the gym', sentence: 'hit the gym', blockId: 'tbl' },
    });
  });

  it('refuses an empty selection, two blocks, code, marks only, line breaks and long text', () => {
    const long = 'word '.repeat(50);
    const state = stateWith([
      block('a', paragraph(t('First block'))),
      block('b', paragraph(t('Second block'))),
      block('c', schema.node('codeBlock', null, [t('const x = 1;')])),
      block('d', paragraph(t('Wait ... here'))),
      block('e', paragraph(t('one'), schema.node('hardBreak'), t('two'))),
      block('f', paragraph(t(long))),
    ]);
    const reason = (s: EditorState) => {
      const read = collectSelection(s);
      return read.ok ? null : read.reason;
    };
    expect(reason(state)).toMatch(/Select a word/);
    const across = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 3, state.doc.content.size - 3)),
    );
    expect(reason(across)).toMatch(/one block/);
    expect(reason(select(state, 'const'))).toMatch(/Code/);
    expect(reason(select(state, '...'))).toMatch(/not only marks/);
    let from = -1;
    let to = -1;
    state.doc.descendants((node, pos) => {
      if (node.isText && node.text === 'one') from = pos + 1;
      if (node.isText && node.text === 'two') to = pos + 2;
    });
    expect(
      reason(state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)))),
    ).toMatch(/one line/);
    expect(reason(select(state, long.trim()))).toMatch(/at most 200/);
  });
});
