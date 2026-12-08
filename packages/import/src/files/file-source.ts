// A ZIP source over a file on disk, read in pieces, so a large export is never loaded whole.
import { open, type FileHandle } from 'node:fs/promises';
import type { ZipSource } from './zip';

export interface FileZipSource extends ZipSource {
  close(): Promise<void>;
}

/** Opens `path` for random reads. Close it when the import ends. */
export async function openFileSource(path: string): Promise<FileZipSource> {
  const handle: FileHandle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    return {
      size,
      async read(offset, length) {
        const buffer = new Uint8Array(length);
        let done = 0;
        while (done < length) {
          const { bytesRead } = await handle.read(buffer, done, length - done, offset + done);
          if (bytesRead === 0) break;
          done += bytesRead;
        }
        return done === length ? buffer : buffer.subarray(0, done);
      },
      close: () => handle.close(),
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}
