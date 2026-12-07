import {
  compareKeys,
  keyBetween,
  keysBetween,
  reconcileSiblingKeys,
  type Sibling,
} from '@mynote/model';
import { describe, expect, it } from 'vitest';

const sorted = (keys: string[]) =>
  keys.every((k, i) => i === 0 || compareKeys(keys[i - 1]!, k) < 0);

/** Applies reconciled keys and returns the final keys in editor order. */
function finalKeys(siblings: Sibling[]): { keys: string[]; changed: string[] } {
  const assigned = reconcileSiblingKeys(siblings);
  return {
    keys: siblings.map((s) => assigned.get(s.id) ?? s.key!),
    changed: [...assigned.keys()],
  };
}

describe('fractional keys', () => {
  it('inserts at the start, in the middle and at the end', () => {
    const a = keyBetween(null, null);
    const c = keyBetween(a, null);
    const start = keyBetween(null, a);
    const middle = keyBetween(a, c);
    const end = keyBetween(c, null);
    expect(sorted([start, a, middle, c, end])).toBe(true);
  });

  it('stays ordered after many inserts at one spot', () => {
    const lo = keyBetween(null, null);
    let hi = keyBetween(lo, null);
    const keys = [hi];
    for (let i = 0; i < 500; i += 1) {
      hi = keyBetween(lo, hi);
      keys.unshift(hi);
    }
    expect(sorted([lo, ...keys])).toBe(true);
    expect(keys[0]!.length).toBeLessThan(120);
  });

  it('makes N keys for a bulk paste', () => {
    const a = keyBetween(null, null);
    const b = keyBetween(a, null);
    const keys = keysBetween(a, b, 1_000);
    expect(keys).toHaveLength(1_000);
    expect(sorted([a, ...keys, b])).toBe(true);
  });
});

describe('reconcileSiblingKeys', () => {
  const k = keysBetween(null, null, 6); // six increasing keys

  it('keeps keys that still sort between their neighbors', () => {
    const siblings = k.slice(0, 3).map((key, i) => ({ id: `s${i}`, key, dirty: i === 1 }));
    expect(finalKeys(siblings).changed).toEqual([]);
  });

  it('gives new blocks keys between kept neighbors', () => {
    const siblings: Sibling[] = [
      { id: 'a', key: k[0], dirty: false },
      { id: 'new1', key: undefined, dirty: true },
      { id: 'new2', key: undefined, dirty: true },
      { id: 'b', key: k[1], dirty: false },
      { id: 'new3', key: undefined, dirty: true },
    ];
    const { keys, changed } = finalKeys(siblings);
    expect(sorted(keys)).toBe(true);
    expect(changed.sort()).toEqual(['new1', 'new2', 'new3']);
  });

  it('moves only the moved block, keeping its siblings', () => {
    // Block "e" was dragged from the end to the start.
    const siblings: Sibling[] = [
      { id: 'e', key: k[4], dirty: true },
      { id: 'a', key: k[0], dirty: false },
      { id: 'b', key: k[1], dirty: false },
      { id: 'c', key: k[2], dirty: false },
      { id: 'd', key: k[3], dirty: false },
    ];
    const { keys, changed } = finalKeys(siblings);
    expect(changed).toEqual(['e']);
    expect(sorted(keys)).toBe(true);
  });

  it('prefers rewriting the block being saved when two siblings swap', () => {
    const siblings: Sibling[] = [
      { id: 'b', key: k[1], dirty: false },
      { id: 'a', key: k[0], dirty: true },
    ];
    expect(finalKeys(siblings).changed).toEqual(['a']);
  });

  it('separates ties left by a restore', () => {
    const siblings: Sibling[] = [
      { id: 'x', key: k[2], dirty: false },
      { id: 'y', key: k[2], dirty: true },
      { id: 'z', key: k[3], dirty: false },
    ];
    const { keys, changed } = finalKeys(siblings);
    expect(sorted(keys)).toBe(true);
    expect(changed).toEqual(['y']);
  });

  it('handles a large out-of-order sibling list', () => {
    const many = keysBetween(null, null, 5_000);
    const siblings: Sibling[] = many.map((key, i) => ({ id: `s${i}`, key, dirty: false }));
    const [moved] = siblings.splice(4_999, 1);
    siblings.unshift({ ...moved!, dirty: true });
    const { keys, changed } = finalKeys(siblings);
    expect(sorted(keys)).toBe(true);
    expect(changed).toEqual(['s4999']);
  });
});
