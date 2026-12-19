// English study in the model (ARCHITECTURE.md §14.6): the key a phrase is found by, where the
// study's types may sit, and a term's meaning in its search text.
import {
  allowsChild,
  blockSearchText,
  blockTypes,
  termKey,
  type AnyBlockTypeDefinition,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const def = (type: string): AnyBlockTypeDefinition => blockTypes.get(type)!;

describe('termKey', () => {
  it('folds case, spaces and outer punctuation, and nothing else', () => {
    expect(termKey('Out of sight, out of mind.')).toBe('out of sight, out of mind');
    expect(termKey('  out of sight,\n  out of mind  ')).toBe('out of sight, out of mind');
    expect(termKey('“sleep in”')).toBe('sleep in');
    expect(termKey('(to) look up to…')).toBe('to) look up to');
    expect(termKey("Don't")).toBe("don't");
    expect(termKey('well-being')).toBe('well-being');
    expect(termKey('...!?')).toBe('');
  });

  it('is the same for composed and decomposed Vietnamese', () => {
    expect(termKey('Xa mặt cách lòng')).toBe(termKey('Xa ma\u0306\u0323t ca\u0301ch lo\u0300ng'));
  });
});

describe('containment', () => {
  it('puts the study under the root only, the vocabulary in the study, terms in the vocabulary', () => {
    expect(allowsChild(def('workspace'), def('study'))).toBe(true);
    expect(allowsChild(def('page'), def('study'))).toBe(false);
    expect(allowsChild(def('study'), def('vocabulary'))).toBe(true);
    expect(allowsChild(def('page'), def('vocabulary'))).toBe(false);
    expect(allowsChild(def('vocabulary'), def('term'))).toBe(true);
    expect(allowsChild(def('study'), def('term'))).toBe(false);
    expect(allowsChild(def('page'), def('term'))).toBe(false);
  });

  it('holds pages and databases in the study, nothing but terms in the vocabulary', () => {
    for (const child of ['page', 'database', 'paragraph', 'columnList']) {
      expect(allowsChild(def('study'), def(child))).toBe(true);
      expect(allowsChild(def('vocabulary'), def(child))).toBe(false);
    }
  });

  it('keeps pages and databases out of a term, and ordinary blocks in it', () => {
    expect(allowsChild(def('term'), def('page'))).toBe(false);
    expect(allowsChild(def('term'), def('database'))).toBe(false);
    for (const child of ['paragraph', 'bulletListItem', 'table', 'columnList', 'image']) {
      expect(allowsChild(def('term'), def(child))).toBe(true);
    }
  });

  it('opens the study and a term in their own editors, and the vocabulary in none', () => {
    expect(blockTypes.separateBodyTypes).toEqual(expect.arrayContaining(['study', 'term']));
    expect(blockTypes.hiddenTypes).toEqual(['vocabulary']);
    expect(def('study').isPage).toBe(true);
    expect(def('term').isPage).toBeFalsy();
  });
});

describe('a term in search', () => {
  it('is found by its meaning, kept after the phrase', () => {
    const term = def('term');
    const props = { phrase: 'Sleep in', key: 'sleep in', meaning: 'Ngủ nướng', contexts: [] };
    expect(term.text({ props, content: null })).toBe('Sleep in');
    expect(term.searchTerms!({ props, content: null })).toEqual(['Ngủ nướng']);
    // Folded by the index's tokenizer, not here: the text keeps its case and marks.
    expect(blockSearchText('Sleep in', null, ['Ngủ nướng'])).toBe('Sleep in\nNgủ nướng');
    expect(blockSearchText('Sleep in', null)).toBe('Sleep in');
  });
});
