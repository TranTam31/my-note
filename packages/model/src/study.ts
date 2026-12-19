// English study (ARCHITECTURE.md §14.6): rules for collected phrases that both the store and the
// renderer apply. Pure; unit-tested.

/** Longest phrase that can be collected, in characters. */
export const TERM_PHRASE_MAX = 200;
/** Longest stored sentence around a phrase, in characters. */
export const TERM_SENTENCE_MAX = 2_000;
/** Longest meaning: one short line. */
export const TERM_MEANING_MAX = 500;
/** Most places one term keeps. */
export const TERM_CONTEXTS_MAX = 1_000;

const OUTER = /^[\p{P}\s]+|[\p{P}\s]+$/gu;

/**
 * The key a phrase is found by (§14.6): NFC, lower case, inner spaces collapsed to one, outer
 * punctuation and spaces trimmed. "Out of sight, out of mind." and "out of sight,  out of mind"
 * are one term. Empty when the phrase holds nothing but punctuation and spaces.
 */
export function termKey(phrase: string): string {
  return phrase.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ').replace(OUTER, '');
}

/**
 * Words a full stop never ends a sentence after (compared in lower case, dots removed): titles
 * before a name, and abbreviations that introduce something ("e.g.", "cf.", "No. 5").
 */
const ABBREVIATIONS = new Set(
  (
    'mr mrs ms dr prof st vs cf eg ie approx ca no fig vol ' +
    'jan feb mar apr jun jul aug sep sept oct nov dec'
  ).split(' '),
);

/** Closing quotes and brackets that stay with the sentence they end. */
const CLOSERS = new Set(['"', "'", '”', '’', '»', ')', ']', '}']);

const TERMINATOR = /[.!?…\n]/u;

/**
 * Where the sentence ended by `text[i]` (a terminator) stops: the index after the terminator, the
 * terminators repeated after it and its closing quotes; or -1 when the character does not end a
 * sentence (a decimal point, an abbreviation, "e.g." inside a sentence, an ellipsis mid-sentence).
 */
function sentenceEndAt(text: string, i: number): number {
  const ch = text[i]!;
  if (ch === '\n') return i + 1;
  let end = i + 1;
  while (end < text.length && /[.!?…]/u.test(text[end]!)) end += 1;
  while (end < text.length && CLOSERS.has(text[end]!)) end += 1;
  const next = text[end];
  // A sentence ends only before a space, a line break or the end of the text: "3.5", "e.g.,"
  // and "example.com" go on.
  if (next !== undefined && !/\s/u.test(next)) return -1;
  if (ch === '.' || ch === '…') {
    let k = end;
    while (k < text.length && /[^\S\n]/u.test(text[k]!)) k += 1;
    const after = text[k];
    // A lower-case letter or a digit after it means the sentence goes on ("e.g. the",
    // "well… maybe", "Jan. 5").
    if (after !== undefined && /[\p{Ll}\p{Nd}]/u.test(after)) return -1;
    if (ch === '.' && !text.startsWith('...', i)) {
      // The word before the stop, with the dots inside it ("e.g", "U.S", "J").
      const word = /[\p{L}.]*$/u.exec(text.slice(Math.max(0, i - 20), i))![0];
      const bare = word.replace(/\./gu, '').toLowerCase();
      // A single capital is an initial ("J. K. Rowling").
      if (ABBREVIATIONS.has(bare) || /^\p{Lu}$/u.test(word)) return -1;
    }
  }
  return end;
}

export interface SentenceAround {
  sentence: string;
  /** The phrase's offsets in `sentence` (end exclusive). */
  start: number;
  end: number;
}

/**
 * The sentence around `text.slice(start, end)` (§14.6): sentences end at `.`, `!`, `?`, `…` and
 * line breaks; decimals, abbreviations and closing quotes stay inside, and a terminator inside the
 * phrase does not count. Spaces around the sentence are trimmed; a sentence longer than
 * `TERM_SENTENCE_MAX` is cut to a window around the phrase at word boundaries.
 */
export function sentenceAround(text: string, start: number, end: number): SentenceAround {
  if (start < 0 || end > text.length || start >= end) {
    throw new RangeError('The phrase lies outside the text.');
  }
  let from = 0;
  for (let i = 0; i < start; i += 1) {
    if (!TERMINATOR.test(text[i]!)) continue;
    const after = sentenceEndAt(text, i);
    // A terminator run that reaches into the phrase ("mind." with the stop selected) does not
    // end the sentence before it.
    if (after !== -1 && after <= start) {
      from = after;
      i = after - 1;
    }
  }
  let to = text.length;
  // Marks the phrase ends with ("mind." selected with its stop) may end its sentence.
  let first = end;
  while (first > start + 1 && /[.!?…]/u.test(text[first - 1]!)) first -= 1;
  for (let i = first; i < text.length; i += 1) {
    if (!TERMINATOR.test(text[i]!)) continue;
    const after = sentenceEndAt(text, i);
    if (after !== -1) {
      to = text[i] === '\n' ? i : after;
      break;
    }
  }
  while (from < start && /\s/u.test(text[from]!)) from += 1;
  while (to > end && /\s/u.test(text[to - 1]!)) to -= 1;
  if (to - from > TERM_SENTENCE_MAX) {
    const length = end - start;
    const room = Math.max(0, TERM_SENTENCE_MAX - length);
    let left = Math.max(from, start - Math.floor(room / 2));
    const right0 = Math.min(to, left + length + room);
    left = Math.max(from, right0 - length - room);
    let right = right0;
    // Whole words only: move inwards to the next space, never past the phrase.
    if (left > from) {
      const space = text.slice(left, start).search(/\s/u);
      if (space !== -1) left += space + 1;
    }
    if (right < to) {
      const space = text.slice(end, right).search(/\s\S*$/u);
      if (space !== -1) right = end + space;
    }
    from = left;
    to = right;
  }
  return { sentence: text.slice(from, to), start: start - from, end: end - from };
}
