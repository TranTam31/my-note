// Full-text search rules (ARCHITECTURE.md §6.9). The store asks FTS5 for candidates with
// `ftsQuery`, then keeps a row only if `matchSearch` accepts its text: every query word must start
// a word of the text (be a whole word with `wholeWord`). Letters compare by the accent rule: the
// marks typed must be there, the ones not typed are free ("the" finds thế, "thê" finds thế and
// thề, "thế" finds only thế; đ is d with a stroke). `matchAccents` makes every letter's marks
// equal, none included; `matchCase` compares case. Find in page (Ctrl+F) uses the same letters.
// Pure functions, shared with the renderer.
import { foldForSearch } from './inline';

/** The toggles of Ctrl+F and Ctrl+K (PLAN.md P13.5b); absent means off. */
export interface MatchOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  matchAccents?: boolean;
}

/** A letter: its base character (case kept) and its marks, sorted; đ is d with a stroke. */
export interface Letter {
  base: string;
  marks: string;
}

/** A letter of a text, with where it is (UTF-16 units, end exclusive). */
export interface TextLetter extends Letter {
  start: number;
  end: number;
}

/** One word of a query. */
export interface SearchWord {
  /** Lowercase, NFC. */
  text: string;
  /** Without accents (đ → d): what FTS5 is asked for. */
  folded: string;
  /** Typed with accents. */
  exact: boolean;
  /** As typed (NFC, case kept), as letters. */
  letters: Letter[];
}

/** A matched range in a string, end exclusive. */
export type Range = [start: number, end: number];

/** Query words longer than this are cut (no word in a note is longer). */
const MAX_WORD = 64;
/** Words beyond this many are ignored. */
const MAX_WORDS = 16;
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const MARKS = /\p{M}/gu;
const MARK = /^\p{M}$/u;
const WORD_CHAR = /^[\p{L}\p{N}]$/u;
/** The stroke of đ, kept as a mark so "d" finds đ and "đ" does not find d. */
const STROKE = '̵';

