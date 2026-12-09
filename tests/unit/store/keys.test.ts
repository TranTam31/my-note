// Keys of the password lock (ARCHITECTURE.md §4.3, PLAN.md P9.1): the data key is wrapped by the
// password and by the recovery key with scrypt and AES-256-GCM; a wrong secret, a changed
// parameter or a changed byte refuses it. Asset files are encrypted with keys derived from it.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createDataKey,
  createKeyFile,
  createRecoveryKey,
  decryptAsset,
  deriveWorkspaceKeys,
  encryptAsset,
  assetFileName,
  formatRecoveryKey,
  isRecoveryKey,
  normalizeRecoveryKey,
  openKeyFile,
  parseKeyFile,
  StoreError,
  unwrapDataKey,
  wrapDataKey,
  type ScryptParams,
} from '@mynote/store';

/** Cheap enough for tests; the app uses N = 2^17. */
const FAST: ScryptParams = { N: 2 ** 10, r: 8, p: 1 };

async function refused(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StoreError);
  expect((error as StoreError).code).toBe(code);
}

describe('wrapping the data key', () => {
  it('unwraps with the same password, Unicode forms included', async () => {
    const dataKey = createDataKey();
    // "Mật khẩu" typed with combining marks (NFD) opens what was wrapped in NFC.
    const wrapped = await wrapDataKey(dataKey, { password: 'Mật khẩu 2026' }, FAST);
    expect(wrapped).toMatchObject({ kdf: 'scrypt', N: FAST.N, r: 8, p: 1 });
    const nfd = 'Mật khẩu 2026'.normalize('NFD');
    expect((await unwrapDataKey(wrapped, { password: nfd })).equals(dataKey)).toBe(true);
  });

  it('refuses a wrong password', async () => {
    const wrapped = await wrapDataKey(createDataKey(), { password: 'right horse' }, FAST);
    await refused(unwrapDataKey(wrapped, { password: 'wrong horse' }), 'wrong-password');
  });

  it('refuses when a stored parameter or byte was changed', async () => {
    const wrapped = await wrapDataKey(createDataKey(), { password: 'battery' }, FAST);
    await refused(
      unwrapDataKey({ ...wrapped, N: FAST.N * 2 }, { password: 'battery' }),
      'wrong-password',
    );
    await refused(unwrapDataKey({ ...wrapped, r: 4 }, { password: 'battery' }), 'wrong-password');
    const salt = Buffer.from(wrapped.salt, 'base64');
    salt[0] = salt[0]! ^ 1;
    await refused(
      unwrapDataKey({ ...wrapped, salt: salt.toString('base64') }, { password: 'battery' }),
      'wrong-password',
    );
    const data = Buffer.from(wrapped.data, 'base64');
    data[3] = data[3]! ^ 0x80;
    await refused(
      unwrapDataKey({ ...wrapped, data: data.toString('base64') }, { password: 'battery' }),
      'wrong-password',
    );
  });

  it('keeps the password and recovery wrappings apart', async () => {
    const dataKey = createDataKey();
    const recoveryKey = createRecoveryKey();
    const file = await createKeyFile(dataKey, { password: 'correct staple', recoveryKey }, FAST);
    expect((await openKeyFile(file, { password: 'correct staple' })).equals(dataKey)).toBe(true);
    // Typed in lower case without dashes, it still opens.
    const typed = normalizeRecoveryKey(recoveryKey).toLowerCase();
    expect((await openKeyFile(file, { recoveryKey: typed })).equals(dataKey)).toBe(true);
    // The password wrapping does not open with the recovery key's text, nor the other way round.
    await refused(openKeyFile(file, { password: recoveryKey }), 'wrong-password');
    await refused(
      openKeyFile({ ...file, recovery: file.password }, { recoveryKey }),
      'wrong-password',
    );
    // A key file whose ID does not name its key is damaged.
    await refused(
      openKeyFile({ ...file, keyId: '0'.repeat(32) }, { password: 'correct staple' }),
      'invalid-keys',
    );
  });

  it('never stores the password or the data key', async () => {
    const dataKey = createDataKey();
    const file = await createKeyFile(
      dataKey,
      { password: 'visible-password-text', recoveryKey: createRecoveryKey() },
      FAST,
    );
    const text = JSON.stringify(file);
    expect(text).not.toContain('visible-password-text');
    expect(text).not.toContain(dataKey.toString('base64'));
    expect(text).not.toContain(dataKey.toString('hex'));
  });
});

