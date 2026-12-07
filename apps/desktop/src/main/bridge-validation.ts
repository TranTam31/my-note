import { applyChangesRequestSchema } from '@mynote/model';
import { z } from 'zod';
import type { BridgeResult, OperationName } from '../shared/bridge';

const empty = z.object({}).strict();
const id = z.uuid();

/** Largest recovery document accepted, as JSON (a 10,000-block page is a few megabytes). */
export const MAX_RECOVERY_BYTES = 64 * 1024 * 1024;

/** Payload schema of every operation. The main process validates before forwarding (§4.1). */
const payloadSchemas: { [K in OperationName]: z.ZodType } = {
  ping: empty,
  'workspace.info': empty,
  'blocks.loadTree': z.object({ rootId: id }).strict(),
  'blocks.applyChanges': applyChangesRequestSchema,
  'recovery.save': z
    .object({
      pageId: id,
      savedAt: z.number().int().nonnegative(),
      blocks: z.array(z.unknown()).max(100_000),
    })
    .strict(),
  'recovery.list': empty,
  'recovery.discard': z.object({ pageId: id }).strict(),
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
