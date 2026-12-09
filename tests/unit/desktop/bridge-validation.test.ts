import { describe, expect, it } from 'vitest';
import { validateRequest } from '../../../apps/desktop/src/main/bridge-validation';

describe('bridge request validation', () => {
  it('accepts a known operation with a valid payload', () => {
    expect(validateRequest('ping', {})).toEqual({ ok: true, value: { op: 'ping', payload: {} } });
  });

  it('refuses unknown operations, including inherited property names', () => {
    for (const op of ['nope', 'toString', '__proto__', 42, null]) {
      expect(validateRequest(op, {})).toMatchObject({
        ok: false,
        error: { code: 'invalid-request' },
      });
    }
  });

  it('refuses payloads that do not match the schema', () => {
    expect(validateRequest('ping', { extra: true })).toMatchObject({ ok: false });
    expect(validateRequest('ping', 'text')).toMatchObject({ ok: false });
    expect(validateRequest('ping', undefined)).toMatchObject({ ok: false });
  });

  it('caps clipboard text at 1,000,000 characters', () => {
    expect(validateRequest('clipboard.writeText', { text: 'const a = 1;' })).toMatchObject({
      ok: true,
    });
    expect(validateRequest('clipboard.writeText', { text: 'x'.repeat(1_000_001) })).toMatchObject({
      ok: false,
    });
    expect(validateRequest('clipboard.writeText', { text: 1 })).toMatchObject({ ok: false });
  });
});
