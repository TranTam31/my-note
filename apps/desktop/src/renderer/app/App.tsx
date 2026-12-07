import { useEffect, useState } from 'react';
import type { BridgeError, PingResult } from '../../shared/bridge';
import { Editor } from '../editor/Editor';
import { bridge } from './bridge';
import styles from './App.module.css';

type WorkerStatus =
  | { state: 'checking' }
  | { state: 'ready'; info: PingResult }
  | { state: 'failed'; error: BridgeError }
  | { state: 'no-bridge' };

export function App() {
  const [status, setStatus] = useState<WorkerStatus>(
    bridge ? { state: 'checking' } : { state: 'no-bridge' },
  );

  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    bridge
      .ping()
      .then((result) => {
        if (cancelled) return;
        setStatus(
          result.ok
            ? { state: 'ready', info: result.value }
            : { state: 'failed', error: result.error },
        );
      })
      .catch((error: unknown) => {
        if (!cancelled)
          setStatus({ state: 'failed', error: { code: 'internal', message: String(error) } });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className={styles.shell}>
      <main className={styles.page}>
        <div className={styles.content}>
          <Editor />
        </div>
      </main>
      <footer className={styles.status} data-testid="worker-status" data-state={status.state}>
        <WorkerStatusText status={status} />
      </footer>
    </div>
  );
}

function WorkerStatusText({ status }: { status: WorkerStatus }) {
  switch (status.state) {
    case 'checking':
      return <span>Opening workspace…</span>;
    case 'no-bridge':
      return <span>Browser preview: no data worker</span>;
    case 'failed':
      return <span className={styles.error}>{status.error.message}</span>;
    case 'ready':
      return (
        <>
          <span className={styles.ok}>Workspace open</span>
          <span>SQLite {status.info.database.sqliteVersion}</span>
        </>
      );
  }
}
