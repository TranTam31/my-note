import type { BlockRow } from '@mynote/model';
import { useCallback, useEffect, useState } from 'react';
import type { BridgeError, PageSummary, RecoveryEntry } from '../../shared/bridge';
import { flushAll } from '../editor/flush-registry';
import { PageEditor } from '../editor/PageEditor';
import type { SaveStatus } from '../editor/save-queue';
import { bridge } from './bridge';
import styles from './App.module.css';

type LoadState =
  | { state: 'loading' }
  | { state: 'ready'; page: PageSummary; rows: BlockRow[]; recovery: RecoveryEntry | null }
  | { state: 'failed'; error: BridgeError }
  | { state: 'no-bridge' };

// The window's close waits for every editor to save (ARCHITECTURE.md §8.3).
bridge?.onFlushRequest(flushAll);

async function loadStartPage(): Promise<LoadState> {
  if (!bridge) return { state: 'no-bridge' };
  const info = await bridge.workspaceInfo();
  if (!info.ok) return { state: 'failed', error: info.error };
  const page = info.value.pages[0];
  if (!page)
    return { state: 'failed', error: { code: 'not-found', message: 'The workspace has no page.' } };
  const [tree, recoveries] = await Promise.all([
    bridge.loadTree({ rootId: page.id }),
    bridge.listRecovery(),
  ]);
  if (!tree.ok) return { state: 'failed', error: tree.error };
  const recovery = recoveries.ok
    ? (recoveries.value.find((r) => r.pageId === page.id) ?? null)
    : null;
  return { state: 'ready', page, rows: tree.value.rows, recovery };
}

export function App() {
  const [load, setLoad] = useState<LoadState>(
    bridge ? { state: 'loading' } : { state: 'no-bridge' },
  );
  const [save, setSave] = useState<SaveStatus>({ state: 'idle' });
  const [retry, setRetry] = useState<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadStartPage()
      .catch((error: unknown): LoadState => ({
        state: 'failed',
        error: { code: 'internal', message: String(error) },
      }))
      .then((result) => {
        if (!cancelled) setLoad(result);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onRetryReady = useCallback((fn: (() => void) | null) => setRetry(() => fn), []);
  const onRecoveryHandled = useCallback(
    () =>
      setLoad((current) => (current.state === 'ready' ? { ...current, recovery: null } : current)),
    [],
  );

  return (
    <div className={styles.shell}>
      <main className={styles.page}>
        <div className={styles.content}>
          {load.state === 'ready' && (
            <>
              <h1 className={styles.title} data-testid="page-title">
                {load.page.title || 'Untitled'}
              </h1>
              <PageEditor
                key={load.page.id}
                pageId={load.page.id}
                rows={load.rows}
                onStatus={setSave}
                onRetryReady={onRetryReady}
                recovery={load.recovery}
                onRecoveryHandled={onRecoveryHandled}
              />
            </>
          )}
        </div>
      </main>
      <footer className={styles.status}>
        <span data-testid="worker-status" data-state={workerState(load)}>
          <LoadText load={load} />
        </span>
        <span className={styles.spacer} />
        <SaveText status={save} retry={retry} />
      </footer>
    </div>
  );
}

function workerState(load: LoadState): string {
  switch (load.state) {
    case 'loading':
      return 'checking';
    case 'ready':
      return 'ready';
    default:
      return load.state;
  }
}

function LoadText({ load }: { load: LoadState }) {
  switch (load.state) {
    case 'loading':
      return <span>Opening workspace…</span>;
    case 'no-bridge':
      return <span>Browser preview: no data worker</span>;
    case 'failed':
      return <span className={styles.error}>{load.error.message}</span>;
    case 'ready':
      return <span className={styles.ok}>Workspace open</span>;
  }
}

function SaveText({ status, retry }: { status: SaveStatus; retry: (() => void) | null }) {
  const label = (() => {
    switch (status.state) {
      case 'idle':
        return null;
      case 'saving':
        return <span>Saving…</span>;
      case 'saved':
        return <span>Saved</span>;
      case 'error':
        return (
          <span className={styles.error} title={status.error.message}>
            Not saved ·{' '}
            <button
              type="button"
              className={styles.link}
              onClick={() => retry?.()}
              disabled={!retry}
            >
              Retry
            </button>
          </span>
        );
    }
  })();
  return (
    <span data-testid="save-status" data-state={status.state}>
      {label}
    </span>
  );
}
