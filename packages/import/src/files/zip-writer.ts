// ZIP writer for MyNote's own archives (ARCHITECTURE.md §11.3). Entries are written one after
// another to a file handle, each with its sizes and CRC in the local header (no data
// descriptors), deflated or stored. ZIP64 records are added only where a size, an offset or the
// entry count needs them, so small archives stay plain ZIP that every tool opens.
import type { FileHandle } from 'node:fs/promises';
import { promisify } from 'node:util';
import { crc32, deflateRaw } from 'node:zlib';

const deflateRawAsync = promisify(deflateRaw);

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const FLAG_UTF8 = 0x0800;
const VERSION_ZIP64 = 45;
const VERSION_DEFAULT = 20;
const utf8 = new TextEncoder();

interface Written {
  name: Uint8Array;
  method: 0 | 8;
  crc: number;
  size: number;
  compressedSize: number;
  offset: number;
  time: number;
  date: number;
}

/** MS-DOS time and date fields for `when` (local time, as tools show it). */
function dosTime(when: Date): { time: number; date: number } {
  const year = Math.min(Math.max(when.getFullYear(), 1980), 2107);
  return {
    time: (when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
  };
}

export class ZipWriter {
  private readonly entries: Written[] = [];
  private readonly names = new Set<string>();
  private offset = 0;
  private finished = false;

  constructor(
    private readonly handle: FileHandle,
    private readonly options: {
      when?: Date;
      /**
       * Entries that would expand more than this are stored instead, so the archive stays within
       * what the reader accepts (`ZIP_LIMITS.maxRatio`).
       */
      maxRatio?: number;
    } = {},
  ) {}

  private async write(bytes: Uint8Array): Promise<void> {
    let done = 0;
    while (done < bytes.length) {
      const { bytesWritten } = await this.handle.write(bytes, done, bytes.length - done);
      done += bytesWritten;
    }
    this.offset += bytes.length;
  }

  /** Adds a file. `compress: false` stores it as is (for data that is already compressed). */
  async add(name: string, data: Uint8Array, options: { compress?: boolean } = {}): Promise<void> {
    if (this.finished) throw new Error('The archive is already finished.');
    if (name === '' || name.startsWith('/') || name.split('/').includes('..')) {
      throw new Error(`Unsafe entry name: ${name}`);
    }
    if (this.names.has(name)) throw new Error(`Duplicate entry name: ${name}`);
    this.names.add(name);
    const compress = options.compress !== false && data.length > 0;
    const packed = compress ? new Uint8Array(await deflateRawAsync(data)) : data;
    // Deflate can grow data that does not compress; store those.
    const maxRatio = this.options.maxRatio ?? Infinity;
    const method: 0 | 8 =
      compress && packed.length < data.length && data.length / packed.length <= maxRatio ? 8 : 0;
    const body = method === 8 ? packed : data;
    const nameBytes = utf8.encode(name);
    const entry: Written = {
      name: nameBytes,
      method,
      crc: crc32(data),
      size: data.length,
      compressedSize: body.length,
      offset: this.offset,
      ...dosTime(this.options.when ?? new Date()),
    };
    const zip64 = entry.size >= MAX32 || entry.compressedSize >= MAX32;
    const extra = zip64 ? 20 : 0;
    const header = Buffer.alloc(30 + nameBytes.length + extra);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(zip64 ? VERSION_ZIP64 : VERSION_DEFAULT, 4);
    header.writeUInt16LE(FLAG_UTF8, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(entry.time, 10);
    header.writeUInt16LE(entry.date, 12);
    header.writeUInt32LE(entry.crc, 14);
    header.writeUInt32LE(zip64 ? MAX32 : entry.compressedSize, 18);
    header.writeUInt32LE(zip64 ? MAX32 : entry.size, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(extra, 28);
    header.set(nameBytes, 30);
    if (zip64) {
      const at = 30 + nameBytes.length;
      header.writeUInt16LE(0x0001, at);
      header.writeUInt16LE(16, at + 2);
      header.writeBigUInt64LE(BigInt(entry.size), at + 4);
      header.writeBigUInt64LE(BigInt(entry.compressedSize), at + 12);
    }
    await this.write(header);
    await this.write(body);
    this.entries.push(entry);
  }

  /** Writes the central directory and the end records. */
  async finish(): Promise<void> {
    if (this.finished) return;
    this.finished = true;
    const start = this.offset;
    for (const entry of this.entries) {
      const fields: bigint[] = [];
      if (entry.size >= MAX32) fields.push(BigInt(entry.size));
      if (entry.compressedSize >= MAX32) fields.push(BigInt(entry.compressedSize));
      if (entry.offset >= MAX32) fields.push(BigInt(entry.offset));
      const extra = fields.length > 0 ? 4 + fields.length * 8 : 0;
      const record = Buffer.alloc(46 + entry.name.length + extra);
      const version = fields.length > 0 ? VERSION_ZIP64 : VERSION_DEFAULT;
      record.writeUInt32LE(0x02014b50, 0);
      record.writeUInt16LE(version, 4);
      record.writeUInt16LE(version, 6);
      record.writeUInt16LE(FLAG_UTF8, 8);
      record.writeUInt16LE(entry.method, 10);
      record.writeUInt16LE(entry.time, 12);
      record.writeUInt16LE(entry.date, 14);
      record.writeUInt32LE(entry.crc, 16);
      record.writeUInt32LE(Math.min(entry.compressedSize, MAX32), 20);
      record.writeUInt32LE(Math.min(entry.size, MAX32), 24);
      record.writeUInt16LE(entry.name.length, 28);
      record.writeUInt16LE(extra, 30);
      record.writeUInt32LE(Math.min(entry.offset, MAX32), 42);
      record.set(entry.name, 46);
      if (extra > 0) {
        const at = 46 + entry.name.length;
        record.writeUInt16LE(0x0001, at);
        record.writeUInt16LE(fields.length * 8, at + 2);
        fields.forEach((value, i) => record.writeBigUInt64LE(value, at + 4 + i * 8));
      }
      await this.write(record);
    }
    const size = this.offset - start;
    const count = this.entries.length;
    const zip64 = count >= MAX16 || size >= MAX32 || start >= MAX32;
    if (zip64) {
      const end64At = this.offset;
      const end64 = Buffer.alloc(56);
      end64.writeUInt32LE(0x06064b50, 0);
      end64.writeBigUInt64LE(44n, 4);
      end64.writeUInt16LE(VERSION_ZIP64, 12);
      end64.writeUInt16LE(VERSION_ZIP64, 14);
      end64.writeBigUInt64LE(BigInt(count), 24);
      end64.writeBigUInt64LE(BigInt(count), 32);
      end64.writeBigUInt64LE(BigInt(size), 40);
      end64.writeBigUInt64LE(BigInt(start), 48);
      await this.write(end64);
      const locator = Buffer.alloc(20);
      locator.writeUInt32LE(0x07064b50, 0);
      locator.writeBigUInt64LE(BigInt(end64At), 8);
      locator.writeUInt32LE(1, 16);
      await this.write(locator);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Math.min(count, MAX16), 8);
    end.writeUInt16LE(Math.min(count, MAX16), 10);
    end.writeUInt32LE(Math.min(size, MAX32), 12);
    end.writeUInt32LE(Math.min(start, MAX32), 16);
    await this.write(end);
  }
}
