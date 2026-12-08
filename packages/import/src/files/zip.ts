// Safe ZIP reader (ARCHITECTURE.md §11.2). An archive is read through random access, never
// extracted to disk by name: the central directory is checked as a whole before any entry is
// read, and each entry is inflated in memory, bounded, and checked against its size and CRC.
// Names are only ever looked up, never used as paths, but unsafe ones are refused anyway.
// What it refuses: absolute, drive-letter, UNC and `..` names; duplicate names; encrypted
// entries; compression other than stored and deflate; entries that overlap; and archives past
// the count, size or expansion-ratio limits.
import { promisify } from 'node:util';
import { crc32, inflateRaw } from 'node:zlib';

const inflateRawAsync = promisify(inflateRaw);

export const ZIP_LIMITS = {
  /** Entries in the central directory, folders included. */
  maxEntries: 100_000,
  /** Uncompressed size of one entry. */
  maxEntryBytes: 512 * 1024 * 1024,
  /** Uncompressed size of all entries together. */
  maxTotalBytes: 16 * 1024 * 1024 * 1024,
  /** Uncompressed / compressed size, checked for entries larger than `ratioFloorBytes`. */
  maxRatio: 200,
  ratioFloorBytes: 1024 * 1024,
  /** Length of one entry name in bytes, and the number of folders in it. */
  maxNameBytes: 1024,
  maxDepth: 64,
};

export type ZipLimits = typeof ZIP_LIMITS;

export type ZipErrorCode =
  | 'not-zip'
  | 'corrupt'
  | 'too-many-entries'
  | 'too-large'
  | 'ratio'
  | 'unsafe-name'
  | 'duplicate-name'
  | 'encrypted'
  | 'unsupported-compression'
  | 'overlap'
  | 'crc';

export class ZipError extends Error {
  constructor(
    readonly code: ZipErrorCode,
    message: string,
    /** The entry the error is about, when there is one. */
    readonly entryName?: string,
  ) {
    super(message);
    this.name = 'ZipError';
  }
}

/** Random access to the archive's bytes: a buffer in tests, a file handle in the worker. */
export interface ZipSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface ZipEntry {
  /** The name with `/` separators, NFC-normalized, without a trailing slash for folders. */
  readonly name: string;
  readonly isDirectory: boolean;
  /** Uncompressed size, as declared and later verified. */
  readonly size: number;
  readonly compressedSize: number;
  readonly method: 0 | 8;
  readonly crc32: number;
  /** Offset of the local file header. */
  readonly offset: number;
}

export interface ZipArchive {
  /** Every entry, in central-directory order. */
  readonly entries: readonly ZipEntry[];
  /** Entries by name (files and folders). */
  get(name: string): ZipEntry | undefined;
  /** The entry's bytes, inflated, checked against the declared size and CRC. */
  read(entry: ZipEntry): Promise<Uint8Array>;
}

/** A source over bytes already in memory. */
export function bufferSource(bytes: Uint8Array): ZipSource {
  return {
    size: bytes.length,
    read: (offset, length) => Promise.resolve(bytes.subarray(offset, offset + length)),
  };
}

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_EOCD64_LOCATOR = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const LOCAL_HEADER_SIZE = 30;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8 = 0x0800;
const FLAG_STRONG_ENCRYPTION = 0x0040;

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function u64(data: DataView, at: number): number {
  const value = data.getBigUint64(at, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new ZipError('too-large', 'A size or offset is too large.');
  return Number(value);
}

async function readExact(source: ZipSource, offset: number, length: number): Promise<Uint8Array> {
  if (offset < 0 || length < 0 || offset + length > source.size) {
    throw new ZipError('corrupt', 'The archive points outside itself.');
  }
  const bytes = await source.read(offset, length);
  if (bytes.length !== length) throw new ZipError('corrupt', 'The archive ended early.');
  return bytes;
}

/** Code page 437, the ZIP default for names without the UTF-8 flag (bytes 0x80–0xFF). */
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

function decodeName(bytes: Uint8Array, utf8: boolean): string {
  if (utf8) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      throw new ZipError('unsafe-name', 'An entry name is not valid UTF-8.');
    }
  }
  let name = '';
  for (const byte of bytes)
    name += byte < 0x80 ? String.fromCharCode(byte) : CP437_HIGH[byte - 0x80];
  return name;
}

