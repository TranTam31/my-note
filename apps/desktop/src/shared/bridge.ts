// Contract between the renderer, the preload bridge, the main process and the data worker.
// Types only: the renderer imports this file, so it must not pull in Node or zod code.

/** The single IPC channel the preload uses. The main process routes by operation name. */
export const BRIDGE_CHANNEL = 'mynote:request';

/** A failure the user can be told about in plain words (ARCHITECTURE.md §1 goal 8). */
export interface BridgeError {
  /** Stable machine-readable code, e.g. `workspace-locked`, `invalid-request`, `internal`. */
  code: string;
  message: string;
}

export type BridgeResult<T> = { ok: true; value: T } | { ok: false; error: BridgeError };

export interface PingResult {
  workspaceId: string;
  database: {
    sqliteVersion: string;
    cipherVersion: string;
    journalMode: string;
    fts5: boolean;
  };
}

/** Every named operation: its payload and its result. New operations are added here first. */
export interface Operations {
  ping: { payload: Record<string, never>; result: PingResult };
}

export type OperationName = keyof Operations;

/** What the preload exposes on `window.mynote`. */
export interface MyNoteBridge {
  ping(): Promise<BridgeResult<PingResult>>;
}

/** Messages between the main process and the data worker (structured clone). */
export type WorkerRequest =
  { kind: 'request'; id: number; op: OperationName; payload: unknown } | { kind: 'shutdown' };

export type WorkerMessage =
  | { kind: 'response'; id: number; result: BridgeResult<unknown> }
  | { kind: 'ready' }
  | { kind: 'closed' };
