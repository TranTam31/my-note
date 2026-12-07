/** Base class for errors the store reports to its callers. `code` is stable and safe to show. */
export class StoreError extends Error {
  constructor(
    readonly code: StoreErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'StoreError';
  }
}

export type StoreErrorCode =
  'workspace-locked' | 'workspace-missing' | 'wrong-key' | 'not-a-workspace' | 'migration-failed';