/** Case and accents removed from one string; đ/Đ fold to d like `foldForSearch`. */
export function foldAccents(text: string): string {
  return text
    .normalize('NFD')
    .replace(MARKS, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

const letterCache = new Map<string, Letter>();

/** One character with the marks that follow it, as a letter. */
function letterOf(cluster: string): Letter {
  let letter = letterCache.get(cluster);
  if (letter) return letter;
  const [first = '', ...marks] = [...cluster.normalize('NFD')];
  let base = first;
  if (base === 'đ' || base === 'Đ') {
    base = base === 'đ' ? 'd' : 'D';
    marks.push(STROKE);
  }
  letter = { base, marks: marks.sort().join('') };
  if (letterCache.size < 10_000) letterCache.set(cluster, letter);
  return letter;
}

/** The letters of a text, a mark joining the character before it. */
export function textLetters(text: string): TextLetter[] {
  const out: TextLetter[] = [];
  let index = 0;
  let cluster = '';
  let start = 0;
  const flush = () => {
    if (cluster !== '') out.push({ ...letterOf(cluster), start, end: index });
  };
  for (const char of text) {
    if (cluster !== '' && MARK.test(char)) {
      cluster += char;
    } else {
      flush();
      cluster = char;
      start = index;
    }
    index += char.length;
  }
  flush();
  return out;
}

/** Whether a letter of a text matches a letter typed, by the accent rule and the options. */
export function sameLetter(text: Letter, query: Letter, options: MatchOptions = {}): boolean {
  if (text.base !== query.base) {
    if (options.matchCase || text.base.toLowerCase() !== query.base.toLowerCase()) return false;
  }
  if (options.matchAccents) return text.marks === query.marks;
  for (const mark of query.marks) if (!text.marks.includes(mark)) return false;
  return true;
}

/** Letters and digits make words; marks belong to them. */
export function isWordLetter(letter: Letter): boolean {
  return WORD_CHAR.test(letter.base);
}

/** The words of a query, deduplicated, in the order typed. */
export function parseSearchQuery(query: string): SearchWord[] {
  const out: SearchWord[] = [];
  const seen = new Set<string>();
  for (const [raw] of query.normalize('NFC').matchAll(WORD)) {
    const typed = raw.slice(0, MAX_WORD);
    if (seen.has(typed)) continue;
    seen.add(typed);
    const text = typed.toLowerCase();
    const folded = foldAccents(text);
    if (folded === '') continue; // marks alone
    out.push({ text, folded, exact: folded !== text, letters: textLetters(typed) });
    if (out.length === MAX_WORDS) break;
  }
  return out;
}

/** Vietnamese vowels and the letters their marks make; the tones any of them may carry. */
const VOWEL_FORMS: Record<string, string[]> = {
  a: ['a', 'ă', 'â'],
  e: ['e', 'ê'],
  i: ['i'],
  o: ['o', 'ô', 'ơ'],
  u: ['u', 'ư'],
  y: ['y'],
};
const TONE_MARKS = ['', '\u0300', '\u0301', '\u0309', '\u0303', '\u0323'];
/** Spellings of one query word asked of the index that keeps accents, at most. */
const MAX_SPELLINGS = 64;

/**
 * The words of the index that keeps accents (`blocks_fts_exact`: lowercase, đ folded to d) that
 * the accent rule lets a query word match, so that index can answer it: as typed with
 * `matchAccents`; otherwise every Vietnamese spelling that carries the marks typed, one tone per
 * syllable ("thê" → thê, thế, thề, thể, thễ, thệ). Null for a word typed without marks (nearly
 * every spelling would do: the folded index answers), a mark outside Vietnamese, or too many.
 */
export function exactSpellings(word: SearchWord, options: MatchOptions = {}): string[] | null {
  if (options.matchAccents) return [foldForSearch(word.text)];
  if (!word.exact) return null;
  let spellings: { text: string; toned: boolean }[] = [{ text: '', toned: false }];
  for (const letter of word.letters) {
    const lower = { base: letter.base.toLowerCase(), marks: letter.marks };
    const forms = VOWEL_FORMS[lower.base];
    let choices: { char: string; tone: boolean }[];
    if (forms) {
      choices = [];
      for (const form of forms) {
        for (const tone of TONE_MARKS) {
          const char = (form + tone).normalize('NFC');
          if (sameLetter(letterOf(char), lower)) choices.push({ char, tone: tone !== '' });
        }
      }
    } else if (lower.marks === STROKE || lower.marks === '') {
      choices = [{ char: lower.base, tone: false }]; // đ is d in this index
    } else {
      choices = [{ char: (lower.base + lower.marks).normalize('NFC'), tone: false }];
    }
    if (choices.length === 0) return null; // a mark no Vietnamese vowel carries
    const next: typeof spellings = [];
    for (const spelling of spellings) {
      for (const choice of choices) {
        if (choice.tone && spelling.toned) continue;
        next.push({ text: spelling.text + choice.char, toned: spelling.toned || choice.tone });
      }
    }
    if (next.length > MAX_SPELLINGS) return null;
    spellings = next;
  }
  return [...new Set(spellings.map((spelling) => spelling.text))];
}

/**
 * Which index can answer a query: the one that keeps accents when every word can be spelt out
 * for it (`exactSpellings`), as words typed with accents always were; otherwise the folded one.
 */
export function searchIndexFor(
  words: readonly SearchWord[],
  options: MatchOptions = {},
): 'exact' | 'folded' {
  if (words.length > 0 && words.every((word) => exactSpellings(word, options) !== null)) {
    return 'exact';
  }
  return 'folded';
}

/**
 * The FTS5 MATCH expression: every word as a prefix (a whole token with `wholeWord`), all
 * required. Empty for no words. `exact` builds it for the index that keeps accents
 * (`blocks_fts_exact`), each word as its spellings joined by OR; otherwise for the folded index,
 * without accents.
 */
export function ftsQuery(
  words: readonly SearchWord[],
  exact = false,
  options: MatchOptions = {},
): string {
  const star = options.wholeWord ? '' : '*';
  // Words hold letters, digits and marks only, so quoting needs no escapes.
  return (
    words
      .map((word) => {
        const spellings = exact
          ? (exactSpellings(word, options) ?? [foldForSearch(word.text)])
          : [word.folded];
        const terms = spellings.map((spelling) => `"${spelling}"${star}`);
        return terms.length === 1 ? terms[0]! : `(${terms.join(' OR ')})`;
      })
      // FTS5 joins phrases with an implied AND, but not a group in parentheses.
      .join(' AND ')
  );
}

/** UTF-16 length of the start of `token` that `word` covers, or -1 when it does not start it. */
function coveredLength(
  token: readonly TextLetter[],
  word: readonly Letter[],
  options: MatchOptions,
): number {
  if (word.length > token.length) return -1;
  if (options.wholeWord && word.length !== token.length) return -1;
  for (let i = 0; i < word.length; i += 1) {
    if (!sameLetter(token[i]!, word[i]!, options)) return -1;
  }
  return token[word.length - 1]!.end - token[0]!.start;
}

/** Precomposed letters by lowercase base, for the quick check below: built once. */
let lettersByBase: Map<string, { char: string; letter: Letter }[]> | null = null;

function precomposed(): Map<string, { char: string; letter: Letter }[]> {
  if (lettersByBase) return lettersByBase;
  lettersByBase = new Map();
  const ranges: [number, number][] = [
    [0x30, 0x39],
    [0x41, 0x5a],
    [0x61, 0x7a],
    [0xc0, 0x24f],
    [0x1e00, 0x1eff],
  ];
  for (const [from, to] of ranges) {
    for (let code = from; code <= to; code += 1) {
      const char = String.fromCodePoint(code);
      if (!WORD_CHAR.test(char) || char.normalize('NFC') !== char) continue;
      const letter = letterOf(char);
      const key = letter.base.toLowerCase();
      if (!/^[\p{L}\p{N}]$/u.test(key)) continue;
      const list = lettersByBase.get(key) ?? [];
      list.push({ char, letter });
      lettersByBase.set(key, list);
    }
  }
  return lettersByBase;
}

const escapeClass = (char: string) => char.replace(/[\\\]^-]/g, '\\$&');
const escapeText = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What one query letter may be in an NFC text, as a pattern: a superset of `sameLetter`. */
function letterPattern(query: Letter, options: MatchOptions): string {
  const known = precomposed().get(query.base.toLowerCase());
  if (!known) return `${escapeText(query.base)}\\p{M}*`;
  const chars = known
    .filter(({ letter }) => sameLetter(letter, query, options))
    .map(({ char }) => escapeClass(char));
  // A base the text keeps apart from its marks (no precomposed form) still passes.
  const bases = options.matchCase
    ? [query.base]
    : [query.base.toLowerCase(), query.base.toUpperCase()];
  return `(?:[${chars.join('')}]|[${bases.map(escapeClass).join('')}]\\p{M})\\p{M}*`;
}

const quickChecks = new WeakMap<readonly SearchWord[], Map<string, RegExp[]>>();

/**
 * One regular expression per query word that rejects, natively and fast, most texts the rules
 * would reject: a word start (and end, for whole words) and each letter's possible forms. Texts
 * it lets through are checked letter by letter. Without it, a rare word whose unaccented form is
 * everywhere ("dừ") or Match case with no match read 20,000 rows at a few µs each.
 */
function quickCheck(words: readonly SearchWord[], options: MatchOptions): RegExp[] {
  let byOptions = quickChecks.get(words);
  if (!byOptions) {
    byOptions = new Map();
    quickChecks.set(words, byOptions);
  }
  const key = `${options.matchCase ? 1 : 0}${options.wholeWord ? 1 : 0}${options.matchAccents ? 1 : 0}`;
  let checks = byOptions.get(key);
  if (!checks) {
    const flags = options.matchCase ? 'u' : 'iu';
    checks = words.map(
      (word) =>
        new RegExp(
          `(?<![\\p{L}\\p{N}\\p{M}])${word.letters.map((l) => letterPattern(l, options)).join('')}${
            options.wholeWord ? '(?![\\p{L}\\p{N}\\p{M}])' : ''
          }`,
          flags,
        ),
    );
    byOptions.set(key, checks);
  }
  return checks;
}

export interface SearchMatch {
  /** Matched ranges of the text. */
  ranges: Range[];
  /** Higher is better: whole words over prefixes, short texts over long ones. */
  score: number;
}

/**
 * Whether `text` matches every query word, with the matched ranges and a score, or null. `text`
 * must already be NFC (see `searchSnippet`); ranges index into it.
 */
export function matchSearch(
  text: string,
  words: readonly SearchWord[],
  options: MatchOptions = {},
): SearchMatch | null {
  if (words.length === 0) return null;
  // Cheap rejection first: most candidates of a broad query fail here without tokenizing.
  for (const check of quickCheck(words, options)) if (!check.test(text)) return null;
  const best = new Array<number>(words.length).fill(0); // 0 none, 1 prefix, 2 whole word
  const ranges: Range[] = [];
  for (const token of text.matchAll(WORD)) {
    const letters = textLetters(token[0]).map((letter) => ({
      ...letter,
      start: letter.start + token.index,
      end: letter.end + token.index,
    }));
    let covered = 0;
    words.forEach((word, w) => {
      const length = coveredLength(letters, word.letters, options);
      if (length < 0) return;
      best[w] = Math.max(best[w]!, length === token[0].length ? 2 : 1);
      covered = Math.max(covered, length);
    });
    if (covered > 0) ranges.push([token.index, token.index + covered]);
  }
  if (best.some((kind) => kind === 0)) return null;
  const quality = best.reduce((sum, kind) => sum + kind, 0) / (2 * words.length); // 0.5 … 1
  return { ranges, score: quality * 100 - Math.min(text.length, 1000) / 40 };
}

/** Ranges of `text` matched by the query words, or null when a word matches nothing. */
export function matchText(
  text: string,
  words: readonly SearchWord[],
  options: MatchOptions = {},
): Range[] | null {
  return matchSearch(text, words, options)?.ranges ?? null;
}

export interface Snippet {
  text: string;
  ranges: Range[];
}

/** Characters of context kept before the first match when a text is cut. */
const LEAD = 40;

/**
 * The part of a text to show for a result: whole when short, otherwise a window starting a little
 * before the first match, cut at word boundaries and marked with ellipses. Matches are highlighted.
 */
export function searchSnippet(
  text: string,
  words: readonly SearchWord[],
  max = 160,
  options: MatchOptions = {},
): Snippet {
  const nfc = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const ranges = matchText(nfc, words, options) ?? [];
  if (nfc.length <= max) return { text: nfc, ranges };
  const first = ranges[0]?.[0] ?? 0;
  let start = Math.max(0, first - LEAD);
  if (start > 0) {
    const space = nfc.lastIndexOf(' ', start);
    start = space >= 0 && first - space <= LEAD * 2 ? space + 1 : start;
  }
  let end = Math.min(nfc.length, start + max);
  if (end < nfc.length) {
    const space = nfc.lastIndexOf(' ', end);
    if (space > first) end = space;
  }
  const lead = start > 0 ? '…' : '';
  const shift = lead.length - start;
  return {
    text: lead + nfc.slice(start, end) + (end < nfc.length ? '…' : ''),
    ranges: ranges
      .filter(([s, e]) => s >= start && e <= end)
      .map(([s, e]): Range => [s + shift, e + shift]),
  };
}
