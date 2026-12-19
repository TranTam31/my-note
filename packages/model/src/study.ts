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
