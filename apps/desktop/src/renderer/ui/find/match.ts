// Find in page (PLAN.md P13.5): where a query occurs in a text, as Chrome's find does (anywhere,
// not only at word starts; spaces included), with MyNote's search rules for case and accents
// (packages/model/src/search.ts): case never matters; a word typed without accents matches any
// accents; a word typed with accents must match them exactly. Matches do not overlap. Pure, so it
// is unit-tested.
import { foldAccents } from '@mynote/model';

/** A match in a text, end exclusive, in UTF-16 units of the text as given. */
export type FindRange = [start: number, end: number];

/** Queries longer than this are cut. */
const MAX_QUERY = 256;
const LETTER = /[\p{L}\p{N}\p{M}]/u;
const MARK = /^\p{M}$/u;
const SPACE = /^\s$/u;

/** One character of a text: a letter with the marks that follow it, lowercased and folded. */
interface Unit {
  start: number;
  end: number;
  lower: string;
  folded: string;
  space: boolean;
}

/** One character of a query; `exact` when its word was typed with accents. */
interface QueryUnit {
  lower: string;
  folded: string;
  exact: boolean;
  space: boolean;
}

function units(text: string): Unit[] {
  const out: Unit[] = [];
  let index = 0;
  for (const char of text) {
    const last = out[out.length - 1];
    if (last && MARK.test(char)) {
      // A combining mark belongs to the letter before it (text typed in decomposed form).
      last.end = index + char.length;
      last.lower = (last.lower + char.toLowerCase()).normalize('NFC');
    } else {
      out.push({
        start: index,
        end: index + char.length,
        lower: char.toLowerCase(),
        folded: '',
        space: SPACE.test(char),
      });
    }
    index += char.length;
  }
  for (const unit of out) unit.folded = foldAccents(unit.lower);
  return out;
}

/** The query's characters, whitespace runs collapsed to one; empty when it holds nothing. */
export function parseFindQuery(query: string): QueryUnit[] {
  const text = query.normalize('NFC').trim().replace(/\s+/gu, ' ').slice(0, MAX_QUERY);
  const chars = units(text);
  // A word (a run of letters) typed with accents matches exactly; other characters always do.
  const exact = chars.map((unit) => !LETTER.test(unit.lower));
  for (let start = 0; start < chars.length;) {
    if (exact[start]) {
      start += 1;
      continue;
    }
    let end = start;
    while (end < chars.length && !exact[end]) end += 1;
    const accented = chars.slice(start, end).some((unit) => unit.folded !== unit.lower);
    for (let i = start; i < end; i += 1) exact[i] = accented;
    start = end;
  }
  return chars.map((unit, i) => ({
    lower: unit.lower,
    folded: unit.folded,
    exact: exact[i]!,
    space: unit.space,
  }));
}

function same(text: Unit, query: QueryUnit): boolean {
  if (query.space) return text.space;
  return query.exact ? text.lower === query.lower : text.folded === query.folded;
}

/** Every place `query` occurs in `text`, first to last, without overlaps. */
export function findInText(text: string, query: readonly QueryUnit[]): FindRange[] {
  if (query.length === 0 || text.length === 0) return [];
  const chars = units(text);
  const out: FindRange[] = [];
  const first = query[0]!;
  for (let i = 0; i + query.length <= chars.length;) {
    if (!same(chars[i]!, first)) {
      i += 1;
      continue;
    }
    let j = 1;
    while (j < query.length && same(chars[i + j]!, query[j]!)) j += 1;
    if (j === query.length) {
      out.push([chars[i]!.start, chars[i + query.length - 1]!.end]);
      i += query.length;
    } else {
      i += 1;
    }
  }
  return out;
}
