// A locked page's editor (ARCHITECTURE.md §6.3): no change to the document applies while the page
// is locked, store patches (outside undo history) still do, and the selection still moves, so text
// can be selected, copied and collected.
import { Schema } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { pageLockPlugin } from '../../../apps/desktop/src/renderer/editor/page-lock';

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'text*' },
    text: {},
  },
});

function stateWith(locked: { value: boolean }): EditorState {
  return EditorState.create({
    doc: schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Hello world')])]),
    plugins: [pageLockPlugin(() => locked.value)],
  });
}

describe('page lock', () => {
  it('refuses changes to the document while locked, and takes them once unlocked', () => {
    const locked = { value: true };
    const state = stateWith(locked);
    const typed = state.apply(state.tr.insertText('!', 12));
    expect(typed.doc.textContent).toBe('Hello world');
    // Undo, a menu or a key BlockNote handles all arrive as transactions: refused alike.
    expect(state.applyTransaction(state.tr.delete(1, 6)).transactions).toEqual([]);

    locked.value = false;
    expect(state.apply(state.tr.insertText('!', 12)).doc.textContent).toBe('Hello world!');
  });

  it('lets store patches and selection changes through', () => {
    const state = stateWith({ value: true });
    const patched = state.apply(state.tr.insertText(' again', 12).setMeta('addToHistory', false));
    expect(patched.doc.textContent).toBe('Hello world again');

    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 6)));
    expect(selected.selection.from).toBe(1);
    expect(selected.selection.to).toBe(6);
  });

  it('makes the view read-only while locked', () => {
    const locked = { value: true };
    const plugin = pageLockPlugin(() => locked.value);
    const editable = plugin.props.editable as (this: unknown, state: EditorState) => boolean;
    expect(editable.call(plugin, stateWith(locked))).toBe(false);
    locked.value = false;
    expect(editable.call(plugin, stateWith(locked))).toBe(true);
  });
});
