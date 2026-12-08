// A record's properties above its body, in the side peek or full width (PLAN.md P5.5). Shows
// nothing for a page that is not a record.
import { addOption, type PropertyType } from '@mynote/model';
import { useEffect, useState } from 'react';
import type { RecordDetails } from '../../../shared/bridge';
import { request } from '../../services/bridge';
import { useRevision } from '../../services/workspace';
import { saveDatabase, setRecordValue } from './actions';
import styles from './Database.module.css';
import { ValueEditor } from './ValueEditor';
import { Icon } from '../../ui/icon/Icon';
import type { IconName } from '../../ui/icon/icons';

/** The icon beside a property's name (design/ui-prototype.html, record properties). */
const TYPE_ICONS: Record<PropertyType, IconName> = {
  title: 'text',
  text: 'text',
  number: 'text',
  select: 'status',
  multiSelect: 'tags',
  status: 'status',
  date: 'cal',
  checkbox: 'checkbox',
  url: 'link',
};

export function RecordProperties({ pageId }: { pageId: string }) {
  const revision = useRevision();
  const [record, setRecord] = useState<RecordDetails | null>(null);
  useEffect(() => {
    let cancelled = false;
    void request('records.get', { id: pageId }).then((answer) => {
      if (!cancelled) setRecord(answer.ok ? answer.value : null);
    });
    return () => {
      cancelled = true;
    };
  }, [pageId, revision]);
  if (!record) return null;
  const { database } = record;
  return (
    <div className={styles.recordProperties} data-testid="record-properties">
      {database.properties
        .filter((p) => p.type !== 'title')
        .map((property) => (
          <div key={property.id} style={{ display: 'contents' }} data-property-id={property.id}>
            <div className={styles.recordLabel}>
              <Icon name={TYPE_ICONS[property.type]} size={14} />
              <span>{property.name || 'Untitled'}</span>
            </div>
            <div
              className={styles.recordValue}
              data-testid="record-property"
              data-property-id={property.id}
            >
              <ValueEditor
                property={property}
                value={record.values[property.id]}
                testId="record-value"
                onChange={(value) => void setRecordValue(pageId, property.id, value)}
                onCreateOption={async (name) => {
                  const { db, optionId } = addOption(database, property.id, name);
                  return (await saveDatabase(database.id, db)) ? optionId : null;
                }}
              />
            </div>
          </div>
        ))}
    </div>
  );
}
