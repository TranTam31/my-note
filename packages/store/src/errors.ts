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
  | 'workspace-locked'
  | 'workspace-missing'
  | 'wrong-key'
  | 'not-a-workspace'
  | 'migration-failed'
  /** A change batch broke a rule (type, schema, containment, cycle, scope); nothing was written. */
  | 'invalid-change'
  /** A batch ID was resent with different changes. */
  | 'batch-conflict'
  /** A requested block does not exist or is deleted. */
  | 'not-found'
  /** A file over the asset size limit (§6.9). */
  | 'asset-too-large'
  /** A folder chosen as a backup is not one, or fails its checks (§11.4); nothing was written. */
  | 'invalid-backup'
  /** An unexpected failure; the cause is logged, not shown. */
  | 'internal';
