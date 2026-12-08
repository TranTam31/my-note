// Groups of a grouped view, shared by the Table and List layouts.
import {
  EMPTY_GROUP,
  type DatabaseProps,
  type DatabaseView,
  type QueriedRecord,
} from '@mynote/model';
import type { DatabaseQueryResult } from '../../../shared/bridge';
import styles from './Database.module.css';
import { OptionChip } from './ValueEditor';

export interface Section {
  /** Undefined when the view is not grouped. */
  key?: string;
  count: number;
  records: QueriedRecord[];
}

/**
 * Records split by group, in view order. While more records are to load, groups after the last
 * loaded record are left out, so an empty group is never shown before its records arrive.
 */
export function sections(result: DatabaseQueryResult): Section[] {
  if (!result.groups) return [{ count: result.total, records: result.records }];
  let groups = result.groups;
  if (result.hasMore) {
    const last = result.records.at(-1)?.group;
    const index = groups.findIndex((g) => g.key === last);
    groups = groups.slice(0, index + 1);
  }
  return groups.map((group) => ({
    key: group.key,
    count: group.count,
    records: result.records.filter((r) => r.group === group.key),
  }));
}

export function GroupLabel({
  db,
  view,
  groupKey,
  count,
}: {
  db: DatabaseProps;
  view: DatabaseView;
  groupKey: string;
  count: number;
}) {
  const property = db.properties.find((p) => p.id === view.groupBy);
  if (!property) return null;
  let label;
  if (property.type === 'checkbox') {
    label = <span>{groupKey === 'true' ? 'Checked' : 'Unchecked'}</span>;
  } else if (groupKey === EMPTY_GROUP) {
    label = <span className={styles.empty}>No {property.name}</span>;
  } else {
    const option = property.options?.find((o) => o.id === groupKey);
    label = option ? (
      <OptionChip option={option} status={property.type === 'status'} />
    ) : (
      <span>{groupKey}</span>
    );
  }
  return (
    <span className={styles.groupLabel}>
      {label}
      <span className={styles.groupCount}>{count}</span>
    </span>
  );
}
