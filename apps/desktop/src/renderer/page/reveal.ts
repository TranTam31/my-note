// A block to reveal when its page opens next (from a mention, backlink or deep link, §9.1).
import type { Reveal } from '../editor/PageEditor';

const pending = new Map<string, Reveal>();

export function setPendingReveal(pageId: string, reveal: Reveal): void {
  pending.set(pageId, reveal);
}

/** The reveal waiting for this page, once. */
export function takeReveal(pageId: string): Reveal | null {
  const reveal = pending.get(pageId) ?? null;
  pending.delete(pageId);
  return reveal;
}
