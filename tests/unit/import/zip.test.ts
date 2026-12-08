import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  bufferSource,
  openFileSource,
  openZip,
  safeEntryName,
  ZIP_LIMITS,
  ZipError,
  type ZipErrorCode,
} from '@mynote/import/files';
import { buildZip, type TestZipEntry } from '../../helpers/zip-writer';
import { makeTempDir } from '../../helpers/temp-dir';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const open = (entries: TestZipEntry[], limits = ZIP_LIMITS) =>
  openZip(bufferSource(buildZip(entries)), limits);

async function refusal(promise: Promise<unknown>): Promise<ZipErrorCode> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ZipError);
    return (error as ZipError).code;
  }
  throw new Error('expected a ZipError');
}

describe('ZIP reader', () => {
  it('reads stored and deflated entries, folders and Vietnamese names', async () => {
    const zip = await open([
      { name: 'Trang mẫu 4306b585.html', data: '<p>Xin chào</p>' },
      { name: 'ảnh/', method: 0 },
      { name: 'ảnh/anh-mau.png', data: new Uint8Array([137, 80, 78, 71]), method: 0 },
    ]);
    expect(zip.entries.map((e) => [e.name, e.isDirectory])).toEqual([
      ['Trang mẫu 4306b585.html', false],
      ['ảnh', true],
      ['ảnh/anh-mau.png', false],
    ]);
    expect(text(await zip.read(zip.entries[0]!))).toBe('<p>Xin chào</p>');
    expect([...(await zip.read(zip.get('ảnh/anh-mau.png')!))]).toEqual([137, 80, 78, 71]);
  });

  it('looks names up in NFC whatever form the archive or caller uses', async () => {
    const nfd = 'Dự án.csv'.normalize('NFD');
    const zip = await open([{ name: nfd, data: 'a,b' }]);
    expect(zip.entries[0]!.name).toBe('Dự án.csv'.normalize('NFC'));
    expect(zip.get(nfd)).toBe(zip.entries[0]);
  });

  it('decodes names without the UTF-8 flag as code page 437', async () => {
    const zip = await open([
      { name: new Uint8Array([0x63, 0x61, 0x66, 0x82, 0x2e, 0x74, 0x78, 0x74]), data: 'x' },
    ]);
    expect(zip.entries[0]!.name).toBe('café.txt');
  });

  it('reads the ZIP64 end records', async () => {
    const zip = await openZip(
      bufferSource(buildZip([{ name: 'a.txt', data: 'một' }], { zip64: true })),
    );
    expect(text(await zip.read(zip.entries[0]!))).toBe('một');
  });

  it('finds the end record behind an archive comment', async () => {
    const zip = await openZip(
      bufferSource(buildZip([{ name: 'a.txt', data: 'x' }], { comment: 'PK\x05\x06 not the end' })),
    );
    expect(zip.entries).toHaveLength(1);
  });

  it('reads from a file on disk in pieces', async () => {
    const { dir, cleanup } = makeTempDir();
    try {
      const path = join(dir, 'export.zip');
      writeFileSync(path, buildZip([{ name: 'a.txt', data: 'nội dung '.repeat(1000) }]));
      const source = await openFileSource(path);
      try {
        const zip = await openZip(source);
        expect(text(await zip.read(zip.entries[0]!))).toBe('nội dung '.repeat(1000));
      } finally {
        await source.close();
      }
    } finally {
      cleanup();
    }
  });
});

describe('ZIP names', () => {
  it.each([
    ['../evil.txt', '".." segment'],
    ['a/../../evil.txt', '".." segment'],
    ['a\\..\\..\\evil.txt', '".." segment'],
    ['/etc/passwd', 'absolute'],
    ['\\Windows\\win.ini', 'absolute'],
    ['\\\\server\\share\\x', 'absolute'],
    ['C:\\Windows\\win.ini', 'drive letter'],
    ['c:evil.txt', 'drive letter'],
    ['a//b.txt', '"" segment'],
    ['./a.txt', '"." segment'],
    ['a\u0000.txt', 'control character'],
    ['', 'empty'],
  ])('refuses %j (%s)', (name, why) => {
    expect(() => safeEntryName(name)).toThrow(why);
  });

  it('keeps ordinary names, turning backslashes into slashes', () => {
    expect(safeEntryName('Trang mẫu/con.html')).toBe('Trang mẫu/con.html');
    expect(safeEntryName('a\\b.html')).toBe('a/b.html');
    expect(safeEntryName('folder/')).toBe('folder');
    expect(safeEntryName('..hidden/x..y.txt')).toBe('..hidden/x..y.txt');
  });

  it('refuses names nested past the depth limit', () => {
    expect(() => safeEntryName(`${'a/'.repeat(ZIP_LIMITS.maxDepth)}x`)).toThrow('too deep');
  });

  it('refuses an archive holding a traversal name before reading anything', async () => {
    expect(
      await refusal(
        open([
          { name: 'ok.html', data: 'x' },
          { name: '../../evil.txt', data: 'x' },
        ]),
      ),
    ).toBe('unsafe-name');
  });

  it('refuses two names that are one file on Windows', async () => {
    expect(await refusal(open([{ name: 'Trang.html' }, { name: 'trang.html' }]))).toBe(
      'duplicate-name',
    );
  });

  it('refuses a local header that names another file', async () => {
    expect(await refusal(open([{ name: 'safe.txt', localName: 'other.txt', data: 'x' }]))).toBe(
      'corrupt',
    );
    expect(await refusal(open([{ name: 'safe.txt', localName: '../evil.txt', data: 'x' }]))).toBe(
      'unsafe-name',
    );
  });
});

