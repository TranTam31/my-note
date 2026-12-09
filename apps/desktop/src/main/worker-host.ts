import { Worker } from 'node:worker_threads';
import type {
  BridgeResult,
  InternalOperationName,
  LockProgress,
  InternalOperations,
  WorkerMessage,
  WorkerOperationName,
  WorkerRequest,
} from '../shared/bridge';
import type { WorkerConfig } from '../worker/index';

const REQUEST_TIMEOUT_MS = 30_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

interface Pending {
  resolve: (result: BridgeResult<unknown>) => void;
  timer: NodeJS.Timeout;
}

/** Starts the data worker and turns its messages into request/response promises. */
export class WorkerHost {
  private worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private exited = false;
  /** Receives progress while the password lock is turned on or off. */
  onProgress: ((progress: LockProgress) => void) | null = null;

  constructor(
    private readonly entry: string,
    private config: WorkerConfig,
  ) {
    this.worker = this.start(config);
  }

  /** The workspace folder the worker has open (or tried to open). */
  get workspaceDir(): string {
    return this.config.workspaceDir;
  }

  private start(config: WorkerConfig): Worker {
    const worker = new Worker(this.entry, { workerData: config });
    this.exited = false;
    worker.on('message', (message: WorkerMessage) => {
      if (message.kind === 'progress') {
        this.onProgress?.(message.progress);
        return;
      }
      if (message.kind !== 'response') return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(message.id);
      pending.resolve(message.result);
    });
    worker.on('error', (error) => {
      console.error('[main] data worker failed', error);
      if (worker === this.worker) this.failAll('The data worker stopped unexpectedly.');
    });
    worker.on('exit', () => {
      if (worker !== this.worker) return;
      this.exited = true;
      this.failAll('The data worker is not running.');
    });
    return worker;
  }

  /**
   * Closes the open workspace and starts a worker on another one (switching workspaces). Requests
   * still waiting on the old worker fail.
   */
  async restart(config: WorkerConfig): Promise<void> {
    await this.shutdown();
    this.failAll('The workspace was switched.');
    this.config = config;
    this.worker = this.start(config);
  }

  /** A worker operation only the main process uses (§4.1), with its result type. */
  requestInternal<K extends InternalOperationName>(
    op: K,
    payload: InternalOperations[K]['payload'],
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<BridgeResult<InternalOperations[K]['result']>> {
    return this.request(op, payload, timeoutMs) as Promise<
      BridgeResult<InternalOperations[K]['result']>
    >;
  }

  request(
    op: WorkerOperationName | InternalOperationName,
    payload: unknown,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<BridgeResult<unknown>> {
    if (this.exited) {
      return Promise.resolve(fail('worker-unavailable', 'The data worker is not running.'));
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(fail('timeout', 'The data worker did not answer in time.'));
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.post({ kind: 'request', id, op, payload });
    });
  }

  /** Asks the worker to close the workspace (releasing its lock), then waits for it to exit. */
  async shutdown(): Promise<void> {
    if (this.exited) return;
    const exited = new Promise<void>((resolve) => this.worker.once('exit', () => resolve()));
    this.post({ kind: 'shutdown' });
    const timeout = new Promise<'timeout'>((resolve) =>
      setTimeout(() => resolve('timeout'), SHUTDOWN_TIMEOUT_MS),
    );
    if ((await Promise.race([exited, timeout])) === 'timeout') {
      console.error('[main] data worker did not close in time; terminating it');
      await this.worker.terminate();
    }
  }

  private post(message: WorkerRequest) {
    this.worker.postMessage(message);
  }

  private failAll(message: string) {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve(fail('worker-unavailable', message));
      this.pending.delete(id);
    }
  }
}

function fail(code: string, message: string): BridgeResult<never> {
  return { ok: false, error: { code, message } };
}
