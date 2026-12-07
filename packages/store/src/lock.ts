import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { StoreError } from './errors';

export const LOCK_FILE = 'mynote.lock';

interface LockContent {
  pid: number;
  startedAt: number;
}

/** A held writer lock. Only one process may write a workspace (ARCHITECTURE.md §4.1). */
export interface WriterLock {
  readonly path: string;
  release(): void;
}

/**
 * Takes the workspace's writer lock, or throws `workspace-locked` if a live process holds it.
 * A lock left behind by a process that no longer runs is taken over.
 */
export function acquireWriterLock(dir: string): WriterLock {
  const path = join(dir, LOCK_FILE);
  const content: LockContent = { pid: process.pid, startedAt: Date.now() };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx');
      try {
        writeSync(fd, JSON.stringify(content));
      } finally {
        closeSync(fd);
      }
      return {
        path,
        release: () => releaseIfOurs(path, content),
      };
    } catch (error) {
      if (!isErrno(error, 'EEXIST')) throw error;
      const holder = readLock(path);
      if (holder && holder.pid !== process.pid && isProcessAlive(holder.pid)) {
        throw new StoreError(
          'workspace-locked',
          `The workspace is open in another MyNote process (pid ${holder.pid}).`,
        );
      }
      // Stale lock (its process is gone) or our own leftover: remove it and try once more.
      try {
        unlinkSync(path);
      } catch (unlinkError) {
        if (!isErrno(unlinkError, 'ENOENT')) throw unlinkError;
      }
    }
  }
  throw new StoreError('workspace-locked', 'Could not take the workspace lock.');
}

function releaseIfOurs(path: string, ours: LockContent): void {
  const holder = readLock(path);
  if (holder && holder.pid === ours.pid && holder.startedAt === ours.startedAt) {
    try {
      unlinkSync(path);
    } catch (error) {
      if (!isErrno(error, 'ENOENT')) throw error;
    }
  }
}

function readLock(path: string): LockContent | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as LockContent).pid === 'number' &&
      typeof (parsed as LockContent).startedAt === 'number'
    ) {
      return parsed as LockContent;
    }
    return null;
  } catch {
    // Missing, half-written or unreadable lock files are treated as stale.
    return null;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return isErrno(error, 'EPERM');
  }
}

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === code;
}
