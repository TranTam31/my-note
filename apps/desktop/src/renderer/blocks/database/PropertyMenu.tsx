// A property's menu (PLAN.md P5.2): rename, change type, edit options, sort, hide, delete.
import {
  addOption,
  changePropertyType,
  COLORS,
  deleteOption,
  deleteProperty,
  moveOption,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  renameProperty,
  setColumnVisible,
  STATUS_GROUPS,
  updateOption,
  updateView,
  type Color,
  type DatabaseProps,
  type PropertyType,
  type StatusGroup,
} from '@mynote/model';
import { useState } from 'react';
import styles from './Database.module.css';
import { TextInput } from './ValueEditor';
import { Icon } from '../../ui/icon/Icon';

const GROUP_NAMES: Record<StatusGroup, string> = {
  todo: 'To-do',
  inProgress: 'In progress',
  complete: 'Complete',
};

export interface PropertyMenuProps {
  db: DatabaseProps;
  viewId: string;
  propertyId: string;
  save(next: DatabaseProps): void;
  onClose(): void;
}

export function PropertyMenu({ db, viewId, propertyId, save, onClose }: PropertyMenuProps) {
  const [confirming, setConfirming] = useState(false);
  const property = db.properties.find((p) => p.id === propertyId);
  if (!property) return null;
  const isTitle = property.type === 'title';
  const hasOptions =
    property.type === 'select' || property.type === 'multiSelect' || property.type === 'status';
  const options = property.options ?? [];

  return (
    <div className={styles.menuBody} data-testid="property-menu" data-property-id={propertyId}>
      <label className={styles.field}>
        <span>Name</span>
        <TextInput
          testId="property-name"
          value={property.name}
          onCommit={(name) => save(renameProperty(db, propertyId, name))}
        />
      </label>
      <label className={styles.field}>
        <span>Type</span>
        <select
          className={styles.select}
          data-testid="property-type"
          value={property.type}
          disabled={isTitle}
          onChange={(event) =>
            save(changePropertyType(db, propertyId, event.target.value as PropertyType))
          }
        >
          {PROPERTY_TYPES.filter((t) => isTitle || t !== 'title').map((type) => (
            <option key={type} value={type}>
              {PROPERTY_TYPE_NAMES[type]}
            </option>
          ))}
        </select>
      </label>

      {hasOptions && (
        <div className={styles.optionsEditor} data-testid="property-options">
          <div className={styles.sectionLabel}>Options</div>
          {options.map((option, index) => (
            <div key={option.id} className={styles.optionEditRow} data-testid="option-edit">
              <TextInput
                value={option.name}
                testId="option-name"
                onCommit={(name) =>
                  name.trim() &&
                  save(updateOption(db, propertyId, option.id, { name: name.trim() }))
                }
              />
              <select
                className={styles.select}
                aria-label="Color"
                value={option.color}
                onChange={(event) =>
                  save(
                    updateOption(db, propertyId, option.id, { color: event.target.value as Color }),
                  )
                }
              >
                {COLORS.map((color) => (
                  <option key={color} value={color}>
                    {color}
                  </option>
                ))}
              </select>
              {property.type === 'status' && (
                <select
                  className={styles.select}
                  aria-label="Group"
                  value={option.group}
                  onChange={(event) =>
                    save(
                      updateOption(db, propertyId, option.id, {
                        group: event.target.value as StatusGroup,
                      }),
                    )
                  }
                >
                  {STATUS_GROUPS.map((group) => (
                    <option key={group} value={group}>
                      {GROUP_NAMES[group]}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                className={styles.iconButton}
                aria-label="Move up"
                disabled={index === 0}
                onClick={() => save(moveOption(db, propertyId, option.id, index - 1))}
              >
                <Icon name="arrow-up" size={13} />
              </button>
              <button
                type="button"
                className={styles.iconButton}
                aria-label="Delete option"
                data-testid="option-delete"
                onClick={() => save(deleteOption(db, propertyId, option.id))}
              >
                <Icon name="x" size={12} />
              </button>
            </div>
          ))}
          <button
            type="button"
            className={styles.textButton}
            data-testid="option-add"
            onClick={() =>
              save(addOption(db, propertyId, `Option ${options.length + 1}`, 'todo').db)
            }
          >
            + Add option
          </button>
        </div>
      )}

      <div className={styles.menuActions}>
        <button
          type="button"
          className={styles.menuItem}
          data-testid="property-sort-asc"
          onClick={() => {
            save(updateView(db, viewId, { sorts: [{ propertyId, direction: 'asc' }] }));
            onClose();
          }}
        >
          Sort ascending
        </button>
        <button
          type="button"
          className={styles.menuItem}
          data-testid="property-sort-desc"
          onClick={() => {
            save(updateView(db, viewId, { sorts: [{ propertyId, direction: 'desc' }] }));
            onClose();
          }}
        >
          Sort descending
        </button>
        {!isTitle && (
          <button
            type="button"
            className={styles.menuItem}
            data-testid="property-hide"
            onClick={() => {
              save(setColumnVisible(db, viewId, propertyId, false));
              onClose();
            }}
          >
            Hide in this view
          </button>
        )}
        {!isTitle && (
          <button
            type="button"
            className={`${styles.menuItem} ${styles.danger}`}
            data-testid="property-delete"
            onClick={() => {
              if (!confirming) return setConfirming(true);
              save(deleteProperty(db, propertyId));
              onClose();
            }}
          >
            {confirming ? 'Click again to delete the property' : 'Delete property'}
          </button>
        )}
      </div>
    </div>
  );
}
