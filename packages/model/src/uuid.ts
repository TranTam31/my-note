/** A new random block ID. Web Crypto exists in the renderer, the worker and Node (no DOM types here). */
export function newId(): string {
  return (globalThis as unknown as { crypto: { randomUUID(): string } }).crypto.randomUUID();
}
