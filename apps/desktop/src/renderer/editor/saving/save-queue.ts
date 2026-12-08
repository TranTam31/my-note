// Save queue (ARCHITECTURE.md §8.3, §8.4): flushes 300 ms after the last change and at least
// every 2 s while typing, one batch at a time; retries with backoff; writes a recovery file when
// a save fails for good. No DOM or editor code, so it is unit-tested with a fake clock.
import type { ApplyChangesRequest, ApplyChangesResult } from '@mynote/model';
import type { BridgeError, BridgeResult } from '../../../shared/bridge';

/** A batch taken from the dirty set. Exactly one of `commit` / `rollback` is called. */
export interface PreparedBatch {
  request: ApplyChangesRequest;
  /** The store acknowledged it: record sort keys and contents. */
  commit(): void;
  /** It failed for good: put its blocks back into the dirty set for a later retry. */
  rollback(): void;
}

export type SaveStatus =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'saved' }
  | { state: 'error'; error: BridgeError; permanent: boolean };

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface SaveQueueOptions {
  /** Takes the dirty set and builds a batch; null when nothing is pending. May throw. */
  build(): PreparedBatch | null;
  send(request: ApplyChangesRequest): Promise<BridgeResult<ApplyChangesResult>>;
  onStatus(status: SaveStatus): void;
  /** Writes the editor's document to a recovery file. */
  writeRecovery(): Promise<void>;
  /** Removes the recovery file once everything is saved again. */
  discardRecovery(): Promise<void>;
  clock: Clock;
  debounceMs?: number;
  maxWaitMs?: number;
  /** Delays before each automatic retry; when they run out the failure is permanent. */
  retryDelaysMs?: readonly number[];
}

/** Errors that a resend cannot fix. */
const PERMANENT_CODES = new Set([
  'invalid-request',
  'invalid-change',
  'batch-conflict',
  'not-found',
]);

export class SaveQueue {
  private status: SaveStatus = { state: 'idle' };
  private timer: unknown = null;
  private firstChangeAt: number | null = null;
  /** A batch that was sent and failed with a transient error; resent as is (same batch ID). */
  private pending: PreparedBatch | null = null;
  private attempts = 0;
  private running: Promise<boolean> | null = null;
  private recoveryWritten = false;
  private disposed = false;
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly retryDelaysMs: readonly number[];

  constructor(private readonly options: SaveQueueOptions) {
    this.debounceMs = options.debounceMs ?? 300;
    this.maxWaitMs = options.maxWaitMs ?? 2_000;
    this.retryDelaysMs = options.retryDelaysMs ?? [500, 1_000, 2_000, 4_000];
  }

  get current(): SaveStatus {
    return this.status;
  }

  /** The editor changed: schedule a flush (debounced, but never later than `maxWaitMs`). */
  notifyChange(): void {
    if (this.disposed) return;
    const now = this.options.clock.now();
    this.firstChangeAt ??= now;
    if (this.status.state !== 'error') this.setStatus({ state: 'saving' });
    // While a failed batch waits for its retry, the retry timer picks these changes up.
    if (this.pending && this.status.state === 'error') return;
    const due = Math.min(now + this.debounceMs, this.firstChangeAt + this.maxWaitMs);
    this.schedule(due - now);
  }

  /** Saves everything pending now. Resolves true when all of it is acknowledged. */
  flush(): Promise<boolean> {
    this.cancelTimer();
    if (this.running) {
      // Run again after the current pass so changes made meanwhile are included.
      return this.running.then(() => this.flush());
    }
    const run = this.run().finally(() => {
      this.running = null;
    });
    this.running = run;
    return run;
  }

  /** Manual retry (the "Retry" button): starts over with fresh attempts. */
  retry(): Promise<boolean> {
    this.attempts = 0;
    return this.flush();
  }

  /** Before the window closes: one immediate attempt, then a recovery file if it failed. */
  async flushBeforeClose(): Promise<void> {
    this.attempts = this.retryDelaysMs.length; // no automatic retries now
    const saved = await this.flush();
    if (!saved && !this.recoveryWritten) await this.writeRecovery();
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTimer();
  }

  private async run(): Promise<boolean> {
    for (;;) {
      let batch: PreparedBatch | null;
      try {
        batch = this.pending ?? this.options.build();
      } catch (error) {
        await this.fail({ code: 'internal', message: errorMessage(error) }, null, true);
        return false;
      }
      if (!batch) {
        this.firstChangeAt = null;
        if (this.status.state !== 'idle' || this.recoveryWritten) await this.settled();
        return true;
      }
      if (this.status.state !== 'error') this.setStatus({ state: 'saving' });
      let result: BridgeResult<ApplyChangesResult>;
      try {
        result = await this.options.send(batch.request);
      } catch (error) {
        result = { ok: false, error: { code: 'internal', message: errorMessage(error) } };
      }
      if (!result.ok) {
        const permanent =
          PERMANENT_CODES.has(result.error.code) || this.attempts >= this.retryDelaysMs.length;
        await this.fail(result.error, batch, permanent);
        return false;
      }
      batch.commit();
      this.pending = null;
      this.attempts = 0;
      // Loop: changes made while this batch was in flight go out next.
    }
  }

  private async settled(): Promise<void> {
    this.setStatus({ state: 'saved' });
    if (this.recoveryWritten) {
      this.recoveryWritten = false;
      await this.options.discardRecovery().catch(() => undefined);
    }
  }

  private async fail(
    error: BridgeError,
    batch: PreparedBatch | null,
    permanent: boolean,
  ): Promise<void> {
    this.setStatus({ state: 'error', error, permanent });
    if (!permanent && batch) {
      this.pending = batch;
      const delay = this.retryDelaysMs[this.attempts]!;
      this.attempts += 1;
      this.schedule(delay);
      return;
    }
    // Permanent: the dirty set keeps the blocks; the user can retry, and nothing is lost.
    if (batch) {
      batch.rollback();
      this.pending = null;
    }
    await this.writeRecovery();
  }

  private async writeRecovery(): Promise<void> {
    try {
      await this.options.writeRecovery();
      this.recoveryWritten = true;
    } catch (error) {
      console.error('[editor] the recovery file could not be written', error);
    }
  }

  private schedule(delayMs: number): void {
    this.cancelTimer();
    this.timer = this.options.clock.setTimeout(
      () => {
        this.timer = null;
        void this.flush();
      },
      Math.max(0, delayMs),
    );
  }

  private cancelTimer(): void {
    if (this.timer !== null) {
      this.options.clock.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private setStatus(status: SaveStatus): void {
    this.status = status;
    if (!this.disposed) this.options.onStatus(status);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
