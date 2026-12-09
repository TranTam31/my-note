// Keys of the password lock (ARCHITECTURE.md §4.3). A random data key encrypts the workspace; it
// is stored only wrapped: once with a key stretched from the password (scrypt) and once with one
// stretched from the recovery key. Both wrappings, their salts and scrypt parameters live in
// `mynote.keys.json` beside the database, which never holds the password or the data key itself.
// Every key MyNote uses is derived from the data key with HKDF, one per purpose.
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { StoreError } from './errors';

export const KEYS_FILE = 'mynote.keys.json';
export const KEYS_FORMAT = 'mynote-keys';
export const KEYS_VERSION = 1;

/** scrypt cost. N = 2^17, r = 8 takes about 128 MiB and a few hundred milliseconds. */
export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}
export const DEFAULT_SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 };

const DATA_KEY_BYTES = 32;
const b64 = z
  .string()
  .regex(/^[A-Za-z0-9+/]*={0,2}$/)
  .max(512);

const wrappedSchema = z.object({
  kdf: z.literal('scrypt'),
  // Bounded so a crafted file cannot ask for gigabytes of memory.
  N: z
    .number()
    .int()
    .min(2 ** 10)
    .max(2 ** 20)
    .refine((n) => (n & (n - 1)) === 0, 'a power of two'),
  r: z.number().int().min(1).max(32),
  p: z.number().int().min(1).max(16),
  salt: b64,
  iv: b64,
  tag: b64,
  data: b64,
});
export type WrappedKey = z.infer<typeof wrappedSchema>;

const keyFileSchema = z.object({
  format: z.literal(KEYS_FORMAT),
  version: z.number().int().positive(),
  /** Names the data key without revealing it: the same key in a backup and a workspace. */
  keyId: z.string().regex(/^[0-9a-f]{32}$/),
  password: wrappedSchema,
  recovery: wrappedSchema,
});
export type KeyFile = z.infer<typeof keyFileSchema>;

/** What unlocks the data key: the password, or the recovery key. */
export type Secret = { password: string } | { recoveryKey: string };

/** Keys for asset files: one encrypts them, the other names them. */
export interface AssetKeys {
  readonly cipher: Buffer;
  readonly name: Buffer;
}

/** Every key an unlocked workspace uses, derived from the data key. */
export interface WorkspaceKeys {
  /** The SQLite3 Multiple Ciphers key of the database. */
  readonly database: Buffer;
  readonly assets: AssetKeys;
  /** Handed to the main process, which encrypts recovery files with it (§8.4). */
  readonly recoveryFiles: Buffer;
  readonly keyId: string;
}

const derive = (dataKey: Buffer, info: string, length = 32) =>
  Buffer.from(hkdfSync('sha256', dataKey, Buffer.alloc(0), `mynote/${info}`, length));

export function deriveWorkspaceKeys(dataKey: Buffer): WorkspaceKeys {
  if (dataKey.length !== DATA_KEY_BYTES) throw new Error('A data key is 32 bytes.');
  return {
    database: derive(dataKey, 'database'),
    assets: { cipher: derive(dataKey, 'asset-cipher'), name: derive(dataKey, 'asset-name') },
    recoveryFiles: derive(dataKey, 'recovery-files'),
    keyId: derive(dataKey, 'key-id', 16).toString('hex'),
  };
}

export function createDataKey(): Buffer {
  return randomBytes(DATA_KEY_BYTES);
}

// ---------------------------------------------------------------------------------------------
// Recovery key: 24 characters from 32 without look-alikes (no I, O, 0 or 1), shown in six groups
// of four. 24 × 5 bits = 120 bits.

const RECOVERY_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECOVERY_LENGTH = 24;

/** A new recovery key, formatted `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`. */
export function createRecoveryKey(): string {
  let key = '';
  for (let i = 0; i < RECOVERY_LENGTH; i++) key += RECOVERY_CHARS[randomInt(RECOVERY_CHARS.length)];
  return formatRecoveryKey(key);
}

