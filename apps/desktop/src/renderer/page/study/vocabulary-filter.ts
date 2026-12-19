// The vocabulary view's search, filters and sort (ARCHITECTURE.md §14.6), pure so they are
// unit-tested. The search finds a term by its phrase or its meaning with the search rules of
// §6.9: every word typed must start a word, case is free and the marks not typed are free.
import { matchSearch, parseSearchQuery } from '@mynote/model';
import type { StudyMode, VocabularyTerm } from '../../../shared/bridge';

/** The topics the terms came from, by title, for the topic filter. */
export function termTopics(
  terms: readonly VocabularyTerm[],
): NonNullable<VocabularyTerm['topic']>[] {
  const out = new Map<string, NonNullable<VocabularyTerm['topic']>>();
  for (const term of terms)
    if (term.topic && !out.has(term.topic.id)) out.set(term.topic.id, term.topic);
  return [...out.values()].sort((a, b) => compareText(a.title, b.title));
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, 'en', { sensitivity: 'base' });
}

/** The terms the search and the topic and status filters keep, before "No meaning". */
function matching(terms: readonly VocabularyTerm[], mode: StudyMode): VocabularyTerm[] {
  const words = parseSearchQuery(mode.search ?? '');
  return terms.filter((term) => {
    if (mode.topic === 'none' ? term.topic : mode.topic && term.topic?.id !== mode.topic) {
      return false;
    }
    if (mode.status && term.status !== mode.status) return false;
    if (words.length === 0) return true;
    const text = `${term.phrase}\n${term.meaning ?? ''}`.normalize('NFC');
    return matchSearch(text, words) !== null;
  });
}

export interface VocabularyList {
  /** The rows to show, in order. */
  rows: VocabularyTerm[];
  /** Terms without a meaning among those the search and the other filters keep. */
  noMeaning: number;
}

/** What the view lists for a mode: filtered, then sorted (newest first by default). */
export function vocabularyList(terms: readonly VocabularyTerm[], mode: StudyMode): VocabularyList {
  const kept = matching(terms, mode);
  const noMeaning = kept.filter((term) => !term.meaning).length;
  const rows = mode.noMeaning ? kept.filter((term) => !term.meaning) : [...kept];
  const newest = (a: VocabularyTerm, b: VocabularyTerm) =>
    b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1);
  switch (mode.sort ?? 'newest') {
    case 'newest':
      rows.sort(newest);
      break;
    case 'oldest':
      rows.sort((a, b) => -newest(a, b));
      break;
    case 'phrase':
      rows.sort((a, b) => compareText(a.phrase, b.phrase) || newest(a, b));
      break;
    case 'topic':
      // Terms without a topic last.
      rows.sort((a, b) => {
        if (!a.topic || !b.topic) return (a.topic ? -1 : 0) + (b.topic ? 1 : 0) || newest(a, b);
        return compareText(a.topic.title, b.topic.title) || newest(a, b);
      });
      break;
  }
  return { rows, noMeaning };
}
