// Loading a read-only view's data (§14.3): asked again when the store changes, keeping what is
// shown until the new answer comes, so the view does not flash.
import { useEffect, useState } from 'react';
import { call, errorMessage } from '../../../services/bridge';
import { useRevision } from '../../../services/workspace';
import type { OperationName, Operations } from '../../../../shared/bridge';

export type Read<T> =
  | { state: 'loading' }
  | { state: 'ready'; value: T; key: string }
  | { state: 'failed'; message: string; key: string };

export function useRead<K extends OperationName>(
  op: K,
  payload: Operations[K]['payload'],
): Read<Operations[K]['result']> {
  const key = JSON.stringify(payload);
  const revision = useRevision();
  const [read, setRead] = useState<Read<Operations[K]['result']>>({ state: 'loading' });
  useEffect(() => {
    let cancelled = false;
    call(op, JSON.parse(key) as Operations[K]['payload']).then(
      (value) => !cancelled && setRead({ state: 'ready', value, key }),
      (error: unknown) =>
        !cancelled && setRead({ state: 'failed', message: errorMessage(error), key }),
    );
    return () => {
      cancelled = true;
    };
  }, [op, key, revision]);
  // An answer for other arguments is not shown while this one loads.
  return read.state !== 'loading' && read.key !== key ? { state: 'loading' } : read;
}
