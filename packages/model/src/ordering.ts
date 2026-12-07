// Sibling order with fractional keys (ARCHITECTURE.md §6.4).
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { compareKeys } from './rows';

/** A key that sorts strictly between two neighbors (`null`: start or end). */
export function keyBetween(before: string | null, after: string | null): string {
  return generateKeyBetween(before, after);
}

/** `count` increasing keys strictly between two neighbors, for bulk inserts and paste. */
export function keysBetween(before: string | null, after: string | null, count: number): string[] {
  return generateNKeysBetween(before, after, count);
}

export interface Sibling {
  id: string;
  /** The key the sibling has in the store, if it has been saved. */
  key: string | undefined;
  /** False when the sibling is not part of this save: its key should stay if at all possible. */
  dirty: boolean;
}

/**
 * Keys for siblings in their editor order. Keeps as many existing keys as still sort in order
 * (longest increasing run, preferring siblings that are not being saved) and generates keys for
 * the rest between their kept neighbors. Returns only the siblings whose key is new or changed.
 */
export function reconcileSiblingKeys(siblings: readonly Sibling[]): Map<string, string> {
  const kept = keptIndexes(siblings);
  const assigned = new Map<string, string>();
  let start = 0; // first index of the current run of siblings that need keys
  let lower: string | null = null;
  let k = 0;
  while (start < siblings.length) {
    // Next kept index at or after `start` whose key is above `lower`.
    while (k < kept.length && kept[k]! < start) k += 1;
    let next = k < kept.length ? kept[k]! : siblings.length;
    while (
      next < siblings.length &&
      lower !== null &&
      compareKeys(siblings[next]!.key!, lower) <= 0
    ) {
      // A tie with the lower neighbor (possible after a restore): this one needs a new key too.
      k += 1;
      next = k < kept.length ? kept[k]! : siblings.length;
    }
    const upper = next < siblings.length ? siblings[next]!.key! : null;
    const count = next - start;
    if (count > 0) {
      const keys = keysBetween(lower, upper, count);
      for (let i = 0; i < count; i += 1) {
        const sibling = siblings[start + i]!;
        if (sibling.key !== keys[i]) assigned.set(sibling.id, keys[i]!);
      }
    }
    if (next >= siblings.length) break;
    lower = upper;
    start = next + 1;
    k += 1;
  }
  return assigned;
}

/** Above this many keyed siblings the quadratic weighted search gives way to an unweighted one. */
const WEIGHTED_LIMIT = 2_000;

/** Indexes of a longest strictly increasing subsequence (patience sorting, O(n log n)). */
function longestIncreasing(keys: readonly string[]): number[] {
  const tails: number[] = []; // tails[l]: index of the smallest tail of a run of length l + 1
  const prev = new Array<number>(keys.length).fill(-1);
  keys.forEach((key, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (compareKeys(keys[tails[mid]!]!, key) < 0) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[i] = tails[lo - 1]!;
    tails[lo] = i;
  });
  const out: number[] = [];
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i !== -1; i = prev[i]!) out.push(i);
  return out.reverse();
}

/**
 * Indexes of the siblings that keep their keys: a longest strictly increasing run of existing
 * keys, where siblings outside the save weigh more than ones being saved anyway.
 */
function keptIndexes(siblings: readonly Sibling[]): number[] {
  const candidates: number[] = [];
  siblings.forEach((s, i) => {
    if (s.key !== undefined) candidates.push(i);
  });
  const n = candidates.length;
  if (n === 0) return [];
  // Weighted longest increasing subsequence. O(n²) only on the keyed siblings of parents that
  // have a change; a fast path covers the common case of keys already in order.
  const inOrder = candidates.every(
    (idx, j) => j === 0 || compareKeys(siblings[candidates[j - 1]!]!.key!, siblings[idx]!.key!) < 0,
  );
  if (inOrder) return candidates;
  if (n > WEIGHTED_LIMIT)
    return longestIncreasing(candidates.map((i) => siblings[i]!.key!)).map((j) => candidates[j]!);
  const weight = (i: number) => (siblings[candidates[i]!]!.dirty ? 1 : 1_000_000);
  const best = new Array<number>(n).fill(0);
  const prev = new Array<number>(n).fill(-1);
  for (let i = 0; i < n; i += 1) {
    best[i] = weight(i);
    const key = siblings[candidates[i]!]!.key!;
    for (let j = 0; j < i; j += 1) {
      if (compareKeys(siblings[candidates[j]!]!.key!, key) < 0 && best[j]! + weight(i) > best[i]!) {
        best[i] = best[j]! + weight(i);
        prev[i] = j;
      }
    }
  }
  let end = 0;
  for (let i = 1; i < n; i += 1) if (best[i]! > best[end]!) end = i;
  const out: number[] = [];
  for (let i = end; i !== -1; i = prev[i]!) out.push(candidates[i]!);
  return out.reverse();
}
