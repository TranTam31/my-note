// Builds ZIP archives in memory for tests, including broken and hostile ones: every header
// field can be overridden, so the reader's refusals can be tested one by one.
import { crc32, deflateRawSync } from 'node:zlib';

export interface TestZipEntry {
  /** The name as written (a string is UTF-8 encoded). */
  name: string | Uint8Array;
  data?: string | Uint8Array;
  /** 0 stored, 8 deflate (default), anything else is written as is with deflated bytes. */
  method?: number;
  /** General purpose flags; by default UTF-8 (bit 11) for non-ASCII string names. */
  flags?: number;
  /** Declared values, to make an entry lie. */
  size?: number;
  compressedSize?: number;
  crc?: number;
  /** A different name in the local header. */
  localName?: string;
}

export interface TestZipOptions {
  /** Write the ZIP64 end records, with 0xFFFF / 0xFFFFFFFF in the classic end record. */
  zip64?: boolean;
  comment?: string;
}

const utf8 = new TextEncoder();

export function buildZip(entries: TestZipEntry[], options: TestZipOptions = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = typeof entry.name === 'string' ? utf8.encode(entry.name) : entry.name;
    const localName = entry.localName === undefined ? name : utf8.encode(entry.localName);
    const data =
      typeof entry.data === 'string' ? utf8.encode(entry.data) : (entry.data ?? new Uint8Array(0));
    const method = entry.method ?? 8;
    const stored = method === 0 ? data : new Uint8Array(deflateRawSync(data));
    const nonAscii =
      typeof entry.name === 'string' && [...entry.name].some((c) => c.charCodeAt(0) > 0x7f);
    const flags = entry.flags ?? (nonAscii ? 0x0800 : 0);
    const crc = entry.crc ?? crc32(data);
    const size = entry.size ?? data.length;
    const compressedSize = entry.compressedSize ?? stored.length;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, method, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, compressedSize, true);
    local.setUint32(22, size, true);
    local.setUint16(26, localName.length, true);
    parts.push(new Uint8Array(local.buffer), localName, stored);

    const record = new DataView(new ArrayBuffer(46));
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    record.setUint16(6, 20, true);
    record.setUint16(8, flags, true);
    record.setUint16(10, method, true);
    record.setUint32(16, crc, true);
    record.setUint32(20, compressedSize, true);
    record.setUint32(24, size, true);
    record.setUint16(28, name.length, true);
    record.setUint32(42, offset, true);
    central.push(new Uint8Array(record.buffer), name);

    offset += 30 + localName.length + stored.length;
  }

  const cdOffset = offset;
  const cdSize = central.reduce((sum, part) => sum + part.length, 0);
  const tail: Uint8Array[] = [];
  if (options.zip64) {
    const end64 = new DataView(new ArrayBuffer(56));
    end64.setUint32(0, 0x06064b50, true);
    end64.setBigUint64(4, 44n, true);
    end64.setUint16(12, 45, true);
    end64.setUint16(14, 45, true);
    end64.setBigUint64(24, BigInt(entries.length), true);
    end64.setBigUint64(32, BigInt(entries.length), true);
    end64.setBigUint64(40, BigInt(cdSize), true);
    end64.setBigUint64(48, BigInt(cdOffset), true);
    const locator = new DataView(new ArrayBuffer(20));
    locator.setUint32(0, 0x07064b50, true);
    locator.setBigUint64(8, BigInt(cdOffset + cdSize), true);
    locator.setUint32(16, 1, true);
    tail.push(new Uint8Array(end64.buffer), new Uint8Array(locator.buffer));
  }
  const comment = utf8.encode(options.comment ?? '');
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, options.zip64 ? 0xffff : entries.length, true);
  end.setUint16(10, options.zip64 ? 0xffff : entries.length, true);
  end.setUint32(12, options.zip64 ? 0xffffffff : cdSize, true);
  end.setUint32(16, options.zip64 ? 0xffffffff : cdOffset, true);
  end.setUint16(20, comment.length, true);
  tail.push(new Uint8Array(end.buffer), comment);

  const all = [...parts, ...central, ...tail];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of all) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
