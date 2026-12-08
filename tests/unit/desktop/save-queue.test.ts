import type { ApplyChangesRequest, ApplyChangesResult } from '@mynote/model';
import { describe, expect, it } from 'vitest';
import {
  SaveQueue,
  type Clock,
  type PreparedBatch,
  type SaveStatus,
} from '../../../apps/desktop/src/renderer/editor/saving/save-queue';
import type { BridgeResult } from '../../../apps/desktop/src/shared/bridge';

/** A clock whose timers run only when the test advances time. */
class FakeClock implements Clock {
  time = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();
  private next = 1;
  now = () => this.time;
  setTimeout = (fn: () => void, ms: number) => {
    const id = this.next++;
    this.timers.set(id, { at: this.time + ms, fn });
    return id;
  };
  clearTimeout = (handle: unknown) => {
    this.timers.delete(handle as number);
  };
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      const due = [...this.timers.entries()]
        .filter(([, t]) => t.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.timers.delete(due[0]);
      this.time = due[1].at;
      due[1].fn();
      await settle();
    }
    this.time = end;
    await settle();
  }
}

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

function setup(results: BridgeResult<ApplyChangesResult>[] = []) {
  const clock = new FakeClock();
  const sent: ApplyChangesRequest[] = [];
  const statuses: SaveStatus['state'][] = [];
  const events: string[] = [];
  let pendingEdits = 0;
  let batchNumber = 0;
  const queue = new SaveQueue({
    clock,
    build: (): PreparedBatch | null => {
      if (pendingEdits === 0) return null;
      const edits = pendingEdits;
      pendingEdits = 0;
      batchNumber += 1;
      const request = { batchId: `batch-${batchNumber}`, rootId: 'root', changes: [] };
      return {
        request,
        commit: () => events.push(`commit ${request.batchId}`),
        rollback: () => {
          events.push(`rollback ${request.batchId}`);
          pendingEdits += edits;
        },
      };
    },
    send: (request) => {
      sent.push(request);
      return Promise.resolve(
        results.shift() ?? { ok: true, value: { batchId: request.batchId, rowsWritten: 1 } },
      );
    },
    onStatus: (status) => statuses.push(status.state),
    writeRecovery: () => {
      events.push('recovery written');
      return Promise.resolve();
    },
    discardRecovery: () => {
      events.push('recovery discarded');
      return Promise.resolve();
    },
  });
  const edit = () => {
    pendingEdits += 1;
    queue.notifyChange();
  };
  return { clock, queue, sent, statuses, events, edit };
}

const failure = (code: string): BridgeResult<ApplyChangesResult> => ({
  ok: false,
  error: { code, message: code },
});

describe('SaveQueue', () => {
  it('saves 300 ms after the last change', async () => {
    const { clock, edit, sent, queue } = setup();
    edit();
    await clock.advance(200);
    edit();
    await clock.advance(299);
    expect(sent).toHaveLength(0);
    await clock.advance(1);
    expect(sent).toHaveLength(1);
    expect(queue.current.state).toBe('saved');
  });

  it('saves at least every 2 s while typing', async () => {
    const { clock, edit, sent } = setup();
    for (let t = 0; t < 2_100; t += 100) {
      edit();
      await clock.advance(100);
    }
    expect(sent).toHaveLength(1);
    expect(clock.time).toBeGreaterThanOrEqual(2_000);
  });

  it('says Saved only after the acknowledgement', async () => {
    let acknowledge!: () => void;
    const clock = new FakeClock();
    const statuses: string[] = [];
    let dirty = true;
    const queue = new SaveQueue({
      clock,
      build: () => {
        if (!dirty) return null;
        dirty = false;
        return {
          request: { batchId: 'b', rootId: 'r', changes: [] },
          commit: () => undefined,
          rollback: () => undefined,
        };
      },
      send: () =>
        new Promise((resolve) => {
          acknowledge = () => resolve({ ok: true, value: { batchId: 'b', rowsWritten: 1 } });
        }),
      onStatus: (s) => statuses.push(s.state),
      writeRecovery: () => Promise.resolve(),
      discardRecovery: () => Promise.resolve(),
    });
    queue.notifyChange();
    await clock.advance(300);
    expect(queue.current.state).toBe('saving');
    acknowledge();
    await settle();
    expect(queue.current.state).toBe('saved');
    expect(statuses.at(-1)).toBe('saved');
  });

  it('resends a failed batch with the same ID, with backoff, and keeps later edits for the next batch', async () => {
    const { clock, edit, sent, events, queue } = setup([failure('timeout'), failure('timeout')]);
    edit();
    await clock.advance(300);
    expect(queue.current.state).toBe('error');
    edit(); // typed while the save is failing
    await clock.advance(500);
    await clock.advance(1_000);
    expect(sent.map((r) => r.batchId)).toEqual(['batch-1', 'batch-1', 'batch-1', 'batch-2']);
    expect(events).toEqual(['commit batch-1', 'commit batch-2']);
    expect(queue.current.state).toBe('saved');
  });

  it('on a permanent failure keeps the changes, writes a recovery file, and removes it once saved', async () => {
    const { clock, edit, sent, events, queue } = setup([failure('invalid-change')]);
    edit();
    await clock.advance(300);
    expect(queue.current).toMatchObject({ state: 'error', permanent: true });
    expect(events).toEqual(['rollback batch-1', 'recovery written']);
    expect(await queue.retry()).toBe(true);
    expect(sent).toHaveLength(2);
    expect(events).toEqual([
      'rollback batch-1',
      'recovery written',
      'commit batch-2',
      'recovery discarded',
    ]);
    expect(queue.current.state).toBe('saved');
  });

  it('gives up after the automatic retries and writes a recovery file', async () => {
    const { clock, edit, events, queue } = setup(
      Array.from({ length: 10 }, () => failure('worker-unavailable')),
    );
    edit();
    await clock.advance(300 + 500 + 1_000 + 2_000 + 4_000);
    expect(queue.current).toMatchObject({ state: 'error', permanent: true });
    expect(events).toEqual(['rollback batch-1', 'recovery written']);
  });

  it('before closing tries once and writes a recovery file without waiting for retries', async () => {
    const { edit, events, sent, queue } = setup([failure('worker-unavailable')]);
    edit();
    await queue.flushBeforeClose();
    expect(sent).toHaveLength(1);
    expect(events).toEqual(['rollback batch-1', 'recovery written']);
  });

  it('before closing, saves what is pending at once', async () => {
    const { edit, events, queue } = setup();
    edit();
    await queue.flushBeforeClose();
    expect(events).toEqual(['commit batch-1']);
    expect(queue.current.state).toBe('saved');
  });
});