describe('ZIP refusals', () => {
  it('refuses something that is not a ZIP', async () => {
    expect(
      await refusal(openZip(bufferSource(new TextEncoder().encode('<html></html>'.repeat(10))))),
    ).toBe('not-zip');
    expect(await refusal(openZip(bufferSource(new Uint8Array(3))))).toBe('not-zip');
  });

  it('refuses a cut-off archive', async () => {
    const bytes = buildZip([{ name: 'a.txt', data: 'x'.repeat(500) }]);
    // Drop the start, so the central directory points before the file's first byte.
    expect(await refusal(openZip(bufferSource(bytes.subarray(40))))).toBe('corrupt');
  });

  it('refuses encrypted entries', async () => {
    expect(await refusal(open([{ name: 'secret.txt', data: 'x', flags: 0x0001 }]))).toBe(
      'encrypted',
    );
  });

  it('refuses compression other than stored and deflate', async () => {
    expect(await refusal(open([{ name: 'a.txt', data: 'x', method: 12 }]))).toBe(
      'unsupported-compression',
    );
  });

  it('refuses archives with too many entries', async () => {
    const entries = Array.from({ length: 6 }, (_, i) => ({ name: `${i}.txt`, data: 'x' }));
    expect(await refusal(open(entries, { ...ZIP_LIMITS, maxEntries: 5 }))).toBe('too-many-entries');
  });

  it('refuses an entry declared larger than the entry limit', async () => {
    expect(
      await refusal(open([{ name: 'a.txt', data: 'x', size: ZIP_LIMITS.maxEntryBytes + 1 }])),
    ).toBe('too-large');
  });

  it('refuses an archive whose entries add up past the total limit', async () => {
    const limits = { ...ZIP_LIMITS, maxTotalBytes: 1500 };
    const entries = [1, 2].map((i) => ({ name: `${i}.txt`, data: 'n'.repeat(1000) }));
    expect(await refusal(open(entries, limits))).toBe('too-large');
  });

  it('refuses an expansion bomb by its ratio', async () => {
    // 4 MiB of zeros deflates to about 4 KiB: a ratio near 1000.
    expect(await refusal(open([{ name: 'bomb.txt', data: new Uint8Array(4 * 1024 * 1024) }]))).toBe(
      'ratio',
    );
  });

  it('allows a highly compressible small file', async () => {
    const zip = await open([{ name: 'blank.txt', data: new Uint8Array(64 * 1024) }]);
    expect((await zip.read(zip.entries[0]!)).length).toBe(64 * 1024);
  });

  it('refuses an entry that inflates past its declared size', async () => {
    const zip = await open([{ name: 'liar.txt', data: 'y'.repeat(10_000), size: 100 }]);
    expect(await refusal(zip.read(zip.entries[0]!))).toBe('too-large');
  });

  it('refuses an entry that inflates short of its declared size', async () => {
    const zip = await open([{ name: 'short.txt', data: 'y'.repeat(100), size: 200 }]);
    expect(await refusal(zip.read(zip.entries[0]!))).toBe('corrupt');
  });

  it('refuses a damaged entry by its CRC', async () => {
    const zip = await open([{ name: 'a.txt', data: 'hello', crc: 1234 }]);
    expect(await refusal(zip.read(zip.entries[0]!))).toBe('crc');
  });

  it('refuses a stored entry with two sizes', async () => {
    expect(await refusal(open([{ name: 'a.txt', data: 'abc', method: 0, size: 5 }]))).toBe(
      'corrupt',
    );
  });

  it('refuses entries whose bytes overlap', async () => {
    // The first entry claims more compressed bytes than it has, reaching into the second.
    expect(
      await refusal(
        open([
          { name: 'a.txt', data: 'abc', compressedSize: 40 },
          { name: 'b.txt', data: 'def' },
        ]),
      ),
    ).toBe('overlap');
  });

  it('refuses garbage where deflate data should be', async () => {
    const zip = await open([
      { name: 'a.txt', data: new Uint8Array([0xff, 0xff, 0xff, 0xff]), method: 0 },
    ]);
    // A stored entry reads back fine; the same bytes declared as deflate do not.
    expect((await zip.read(zip.entries[0]!)).length).toBe(4);
    const bytes = buildZip([{ name: 'b.txt', data: 'x' }]);
    // Corrupt the deflate stream (byte 30 + name length is where the data starts).
    bytes[30 + 5] = 0xff;
    const broken = await openZip(bufferSource(bytes));
    expect(['corrupt', 'crc', 'too-large']).toContain(
      await refusal(broken.read(broken.entries[0]!)),
    );
  });
});
