import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCK_FILE, openWorkspace, StoreError } from '@mynote/store';
import { makeTempDir, STORE_MIGRATIONS } from '../../helpers/temp-dir';

let dir: string;
let cleanup: () => void;

beforeEach(() => {
  ({ dir, cleanup } = makeTempDir());
});
afterEach(() => cleanup());

const open = (extra: { readonly?: boolean } = {}) =>
  openWorkspace({ dir, create: true, migrationsFolder: STORE_MIGRATIONS, ...extra });

describe('openWorkspace', () => {
  it('creates a workspace, applies migrations and keeps its ID across reopening', () => {
    const first = open();
    const id = first.workspaceId;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    first.close();

    const second = open();
    expect(second.workspaceId).toBe(id);
    second.close();
  });

  it('sets WAL, synchronous = FULL, foreign keys and a busy timeout', () => {
    const ws = open();
    expect(ws.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(ws.sqlite.pragma('synchronous', { simple: true })).toBe(2); // FULL
    expect(ws.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(ws.sqlite.pragma('busy_timeout', { simple: true })).toBe(5000);
    ws.close();
  });

  it('refuses a missing workspace unless asked to create it', () => {
    expect(() =>
      openWorkspace({ dir: join(dir, 'nope'), migrationsFolder: STORE_MIGRATIONS }),
    ).toThrowError(expect.objectContaining({ code: 'workspace-missing' }));
  });
});

describe('writer lock', () => {
  it('allows one writer and any number of readers', () => {
    const writer = open();
    expect(existsSync(join(dir, LOCK_FILE))).toBe(true);

    // The lock is per process: simulate a second process by writing a live foreign PID.
    writer.close();
    writeFileSync(
      join(dir, LOCK_FILE),
      JSON.stringify({ pid: process.ppid, startedAt: Date.now() }),
    );
    expect(() => open()).toThrowError(expect.objectContaining({ code: 'workspace-locked' }));

    const reader = open({ readonly: true });
    expect(reader.workspaceId).toBeTruthy();
    reader.close();
  });

  it('releases the lock on close', () => {
    open().close();
    expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
    open().close();
  });

  it('takes over a lock left by a process that no longer runs', () => {
    open().close();
    const exited = spawnSync(process.execPath, ['-e', 'process.pid'], { encoding: 'utf8' });
    expect(exited.status).toBe(0);
    writeFileSync(
      join(dir, LOCK_FILE),
      JSON.stringify({ pid: exited.pid, startedAt: Date.now() - 60_000 }),
    );
    const ws = open();
    expect(ws.workspaceId).toBeTruthy();
    ws.close();
  });

  it('a read-only connection never writes', () => {
    open().close();
    const reader = open({ readonly: true });
    expect(() => reader.sqlite.prepare("INSERT INTO meta VALUES ('x', 'y')").run()).toThrow(
      /readonly/i,
    );
    reader.close();
  });
});

describe('StoreError', () => {
  it('carries a stable code', () => {
    const error = new StoreError('wrong-key', 'message');
    expect(error.code).toBe('wrong-key');
    expect(error).toBeInstanceOf(Error);
  });
});
