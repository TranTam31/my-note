// Import sources on disk: a ZIP read in pieces (a large export is never loaded whole), and the
// files of a folder or a few chosen files.
import { lstat, open, readdir, readFile, realpath, type FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { ExportSource } from './plan';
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

// ---------------------------------------------------------------------------------------------
// Folders and loose files (Markdown imports): names relative to a root, never outside it.

export const FOLDER_LIMITS = {
  maxFiles: 20_000,
  maxDepth: 64,
  maxFileBytes: 512 * 1024 * 1024,
};

export class FolderSourceError extends Error {
  constructor(
    readonly code: 'not-found' | 'too-large' | 'mixed-folders',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** An import's files on disk. `has` finds files beyond `names` (a loose file's images). */
export interface DiskSource extends ExportSource {
  /** True when the folder had more files than the limit, so some were not listed. */
  readonly truncated: boolean;
  has(name: string): Promise<boolean>;
}

/** The absolute path of `name` under `root`, or null when it would leave it. */
function insideRoot(root: string, name: string): string | null {
  if (name === '' || name.includes('\0') || isAbsolute(name) || /^[a-z]:/i.test(name)) return null;
  const full = resolve(root, name);
  const rel = relative(root, full);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
  return full;
}

function diskSource(root: string, names: string[], truncated: boolean): DiskSource {
  let realRoot: Promise<string> | null = null;
  const regularFile = async (name: string) => {
    const full = insideRoot(root, name);
    if (!full) return null;
    try {
      // A link or junction anywhere on the way could lead out of the chosen folder: the file's
      // real path must still be inside the folder's real path.
      const info = await lstat(full);
      if (!info.isFile()) return null;
      realRoot ??= realpath(root);
      const rel = relative(await realRoot, await realpath(full));
      if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null;
      return { full, size: info.size };
    } catch {
      return null;
    }
  };
  return {
    names,
    truncated,
    has: async (name) => (await regularFile(name)) !== null,
    async read(name) {
      const file = await regularFile(name);
      if (!file) throw new FolderSourceError('not-found', `${name} could not be read.`);
      if (file.size > FOLDER_LIMITS.maxFileBytes) {
        throw new FolderSourceError('too-large', `${name} is too large to import.`);
      }
      return new Uint8Array(await readFile(file.full));
    },
  };
}

/** Every file under `root` (hidden files and folders, links and junctions left out). */
export async function openFolderSource(root: string): Promise<DiskSource> {
  const base = resolve(root);
  try {
    if (!(await lstat(base)).isDirectory()) throw new Error('not a folder');
  } catch (error) {
    throw new FolderSourceError('not-found', 'The folder could not be read.', { cause: error });
  }
  const names: string[] = [];
  let truncated = false;
  const queue: { dir: string; prefix: string; depth: number }[] = [
    { dir: base, prefix: '', depth: 0 },
  ];
  while (queue.length > 0 && !truncated) {
    const { dir, prefix, depth } = queue.shift()!;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const name = prefix + entry.name;
      if (entry.isDirectory()) {
        if (depth + 1 < FOLDER_LIMITS.maxDepth)
          queue.push({ dir: join(dir, entry.name), prefix: `${name}/`, depth: depth + 1 });
      } else if (entry.isFile()) {
        if (names.length >= FOLDER_LIMITS.maxFiles) {
          truncated = true;
          break;
        }
        names.push(name);
      }
    }
  }
  return diskSource(base, names, truncated);
}

/** Files chosen together in one folder; other files in it are reachable by `has` and `read`. */
export function openFilesSource(paths: readonly string[]): DiskSource {
  const root = dirname(resolve(paths[0] ?? '.'));
  const names = paths.map((path) => {
    const full = resolve(path);
    if (dirname(full) !== root) {
      throw new FolderSourceError('mixed-folders', 'Choose files from one folder at a time.');
    }
    return basename(full);
  });
  return diskSource(root, names, false);
}