/**
 * Checks an entry name and returns it normalized, or throws `unsafe-name`. Backslashes count as
 * separators (some Windows tools write them), so `..\x` is caught too.
 */
export function safeEntryName(raw: string, limits: ZipLimits = ZIP_LIMITS): string {
  const refuse = (why: string): never => {
    throw new ZipError('unsafe-name', `Unsafe entry name (${why}).`, raw);
  };
  if (raw.length === 0) refuse('empty');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(raw)) refuse('control character');
  const name = raw.replace(/\\/g, '/');
  if (name.startsWith('/')) refuse('absolute');
  if (/^[a-zA-Z]:/.test(name)) refuse('drive letter');
  const parts = name.replace(/\/$/, '').split('/');
  if (parts.length > limits.maxDepth) refuse('too deep');
  for (const part of parts) {
    if (part === '' || part === '.' || part === '..') refuse(`"${part}" segment`);
  }
  return parts.join('/').normalize('NFC');
}

async function findEnd(
  source: ZipSource,
): Promise<{ entries: number; cdSize: number; cdOffset: number }> {
  if (source.size < EOCD_SIZE) throw new ZipError('not-zip', 'The file is not a ZIP archive.');
  const tailLength = Math.min(source.size, EOCD_SIZE + MAX_COMMENT);
  const tailStart = source.size - tailLength;
  const tail = await readExact(source, tailStart, tailLength);
  const data = view(tail);
  let at = -1;
  for (let i = tail.length - EOCD_SIZE; i >= 0; i--) {
    if (
      data.getUint32(i, true) === SIG_EOCD &&
      i + EOCD_SIZE + data.getUint16(i + 20, true) === tail.length
    ) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new ZipError('not-zip', 'The file is not a ZIP archive.');
  if (data.getUint16(at + 4, true) !== 0 || data.getUint16(at + 6, true) !== 0) {
    throw new ZipError('corrupt', 'Archives split across several files are not supported.');
  }
  let entries = data.getUint16(at + 10, true);
  let cdSize = data.getUint32(at + 12, true);
  let cdOffset = data.getUint32(at + 16, true);

  // ZIP64: the locator sits right before the end record and points at the ZIP64 end record.
  if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    const locatorAt = tailStart + at - 20;
    if (locatorAt < 0) throw new ZipError('corrupt', 'The ZIP64 locator is missing.');
    const locator = view(await readExact(source, locatorAt, 20));
    if (locator.getUint32(0, true) !== SIG_EOCD64_LOCATOR) {
      throw new ZipError('corrupt', 'The ZIP64 locator is missing.');
    }
    const end64 = view(await readExact(source, u64(locator, 8), 56));
    if (end64.getUint32(0, true) !== SIG_EOCD64)
      throw new ZipError('corrupt', 'The ZIP64 end record is missing.');
    entries = u64(end64, 32);
    cdSize = u64(end64, 40);
    cdOffset = u64(end64, 48);
  }
  return { entries, cdSize, cdOffset };
}

/** Reads the ZIP64 extra field for the values the fixed header marks as 0xFFFFFFFF. */
function zip64Values(
  extra: DataView,
  wanted: { size: boolean; compressed: boolean; offset: boolean },
): { size?: number; compressed?: number; offset?: number } {
  let at = 0;
  while (at + 4 <= extra.byteLength) {
    const id = extra.getUint16(at, true);
    const length = extra.getUint16(at + 2, true);
    if (at + 4 + length > extra.byteLength) break;
    if (id === 0x0001) {
      const out: { size?: number; compressed?: number; offset?: number } = {};
      let p = at + 4;
      const next = () => {
        if (p + 8 > at + 4 + length)
          throw new ZipError('corrupt', 'The ZIP64 extra field is too short.');
        const value = u64(extra, p);
        p += 8;
        return value;
      };
      if (wanted.size) out.size = next();
      if (wanted.compressed) out.compressed = next();
      if (wanted.offset) out.offset = next();
      return out;
    }
    at += 4 + length;
  }
  throw new ZipError('corrupt', 'The ZIP64 extra field is missing.');
}

