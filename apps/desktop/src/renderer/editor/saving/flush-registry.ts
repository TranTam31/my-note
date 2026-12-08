// Editors register how to save what they hold; the window's close waits for all of them (§8.3).
const flushers = new Set<() => Promise<void>>();

export function registerFlush(flush: () => Promise<void>): () => void {
  flushers.add(flush);
  return () => flushers.delete(flush);
}

export async function flushAll(): Promise<void> {
  await Promise.all(
    [...flushers].map((flush) => flush().catch((error: unknown) => console.error(error))),
  );
}
