// Full-text search rules (ARCHITECTURE.md §6.9). The store asks FTS5 for candidates with
// `ftsQuery`, then keeps a row only if `matchText` accepts its text: every query word must start
// a word of the text; case never matters; a word typed without accents matches any accents; a word
// typed with accents must match them exactly. Pure functions, shared with the renderer's tests.
import { foldForSearch } from './inline';

/** One word of a query. */
export interface SearchWord {
  /** Lowercase, NFC: what a word typed with accents must start with. */
  text: string;
  /** Without accents (đ → d): what FTS5 is asked for. */
  folded: string;
  /** Typed with accents, so `text` must match exactly. */
  exact: boolean;
}

/** A matched range in a string, end exclusive. */
export type Range = [start: number, end: number];

/** Query words longer than this are cut (no word in a note is longer). */
const MAX_WORD = 64;
/** Words beyond this many are ignored. */
const MAX_WORDS = 16;
const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const MARKS = /\p{M}/gu;

/** Case and accents removed from one string; đ/Đ fold to d like `foldForSearch`. */
export function foldAccents(text: string): string {
  return text
    .normalize('NFD')
    .replace(MARKS, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/** The words of a query, deduplicated, in the order typed. */
export function parseSearchQuery(query: string): SearchWord[] {
  const out: SearchWord[] = [];
  const seen = new Set<string>();
  for (const [raw] of query.normalize('NFC').toLowerCase().matchAll(WORD)) {
    const text = raw.slice(0, MAX_WORD);
    if (seen.has(text)) continue;
    seen.add(text);
    const folded = foldAccents(text);
    if (folded === '') continue; // marks alone
    out.push({ text, folded, exact: folded !== text });
    if (out.length === MAX_WORDS) break;
  }
  return out;
}

/**
 * The FTS5 MATCH expression: every word as a prefix, all required. Empty for no words. `exact`
 * builds it for the index that keeps accents (`blocks_fts_exact`), where đ is folded to d like in
 * `search_text`; otherwise for the folded index, without accents.
 */
export function ftsQuery(words: readonly SearchWord[], exact = false): string {
  // Words hold letters, digits and marks only, so quoting needs no escapes.
  return words.map((word) => `"${exact ? foldForSearch(word.text) : word.folded}"*`).join(' ');
}

/** Length of the start of `token` that covers `prefix` once each character is transformed. */
function coveredLength(token: string, prefix: string, transform: (c: string) => string): number {
  let built = '';
  let i = 0;
  for (const char of token) {
    if (built.length >= prefix.length) break;
    built += transform(char);
    i += char.length;
    if (!prefix.startsWith(built) && !built.startsWith(prefix)) return -1;
  }
  return built.startsWith(prefix) ? i : -1;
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
export function matchSearch(text: string, words: readonly SearchWord[]): SearchMatch | null {
  if (words.length === 0) return null;
  // Cheap rejection first: most candidates of a broad query fail here without tokenizing.
  const lower = text.toLowerCase();
  let folded: string | null = null;
  for (const word of words) {
    if (word.exact) {
      if (!lower.includes(word.text)) return null;
    } else {
      folded ??= foldAccents(text);
      if (!folded.includes(word.folded)) return null;
    }
  }
  const best = new Array<number>(words.length).fill(0); // 0 none, 1 prefix, 2 whole word
  const ranges: Range[] = [];
  for (const token of text.matchAll(WORD)) {
    let covered = 0;
    words.forEach((word, w) => {
      const length = word.exact
        ? coveredLength(token[0], word.text, (c) => c.toLowerCase())
        : coveredLength(token[0], word.folded, foldAccents);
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
export function matchText(text: string, words: readonly SearchWord[]): Range[] | null {
  return matchSearch(text, words)?.ranges ?? null;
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
export function searchSnippet(text: string, words: readonly SearchWord[], max = 160): Snippet {
  const nfc = text.normalize('NFC').replace(/\s+/g, ' ').trim();
  const ranges = matchText(nfc, words) ?? [];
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
