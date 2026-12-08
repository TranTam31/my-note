// The ZIP writer for MyNote archives (ARCHITECTURE.md §11.3), read back by the safe reader.
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { openFileSource, openZip, ZipWriter } from '@mynote/import/files';
import { makeTempDir } from '../../helpers/temp-dir';

async function write(entries: [string, Uint8Array, boolean?][], maxRatio?: number) {
  const { dir, cleanup } = makeTempDir('mynote-test-zipw-');
  onTestFinished(cleanup);
  const path = join(dir, 'out.zip');
  const handle = await open(path, 'w');
  const zip = new ZipWriter(handle, maxRatio === undefined ? {} : { maxRatio });
  for (const [name, data, compress] of entries)
    await zip.add(name, data, { compress: compress ?? true });
  await zip.finish();
  await handle.close();
  const source = await openFileSource(path);
  onTestFinished(() => source.close());
  return openZip(source);
}

const enc = new TextEncoder();

describe('ZipWriter', () => {
  it('writes entries the reader accepts, deflated or stored, with UTF-8 names', async () => {
    const text = enc.encode('Sổ tay '.repeat(1_000));
    const random = crypto.getRandomValues(new Uint8Array(4_096));
    const zip = await write([
      ['ghi chú/văn bản.txt', text],
      ['random.bin', random],
      ['stored.bin', text, false],
      ['empty.txt', new Uint8Array(0)],
    ]);
    expect(zip.entries.map((e) => [e.name, e.method])).toEqual([
      ['ghi chú/văn bản.txt', 8],
      // Deflate would make it larger, so it is stored.
      ['random.bin', 0],
      ['stored.bin', 0],
      ['empty.txt', 0],
    ]);
    expect(new Uint8Array(await zip.read(zip.get('ghi chú/văn bản.txt')!))).toEqual(text);
    expect(new Uint8Array(await zip.read(zip.get('random.bin')!))).toEqual(random);
    expect(new Uint8Array(await zip.read(zip.get('empty.txt')!))).toEqual(new Uint8Array(0));
  });

  it('stores data that would expand past the ratio the reader allows', async () => {
    const zeros = new Uint8Array(2 * 1024 * 1024);
    const zip = await write([['zeros.bin', zeros]], 100);
    expect(zip.entries[0]!.method).toBe(0);
    expect((await zip.read(zip.entries[0]!)).length).toBe(zeros.length);
  });

  it('adds ZIP64 end records past 65,535 entries', async () => {
    const count = 65_600;
    const entries: [string, Uint8Array, boolean][] = Array.from({ length: count }, (_, i) => [
      `f/${i}`,
      enc.encode(String(i)),
      false,
    ]);
    const zip = await write(entries);
    expect(zip.entries).toHaveLength(count);
    expect(new TextDecoder().decode(await zip.read(zip.get('f/65599')!))).toBe('65599');
  }, 60_000);

  it('refuses unsafe and duplicate names', async () => {
    await expect(write([['../x', enc.encode('x')]])).rejects.toThrow('Unsafe');
    await expect(write([['/x', enc.encode('x')]])).rejects.toThrow('Unsafe');
    await expect(
      write([
        ['a', enc.encode('x')],
        ['a', enc.encode('y')],
      ]),
    ).rejects.toThrow('Duplicate');
  });
});