/** Upper case, spaces and dashes removed: what the person typed, as the key it should be. */
export function normalizeRecoveryKey(typed: string): string {
  return typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function formatRecoveryKey(typed: string): string {
  return normalizeRecoveryKey(typed).replace(/(.{4})(?=.)/g, '$1-');
}

export function isRecoveryKey(typed: string): boolean {
  const key = normalizeRecoveryKey(typed);
  return key.length === RECOVERY_LENGTH && [...key].every((c) => RECOVERY_CHARS.includes(c));
}

// ---------------------------------------------------------------------------------------------
// Wrapping

function scrypt(secret: Buffer, salt: Buffer, params: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      secret,
      salt,
      32,
      { N: params.N, r: params.r, p: params.p, maxmem: 256 * params.N * params.r + 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/** The bytes a secret stands for: passwords in Unicode NFC, recovery keys normalized. */
function secretBytes(secret: Secret): Buffer {
  return 'password' in secret
    ? Buffer.from(secret.password.normalize('NFC'), 'utf8')
    : Buffer.from(normalizeRecoveryKey(secret.recoveryKey), 'utf8');
}

const purpose = (secret: Secret) => ('password' in secret ? 'password' : 'recovery');
const aad = (kind: 'password' | 'recovery') => Buffer.from(`mynote-keys/v1/${kind}`);

/** Wraps the data key with a secret: scrypt, then AES-256-GCM. */
export async function wrapDataKey(
  dataKey: Buffer,
  secret: Secret,
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<WrappedKey> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const wrappingKey = await scrypt(secretBytes(secret), salt, params);
  const cipher = createCipheriv('aes-256-gcm', wrappingKey, iv);
  cipher.setAAD(aad(purpose(secret)));
  const data = Buffer.concat([cipher.update(dataKey), cipher.final()]);
  wrappingKey.fill(0);
  return {
    kdf: 'scrypt',
    ...params,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

/** Unwraps the data key, or throws `wrong-password` when the secret does not open it. */
export async function unwrapDataKey(wrapped: WrappedKey, secret: Secret): Promise<Buffer> {
  const wrappingKey = await scrypt(secretBytes(secret), Buffer.from(wrapped.salt, 'base64'), {
    N: wrapped.N,
    r: wrapped.r,
    p: wrapped.p,
  });
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      wrappingKey,
      Buffer.from(wrapped.iv, 'base64'),
    );
    decipher.setAAD(aad(purpose(secret)));
    decipher.setAuthTag(Buffer.from(wrapped.tag, 'base64'));
    const key = Buffer.concat([
      decipher.update(Buffer.from(wrapped.data, 'base64')),
      decipher.final(),
    ]);
    if (key.length !== DATA_KEY_BYTES) throw new Error('bad length');
    return key;
  } catch {
    throw new StoreError(
      'wrong-password',
      'password' in secret
        ? 'That password is not right.'
        : 'That recovery key does not open this workspace.',
    );
  } finally {
    wrappingKey.fill(0);
  }
}

/** A new key file: the data key wrapped by the password and by the recovery key. */
export async function createKeyFile(
  dataKey: Buffer,
  secrets: { password: string; recoveryKey: string },
  params: ScryptParams = DEFAULT_SCRYPT,
): Promise<KeyFile> {
  const [password, recovery] = await Promise.all([
    wrapDataKey(dataKey, { password: secrets.password }, params),
    wrapDataKey(dataKey, { recoveryKey: secrets.recoveryKey }, params),
  ]);
  return {
    format: KEYS_FORMAT,
    version: KEYS_VERSION,
    keyId: deriveWorkspaceKeys(dataKey).keyId,
    password,
    recovery,
  };
}

/** Unwraps the data key from a key file with either secret, and checks it is the file's key. */
export async function openKeyFile(file: KeyFile, secret: Secret): Promise<Buffer> {
  const wrapped = 'password' in secret ? file.password : file.recovery;
  const dataKey = await unwrapDataKey(wrapped, secret);
  const keyId = Buffer.from(deriveWorkspaceKeys(dataKey).keyId, 'hex');
  if (!timingSafeEqual(keyId, Buffer.from(file.keyId, 'hex'))) {
    throw new StoreError('invalid-keys', 'The workspace’s key file is damaged.');
  }
  return dataKey;
}

/** Parses a key file's text; throws `invalid-keys` when it is not one MyNote can read. */
export function parseKeyFile(text: string): KeyFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new StoreError('invalid-keys', 'The workspace’s key file is damaged.', { cause: error });
  }
  const version = (json as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version > KEYS_VERSION) {
    throw new StoreError(
      'invalid-keys',
      'The workspace was locked by a newer version of MyNote. Update MyNote to open it.',
    );
  }
  const parsed = keyFileSchema.safeParse(json);
  if (!parsed.success) throw new StoreError('invalid-keys', 'The workspace’s key file is damaged.');
  return parsed.data;
}

/** The key file in a folder, or null when the folder has none (a plain workspace). */
export function readKeyFile(dir: string, name = KEYS_FILE): KeyFile | null {
  let text: string;
  try {
    text = readFileSync(join(dir, name), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  return parseKeyFile(text);
}

/** Writes a key file durably: to a temporary name, synced, then renamed over the old one. */
export function writeKeyFile(dir: string, file: KeyFile, name = KEYS_FILE): void {
  const target = join(dir, name);
  const temporary = `${target}.tmp`;
  const fd = openSync(temporary, 'w');
  try {
    writeSync(fd, `${JSON.stringify(file, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporary, target);
}

// ---------------------------------------------------------------------------------------------
// Asset files: `MNE1`, a 12-byte nonce, the AES-256-GCM ciphertext, the 16-byte tag. The plain
// SHA-256 is the additional data, so a file cannot be passed off as another asset's.

const ASSET_MAGIC = Buffer.from('MNE1');
/** Bytes an encrypted asset file adds to the plain file. */
export const ASSET_OVERHEAD = ASSET_MAGIC.length + 12 + 16;

/** The file name of an asset: its SHA-256, or a keyed hash of it when encrypted. */
export function assetFileName(sha256: string, keys: AssetKeys | null | undefined): string {
  return keys ? createHmac('sha256', keys.name).update(sha256).digest('hex') : sha256;
}

export function encryptAsset(bytes: Uint8Array, sha256: string, keys: AssetKeys): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keys.cipher, iv);
  cipher.setAAD(Buffer.from(sha256));
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([ASSET_MAGIC, iv, body, cipher.getAuthTag()]);
}

/** Decrypts an asset file; null when it is damaged or was encrypted with another key. */
export function decryptAsset(file: Uint8Array, sha256: string, keys: AssetKeys): Buffer | null {
  const buffer = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  if (buffer.length < ASSET_OVERHEAD || !buffer.subarray(0, 4).equals(ASSET_MAGIC)) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', keys.cipher, buffer.subarray(4, 16));
    decipher.setAAD(Buffer.from(sha256));
    decipher.setAuthTag(buffer.subarray(buffer.length - 16));
    return Buffer.concat([
      decipher.update(buffer.subarray(16, buffer.length - 16)),
      decipher.final(),
    ]);
  } catch {
    return null;
  }
}
