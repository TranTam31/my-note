import type {
  BridgeError,
  BridgeResult,
  MyNoteBridge,
  OperationName,
  Payload,
  Result,
} from '../../shared/bridge';

declare global {
  interface Window {
    /** Set by the preload in the desktop app; absent in the browser preview (`pnpm dev:web`). */
    mynote?: MyNoteBridge;
  }
}

export const bridge: MyNoteBridge | undefined = window.mynote;

const NO_BRIDGE: BridgeError = {
  code: 'no-bridge',
  message: 'No data worker in the browser preview.',
};

/** A bridge call as a result, never throwing (save queues decide what a failure means). */
export function request<K extends OperationName>(
  op: K,
  payload: Payload<K>,
): Promise<BridgeResult<Result<K>>> {
  if (!bridge) return Promise.resolve({ ok: false, error: NO_BRIDGE });
  return bridge.call(op, payload);
}

/** A failed bridge call, carrying the error to show. */
export class BridgeFailure extends Error {
  constructor(readonly error: BridgeError) {
    super(error.message);
    this.name = 'BridgeFailure';
  }
}

/** A bridge call that resolves to its value or throws a `BridgeFailure`. */
export async function call<K extends OperationName>(
  op: K,
  payload: Payload<K>,
): Promise<Result<K>> {
  const result = await request(op, payload);
  if (!result.ok) throw new BridgeFailure(result.error);
  return result.value;
}

/** The message to show for any error thrown by a bridge call or by MyNote code. */
export function errorMessage(error: unknown): string {
  if (error instanceof BridgeFailure) return error.error.message;
  return error instanceof Error ? error.message : String(error);
}
