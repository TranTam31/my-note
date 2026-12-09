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
  /** The password or recovery key does not open the workspace (§4.3). */
  | 'wrong-password'
  /** The workspace's key file is missing, damaged or from a newer version (§4.3). */
  | 'invalid-keys'
  /** The workspace is encrypted and has not been unlocked (§4.3). */
  | 'locked'
  /** A stored file is missing, damaged or does not open with the workspace's key. */
  | 'damaged-asset'
  /** An unexpected failure; the cause is logged, not shown. */
  | 'internal';
