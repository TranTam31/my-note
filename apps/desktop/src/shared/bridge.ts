// Contract between the renderer, the preload bridge, the main process and the data worker.
// Types only: the renderer imports this file, so it must not pull in Node or zod code.
import type { ApplyChangesRequest, ApplyChangesResult, BlockRow } from '@mynote/model';

/** The single IPC channel for requests. The main process routes by operation name. */
export const BRIDGE_CHANNEL = 'mynote:request';
/** Main → renderer: save everything now (the window is closing). Carries a token. */
export const FLUSH_CHANNEL = 'mynote:flush';
/** Renderer → main: the flush with this token is done (saved, or written to a recovery file). */
export const FLUSHED_CHANNEL = 'mynote:flushed';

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

export interface PageSummary {
  id: string;
  title: string;
  icon?: string;
}

export interface WorkspaceInfo {
  workspaceId: string;
  rootId: string;
  /** Top-level pages in sidebar order. */
  pages: PageSummary[];
}

export interface LoadedTree {
  root: BlockRow;
  rows: BlockRow[];
}

/** The editor's document as BlockNote reports it, kept when a save fails for good (§8.4). */
export interface RecoveryEntry {
  pageId: string;
  savedAt: number;
  /** BlockNote blocks (JSON). Restored into the editor, then saved like any edit. */
  blocks: unknown[];
}

/** Every named operation: its payload and its result. New operations are added here first. */
export interface Operations {
  ping: { payload: Record<string, never>; result: PingResult };
  'workspace.info': { payload: Record<string, never>; result: WorkspaceInfo };
  'blocks.loadTree': { payload: { rootId: string }; result: LoadedTree };
  'blocks.applyChanges': { payload: ApplyChangesRequest; result: ApplyChangesResult };
  'recovery.save': { payload: RecoveryEntry; result: null };
  'recovery.list': { payload: Record<string, never>; result: RecoveryEntry[] };
  'recovery.discard': { payload: { pageId: string }; result: null };
}

export type OperationName = keyof Operations;

/** Operations answered by the main process itself; every other operation goes to the worker. */
export const MAIN_OPERATIONS = ['recovery.save', 'recovery.list', 'recovery.discard'] as const;
export type MainOperationName = (typeof MAIN_OPERATIONS)[number];
export type WorkerOperationName = Exclude<OperationName, MainOperationName>;

type Call<K extends OperationName> = (
  ...args: Operations[K]['payload'] extends Record<string, never> ? [] : [Operations[K]['payload']]
) => Promise<BridgeResult<Operations[K]['result']>>;

/** What the preload exposes on `window.mynote`. */
export interface MyNoteBridge {
  ping: Call<'ping'>;
  workspaceInfo: Call<'workspace.info'>;
  loadTree: Call<'blocks.loadTree'>;
  applyChanges: Call<'blocks.applyChanges'>;
  saveRecovery: Call<'recovery.save'>;
  listRecovery: Call<'recovery.list'>;
  discardRecovery: Call<'recovery.discard'>;
  /** Registers the function the main process calls before the window closes. */
  onFlushRequest(handler: () => Promise<void>): void;
}

/** Messages between the main process and the data worker (structured clone). */
export type WorkerRequest =
  { kind: 'request'; id: number; op: WorkerOperationName; payload: unknown } | { kind: 'shutdown' };

export type WorkerMessage =
  | { kind: 'response'; id: number; result: BridgeResult<unknown> }
  | { kind: 'ready' }
  | { kind: 'closed' };
