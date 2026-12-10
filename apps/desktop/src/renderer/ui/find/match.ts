// Find in page (PLAN.md P13.5, P13.5b): where a query occurs in a text, as Chrome's find does
// (anywhere, not only at word starts; spaces included), with MyNote's search rules for letters
// (packages/model/src/search.ts): case never matters unless `matchCase`; the marks typed must be
// there and the ones not typed are free, unless `matchAccents` asks for every mark; `wholeWord`
// needs a word boundary at each end. Matches do not overlap. Pure, so it is unit-tested.
import {
  isWordLetter,
  sameLetter,
  textLetters,
  type Letter,
  type MatchOptions,
} from '@mynote/model';

/** A match in a text, end exclusive, in UTF-16 units of the text as given. */
export type FindRange = [start: number, end: number];

/** Queries longer than this are cut. */
const MAX_QUERY = 256;
const SPACE = /^\s$/u;

export interface FindQuery {
  letters: Letter[];
  options: MatchOptions;
}

/** The query's letters, trimmed and with whitespace runs collapsed; empty when it holds nothing. */
export function parseFindQuery(query: string, options: MatchOptions = {}): FindQuery {
  const text = query.normalize('NFC').trim().replace(/\s+/gu, ' ').slice(0, MAX_QUERY);
  return { letters: textLetters(text), options };
}

const isSpace = (letter: Letter) => SPACE.test(letter.base);

function same(text: Letter, query: Letter, options: MatchOptions): boolean {
  if (isSpace(query)) return isSpace(text);
  return sameLetter(text, query, options);
}

/** Every place `query` occurs in `text`, first to last, without overlaps. */
export function findInText(text: string, query: FindQuery): FindRange[] {
  const wanted = query.letters;
  const { options } = query;
  if (wanted.length === 0 || text.length === 0) return [];
  const letters = textLetters(text);
  const out: FindRange[] = [];
  // Whole word: a boundary where the query starts or ends with a word letter.
  const startsWord = options.wholeWord === true && isWordLetter(wanted[0]!);
  const endsWord = options.wholeWord === true && isWordLetter(wanted[wanted.length - 1]!);
  for (let i = 0; i + wanted.length <= letters.length;) {
    let j = 0;
    while (j < wanted.length && same(letters[i + j]!, wanted[j]!, options)) j += 1;
    const before = letters[i - 1];
    const after = letters[i + wanted.length];
    if (
      j === wanted.length &&
      !(startsWord && before && isWordLetter(before)) &&
      !(endsWord && after && isWordLetter(after))
    ) {
      out.push([letters[i]!.start, letters[i + wanted.length - 1]!.end]);
      i += wanted.length;
    } else {
      i += 1;
    }
  }
  return out;
}