describe('key files', () => {
  it('parses what it writes and refuses damaged or newer files', async () => {
    const file = await createKeyFile(
      createDataKey(),
      { password: 'p4ssword!', recoveryKey: createRecoveryKey() },
      FAST,
    );
    expect(parseKeyFile(JSON.stringify(file))).toEqual(file);
    expect(() => parseKeyFile('{not json')).toThrow(StoreError);
    expect(() => parseKeyFile(JSON.stringify({ ...file, keyId: 'short' }))).toThrow(/damaged/);
    expect(() => parseKeyFile(JSON.stringify({ ...file, version: 99 }))).toThrow(/newer/);
    // A crafted file cannot ask scrypt for gigabytes of memory.
    expect(() =>
      parseKeyFile(JSON.stringify({ ...file, password: { ...file.password, N: 2 ** 24 } })),
    ).toThrow(StoreError);
  });
});

describe('recovery keys', () => {
  it('are 24 characters without look-alikes, in six groups', () => {
    for (let i = 0; i < 50; i++) {
      const key = createRecoveryKey();
      expect(key).toMatch(/^([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/);
      expect(isRecoveryKey(key)).toBe(true);
    }
    expect(formatRecoveryKey('k7qm 2xd9hp4r')).toBe('K7QM-2XD9-HP4R');
    expect(isRecoveryKey('K7QM-2XD9')).toBe(false);
    // O and 0, I and 1 are not in the alphabet.
    expect(isRecoveryKey('O'.repeat(24))).toBe(false);
  });
});

describe('asset encryption', () => {
  const keys = deriveWorkspaceKeys(createDataKey());
  const bytes = new TextEncoder().encode('ảnh chụp màn hình '.repeat(100));
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  it('round-trips and hides the content and the plain hash', () => {
    const file = encryptAsset(bytes, sha256, keys.assets);
    expect(file.subarray(0, 4).toString()).toBe('MNE1');
    expect(file.includes(Buffer.from('ảnh chụp'))).toBe(false);
    expect(decryptAsset(file, sha256, keys.assets)?.equals(Buffer.from(bytes))).toBe(true);
    const name = assetFileName(sha256, keys.assets);
    expect(name).toMatch(/^[0-9a-f]{64}$/);
    expect(name).not.toBe(sha256);
    expect(assetFileName(sha256, null)).toBe(sha256);
  });

  it('refuses another key, another asset’s hash, or a changed byte', () => {
    const file = encryptAsset(bytes, sha256, keys.assets);
    const other = deriveWorkspaceKeys(createDataKey());
    expect(decryptAsset(file, sha256, other.assets)).toBeNull();
    expect(decryptAsset(file, 'f'.repeat(64), keys.assets)).toBeNull();
    const changed = Buffer.from(file);
    changed[40] = changed[40]! ^ 1;
    expect(decryptAsset(changed, sha256, keys.assets)).toBeNull();
    expect(decryptAsset(file.subarray(0, 10), sha256, keys.assets)).toBeNull();
  });

  it('derives a different key for every purpose', () => {
    const all = [keys.database, keys.assets.cipher, keys.assets.name, keys.recoveryFiles];
    expect(new Set(all.map((k) => k.toString('hex'))).size).toBe(4);
    expect(keys.keyId).toMatch(/^[0-9a-f]{32}$/);
  });
});
