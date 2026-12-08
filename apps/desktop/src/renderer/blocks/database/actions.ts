// Database and record writes from the view UI (ARCHITECTURE.md §6.7, §8.7). Each one is one row in
// the worker; afterwards everything that shows store data reloads (`bumpRevision`).
import type { BlockRow, DatabaseProps, RecordValue } from '@mynote/model';
import type { DatabaseDetails, Position } from '../../../shared/bridge';
import { call, errorMessage } from '../../services/bridge';
import { notify } from '../../services/notices';
import { restorePage } from '../../services/page-actions';
import { bumpRevision } from '../../services/workspace';

function report(error: unknown): void {
  notify({ message: errorMessage(error), tone: 'error' });
}

/** Saves a database's title, schema and views (one write of the database block). */
export async function saveDatabase(
  id: string,
  props: DatabaseProps,
): Promise<DatabaseDetails | null> {
  try {
    const saved = await call('databases.update', {
      id,
      title: props.title,
      properties: props.properties,
      views: props.views,
    });
    bumpRevision();
    return saved;
  } catch (error) {
    report(error);
    bumpRevision();
    return null;
  }
}

export async function addRecord(
  databaseId: string,
  input: { title?: string; values?: Record<string, RecordValue>; position?: Position },
): Promise<BlockRow | null> {
  try {
    const { record } = await call('records.add', { databaseId, ...input });
    bumpRevision();
    return record;
  } catch (error) {
    report(error);
    return null;
  }
}

/** Sets one value; null clears it. */
export async function setRecordValue(
  id: string,
  propertyId: string,
  value: RecordValue | null,
): Promise<boolean> {
  try {
    await call('records.update', { id, values: { [propertyId]: value } });
    bumpRevision();
    return true;
  } catch (error) {
    report(error);
    bumpRevision();
    return false;
  }
}

/** Moves a record to the trash, with Restore (P5.5). */
export async function trashRecord(id: string): Promise<void> {
  try {
    await call('blocks.trash', { id });
    bumpRevision();
    notify({
      message: 'Record moved to the trash.',
      action: { label: 'Restore', run: () => void restorePage(id) },
    });
  } catch (error) {
    report(error);
  }
}
