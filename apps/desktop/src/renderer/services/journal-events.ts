// The Journal's weeks changed outside a Journal view (a conversion wrote many weeks at once):
// open Journal views read their list of weeks again.
const listeners = new Set<() => void>();

export function journalWeeksChanged(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeJournalWeeks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