/**
 * Opens an archive: reads and checks the whole central directory, then each entry's local
 * header, before returning. Throws `ZipError` on anything it refuses.
 */
export async function openZip(
  source: ZipSource,
  limits: ZipLimits = ZIP_LIMITS,
): Promise<ZipArchive> {
  const end = await findEnd(source);
  if (end.entries > limits.maxEntries) {
    throw new ZipError(
      'too-many-entries',
      `The archive has more than ${limits.maxEntries} entries.`,
    );
  }
  const cd = await readExact(source, end.cdOffset, end.cdSize);
  const data = view(cd);
  const entries: ZipEntry[] = [];
  const byName = new Map<string, ZipEntry>();
  const folded = new Set<string>();
  let total = 0;
  let at = 0;

  for (let i = 0; i < end.entries; i++) {
    if (at + 46 > cd.length || data.getUint32(at, true) !== SIG_CENTRAL) {
      throw new ZipError('corrupt', 'The central directory is damaged.');
    }
    const flags = data.getUint16(at + 8, true);
    const method = data.getUint16(at + 10, true);
    const crc = data.getUint32(at + 16, true);
    let compressedSize = data.getUint32(at + 20, true);
    let size = data.getUint32(at + 24, true);
    const nameLength = data.getUint16(at + 28, true);
    const extraLength = data.getUint16(at + 30, true);
    const commentLength = data.getUint16(at + 32, true);
    const diskStart = data.getUint16(at + 34, true);
    let offset = data.getUint32(at + 42, true);
    const recordEnd = at + 46 + nameLength + extraLength + commentLength;
    if (recordEnd > cd.length) throw new ZipError('corrupt', 'The central directory is damaged.');
    if (nameLength > limits.maxNameBytes)
      throw new ZipError('unsafe-name', 'An entry name is too long.');

    const rawName = decodeName(
      cd.subarray(at + 46, at + 46 + nameLength),
      (flags & FLAG_UTF8) !== 0,
    );
    if (size === 0xffffffff || compressedSize === 0xffffffff || offset === 0xffffffff) {
      const extra = new DataView(cd.buffer, cd.byteOffset + at + 46 + nameLength, extraLength);
      const values = zip64Values(extra, {
        size: size === 0xffffffff,
        compressed: compressedSize === 0xffffffff,
        offset: offset === 0xffffffff,
      });
      size = values.size ?? size;
      compressedSize = values.compressed ?? compressedSize;
      offset = values.offset ?? offset;
    }
    at = recordEnd;

    if (diskStart !== 0 && diskStart !== 0xffff) {
      throw new ZipError(
        'corrupt',
        'Archives split across several files are not supported.',
        rawName,
      );
    }
    const name = safeEntryName(rawName, limits);
    const isDirectory = /[/\\]$/.test(rawName);
    if (flags & (FLAG_ENCRYPTED | FLAG_STRONG_ENCRYPTION)) {
      throw new ZipError('encrypted', 'Encrypted entries are not supported.', name);
    }
    if (method !== 0 && method !== 8) {
      throw new ZipError(
        'unsupported-compression',
        `Compression method ${method} is not supported.`,
        name,
      );
    }
    if (method === 0 && size !== compressedSize) {
      throw new ZipError('corrupt', 'A stored entry has two different sizes.', name);
    }
    if (size > limits.maxEntryBytes) {
      throw new ZipError(
        'too-large',
        `An entry is larger than ${limits.maxEntryBytes} bytes.`,
        name,
      );
    }
    if (size > limits.ratioFloorBytes && size / Math.max(compressedSize, 1) > limits.maxRatio) {
      throw new ZipError('ratio', 'An entry expands too much to be a real file.', name);
    }
    total += size;
    if (total > limits.maxTotalBytes) {
      throw new ZipError(
        'too-large',
        `The archive expands to more than ${limits.maxTotalBytes} bytes.`,
      );
    }
    // Windows folds case, so `A.html` and `a.html` would be one file there.
    const key = name.toLowerCase();
    if (folded.has(key))
      throw new ZipError('duplicate-name', 'Two entries have the same name.', name);
    folded.add(key);

    const entry: ZipEntry = {
      name,
      isDirectory,
      size,
      compressedSize,
      method: method as 0 | 8,
      crc32: crc,
      offset,
    };
    entries.push(entry);
    byName.set(name, entry);
  }

  // Each entry's local header must name the same file, and entries' bytes must not overlap
  // (overlapping entries are how the smallest "zip bombs" multiply their output).
  const dataStart = new Map<ZipEntry, number>();
  for (const entry of entries) {
    const header = await readExact(source, entry.offset, LOCAL_HEADER_SIZE);
    const local = view(header);
    if (local.getUint32(0, true) !== SIG_LOCAL) {
      throw new ZipError('corrupt', 'A local file header is missing.', entry.name);
    }
    const nameLength = local.getUint16(26, true);
    const extraLength = local.getUint16(28, true);
    const localFlags = local.getUint16(6, true);
    const rawName = decodeName(
      await readExact(source, entry.offset + LOCAL_HEADER_SIZE, nameLength),
      (localFlags & FLAG_UTF8) !== 0,
    );
    if (safeEntryName(rawName, limits) !== entry.name) {
      throw new ZipError('corrupt', 'A local header names a different file.', entry.name);
    }
    const start = entry.offset + LOCAL_HEADER_SIZE + nameLength + extraLength;
    if (start + entry.compressedSize > end.cdOffset) {
      throw new ZipError('corrupt', 'An entry runs into the central directory.', entry.name);
    }
    dataStart.set(entry, start);
  }
  const sorted = [...entries].sort((a, b) => a.offset - b.offset);
  for (let i = 1; i < sorted.length; i++) {
    const before = sorted[i - 1]!;
    const after = sorted[i]!;
    if (dataStart.get(before)! + before.compressedSize > after.offset) {
      throw new ZipError('overlap', 'Two entries share bytes.', after.name);
    }
  }

  return {
    entries,
    get: (name) => byName.get(name.replace(/\\/g, '/').replace(/\/$/, '').normalize('NFC')),
    async read(entry) {
      if (byName.get(entry.name) !== entry) throw new Error('The entry is not from this archive.');
      if (entry.isDirectory) return new Uint8Array(0);
      const raw = await readExact(source, dataStart.get(entry)!, entry.compressedSize);
      let bytes: Uint8Array;
      if (entry.method === 0) {
        bytes = raw;
      } else {
        try {
          // One byte more than declared, so an entry that lies about its size is caught.
          bytes = await inflateRawAsync(raw, { maxOutputLength: Math.max(entry.size + 1, 1) });
        } catch (error) {
          const code = (error as { code?: string }).code;
          if (code === 'ERR_BUFFER_TOO_LARGE' || error instanceof RangeError) {
            throw new ZipError('too-large', 'An entry is larger than it declares.', entry.name);
          }
          throw new ZipError('corrupt', 'An entry could not be decompressed.', entry.name);
        }
      }
      if (bytes.length !== entry.size) {
        throw new ZipError('corrupt', 'An entry is not the size it declares.', entry.name);
      }
      if (crc32(bytes) !== entry.crc32)
        throw new ZipError('crc', 'An entry is damaged (CRC).', entry.name);
      return bytes;
    },
  };
}
