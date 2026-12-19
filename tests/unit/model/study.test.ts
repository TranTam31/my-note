// English study in the model (ARCHITECTURE.md §14.6): the key a phrase is found by, where the
// study's types may sit, and a term's meaning in its search text.
import {
  allowsChild,
  blockSearchText,
  blockTypes,
  sentenceAround,
  termKey,
  TERM_SENTENCE_MAX,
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

/** The sentence around the first occurrence of `phrase` in `text`, with the phrase marked. */
function around(text: string, phrase: string, from = 0): string {
  const start = text.indexOf(phrase, from);
  if (start === -1) throw new Error(`"${phrase}" is not in the text`);
  const r = sentenceAround(text, start, start + phrase.length);
  expect(r.sentence.slice(r.start, r.end)).toBe(phrase);
  return `${r.sentence.slice(0, r.start)}[${phrase}]${r.sentence.slice(r.end)}`;
}

describe('sentenceAround', () => {
  it('cuts the sentence at full stops, ! and ?', () => {
    const text = 'I go to the gym. I work out three times a week! Do you? Not really.';
    expect(around(text, 'work out')).toBe('I [work out] three times a week!');
    expect(around(text, 'Do you')).toBe('[Do you]?');
    expect(around(text, 'really')).toBe('Not [really].');
    expect(around(text, 'gym')).toBe('I go to the [gym].');
  });

  it('keeps decimals, abbreviations and initials inside', () => {
    expect(around('It costs 3.5 dollars. Next one.', 'dollars')).toBe('It costs 3.5 [dollars].');
    expect(around('Try a sport, e.g. tennis, to stay fit. Then rest.', 'stay fit')).toBe(
      'Try a sport, e.g. tennis, to [stay fit].',
    );
    expect(around('Mr. Smith called Dr. Jones yesterday. Bye.', 'called')).toBe(
      'Mr. Smith [called] Dr. Jones yesterday.',
    );
    expect(around('Books by J. K. Rowling sell well. Yes.', 'sell well')).toBe(
      'Books by J. K. Rowling [sell well].',
    );
    expect(around('We met on Jan. 5 at noon. Then.', 'at noon')).toBe(
      'We met on Jan. 5 [at noon].',
    );
    expect(around('Visit example.com today. Go.', 'today')).toBe('Visit example.com [today].');
  });

  it('ends a sentence at an abbreviation that is not a title before a capital', () => {
    expect(around('I bought apples, pears, etc. Then I went home.', 'went home')).toBe(
      'Then I [went home].',
    );
  });

  it('keeps closing quotes and repeated marks with their sentence', () => {
    expect(around('She said, "Out of sight, out of mind." I agreed.', 'out of mind')).toBe(
      'She said, "Out of sight, [out of mind]."',
    );
    expect(around('“Really?!” he asked. Fine.', 'Really')).toBe('“[Really]?!”');
    expect(around('He left (finally.) We stayed.', 'stayed')).toBe('We [stayed].');
  });

  it('ends at an ellipsis unless the sentence goes on in lower case', () => {
    expect(around('Well… maybe later. Okay.', 'maybe')).toBe('Well… [maybe] later.');
    expect(around('I waited… Nobody came.', 'Nobody')).toBe('[Nobody] came.');
    expect(around('I waited... Nobody came.', 'came')).toBe('Nobody [came].');
  });

  it('ends at line breaks', () => {
    expect(around('First line without a stop\nsleep in on Sundays\nlast', 'sleep in')).toBe(
      '[sleep in] on Sundays',
    );
  });

  it('takes a whole table cell or line without any terminator', () => {
    expect(around('hit the gym', 'gym')).toBe('hit the [gym]');
    expect(around('  keep in shape  ', 'in shape')).toBe('keep [in shape]');
  });

  it('ignores a terminator inside the phrase', () => {
    expect(around('Out of sight. Out of mind. The end.', 'sight. Out')).toBe(
      'Out of [sight. Out] of mind.',
    );
    expect(around('Out of sight, out of mind. Yes.', 'out of mind.')).toBe(
      'Out of sight, [out of mind.]',
    );
  });

  it('cuts a very long sentence around the phrase at word boundaries', () => {
    const words = Array.from({ length: 1_000 }, (_, i) => `w${i}`).join(' ');
    const text = `${words} target phrase ${words}.`;
    const start = text.indexOf('target phrase');
    const r = sentenceAround(text, start, start + 'target phrase'.length);
    expect(r.sentence.length).toBeLessThanOrEqual(TERM_SENTENCE_MAX);
    expect(r.sentence.length).toBeGreaterThan(TERM_SENTENCE_MAX - 20);
    expect(r.sentence.slice(r.start, r.end)).toBe('target phrase');
    expect(r.sentence).toMatch(/^w\d+ /);
    expect(r.sentence).toMatch(/ w\d+$/);
  });

  it('refuses a phrase outside the text', () => {
    expect(() => sentenceAround('abc', 2, 2)).toThrow(RangeError);
    expect(() => sentenceAround('abc', 1, 5)).toThrow(RangeError);
  });
});
