// Find in page (PLAN.md P13.5): where a query occurs in a text, with MyNote's rules for case and
// accents, without overlaps.
import { describe, expect, it } from 'vitest';
import { findInText, parseFindQuery } from '../../../apps/desktop/src/renderer/ui/find/match';

const find = (text: string, query: string) => findInText(text, parseFindQuery(query));
const found = (text: string, query: string) =>
  find(text, query).map(([start, end]) => text.slice(start, end));

describe('findInText', () => {
  it('finds a query anywhere, case ignored', () => {
    expect(found('Notes and NOTEBOOKS; denoted', 'note')).toEqual(['Note', 'NOTE', 'note']);
    expect(find('abc abc', 'bc')).toEqual([
      [1, 3],
      [5, 7],
    ]);
  });

  it('matches any accents for a word typed without them', () => {
    expect(found('Tiếng Việt, tieng viet, TIẾNG', 'tieng')).toEqual(['Tiếng', 'tieng', 'TIẾNG']);
    expect(found('Đà Nẵng và đà', 'da')).toEqual(['Đà', 'đà']);
  });

  it('matches accents exactly for a word typed with them', () => {
    expect(found('Tiếng tiêng tieng Tiếng', 'tiếng')).toEqual(['Tiếng', 'Tiếng']);
    expect(found('Đà da đa', 'đà')).toEqual(['Đà']);
    // Per word: here "viet" is folded and "tiếng" exact.
    expect(found('tiếng Việt / tieng Viet / tiếng viet', 'tiếng viet')).toEqual([
      'tiếng Việt',
      'tiếng viet',
    ]);
  });

  it('matches spaces as any whitespace, and the query trimmed', () => {
    expect(found('two words\u00a0here, two\nwords', '  two   words ')).toEqual([
      'two words',
      'two\nwords',
    ]);
    expect(found('a b', 'a b')).toEqual(['a b']);
    expect(found('a\nb', 'a b')).toEqual(['a\nb']);
  });

  it('never overlaps', () => {
    expect(find('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(find('aaa', 'aa')).toEqual([[0, 2]]);
  });

  it('takes decomposed letters as one character, with ranges in the text as given', () => {
    const text = 'Việt ok';
    expect(found(text, 'viet')).toEqual(['Việt']);
    expect(found(text, 'việt')).toEqual(['Việt']);
    expect(find('😀 note', 'note')).toEqual([[3, 7]]);
  });

  it('finds nothing for an empty query or text', () => {
    expect(parseFindQuery('   ')).toEqual([]);
    expect(find('text', '')).toEqual([]);
    expect(find('', 'a')).toEqual([]);
    expect(find('short', 'longer than the text')).toEqual([]);
  });
});
