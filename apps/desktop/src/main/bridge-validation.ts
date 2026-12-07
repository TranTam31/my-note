import { z } from 'zod';
import type { BridgeResult, OperationName } from '../shared/bridge';

/** Payload schema of every operation. The main process validates before forwarding (§4.1). */
const payloadSchemas: { [K in OperationName]: z.ZodType } = {
  ping: z.object({}).strict(),
};

export type ValidRequest = { op: OperationName; payload: unknown };

export function validateRequest(op: unknown, payload: unknown): BridgeResult<ValidRequest> {
  if (typeof op !== 'string' || !Object.hasOwn(payloadSchemas, op)) {
    return invalid('Unknown operation.');
  }
  const name = op as OperationName;
  const parsed = payloadSchemas[name].safeParse(payload);
  if (!parsed.success) return invalid(`Invalid payload for ${name}.`);
  return { ok: true, value: { op: name, payload: parsed.data } };
}

function invalid(message: string): BridgeResult<never> {
  return { ok: false, error: { code: 'invalid-request', message } };
}
