// The vocabulary view's search, filters and sort (ARCHITECTURE.md §14.6, PLAN.md P15.7).
import { describe, expect, it } from 'vitest';
import type { VocabularyTerm } from '../../../apps/desktop/src/shared/bridge';
import {
  termTopics,
  vocabularyList,
} from '../../../apps/desktop/src/renderer/page/study/vocabulary-filter';

const sports = { id: 'sports', title: 'Sports and exercise', icon: '🏸' };
const daily = { id: 'daily', title: 'Daily life' };
const terms: VocabularyTerm[] = [
  {
    id: 'a',
    phrase: 'wind down',
    meaning: 'thư giãn dần',
    status: 'learning',
    topic: daily,
    places: 3,
    createdAt: 30,
  },
  { id: 'b', phrase: 'sleep in', status: 'new', topic: daily, places: 1, createdAt: 20 },
  {
    id: 'c',
    phrase: 'Keep track of',
    meaning: 'theo dõi',
    status: 'known',
    topic: sports,
    places: 5,
    createdAt: 10,
  },
  {
    id: 'd',
    phrase: 'a vicious circle',
    meaning: 'vòng luẩn quẩn',
    status: 'new',
    places: 2,
    createdAt: 40,
  },
];
const ids = (mode: Parameters<typeof vocabularyList>[1]) =>
  vocabularyList(terms, mode).rows.map((t) => t.id);

describe('the vocabulary list', () => {
  it('lists newest first, or by date, phrase or topic', () => {
    expect(ids({ kind: 'vocabulary' })).toEqual(['d', 'a', 'b', 'c']);
    expect(ids({ kind: 'vocabulary', sort: 'oldest' })).toEqual(['c', 'b', 'a', 'd']);
    // Case is free in the order.
    expect(ids({ kind: 'vocabulary', sort: 'phrase' })).toEqual(['d', 'c', 'b', 'a']);
    // By topic title, newest first inside one; terms without a topic last.
    expect(ids({ kind: 'vocabulary', sort: 'topic' })).toEqual(['a', 'b', 'c', 'd']);
  });

  it('finds phrases and meanings with the search rules', () => {
    expect(ids({ kind: 'vocabulary', search: 'wind' })).toEqual(['a']);
    // Marks not typed are free; words start words; every word must match.
    expect(ids({ kind: 'vocabulary', search: 'theo doi' })).toEqual(['c']);
    expect(ids({ kind: 'vocabulary', search: 'luan' })).toEqual(['d']);
    expect(ids({ kind: 'vocabulary', search: 'luân' })).toEqual(['d']);
    expect(ids({ kind: 'vocabulary', search: 'luận' })).toEqual([]);
    expect(ids({ kind: 'vocabulary', search: 'ind' })).toEqual([]);
    expect(ids({ kind: 'vocabulary', search: 'KEEP dõi' })).toEqual(['c']);
    expect(ids({ kind: 'vocabulary', search: '  ' })).toHaveLength(4);
  });

  it('filters by topic, no topic, status and no meaning, counting what lacks a meaning', () => {
    expect(ids({ kind: 'vocabulary', topic: 'daily' })).toEqual(['a', 'b']);
    expect(ids({ kind: 'vocabulary', topic: 'none' })).toEqual(['d']);
    expect(ids({ kind: 'vocabulary', status: 'new' })).toEqual(['d', 'b']);
    expect(vocabularyList(terms, { kind: 'vocabulary', noMeaning: true })).toEqual({
      rows: [terms[1]],
      noMeaning: 1,
    });
    // The count follows the other filters, not "No meaning" itself.
    expect(vocabularyList(terms, { kind: 'vocabulary', topic: 'sports' }).noMeaning).toBe(0);
  });

  it("lists the terms' topics by title", () => {
    expect(termTopics(terms)).toEqual([daily, sports]);
  });
});
