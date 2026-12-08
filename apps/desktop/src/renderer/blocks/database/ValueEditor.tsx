// Property values: how they show and how they are edited, in table cells, list rows and the
// record's property panel (ARCHITECTURE.md §6.7).
import {
  displayValue,
  type DatabaseProperty,
  type RecordValue,
  type SelectOption,
} from '@mynote/model';
import { useState } from 'react';
import { anchorBelow, Popover, type Anchor } from '../../ui/popover/Popover';
import styles from './Database.module.css';

export function OptionChip({ option, status }: { option: SelectOption; status?: boolean }) {
  return (
    <span
      className={`${styles.chip} ${status ? styles.statusChip : ''}`}
      data-color={option.color}
      data-testid="option-chip"
    >
      {option.name}
    </span>
  );
}

/** A value read-only: chips for options, ✓ for a checked box, text otherwise. */
export function ValueDisplay({
  property,
  value,
}: {
  property: DatabaseProperty;
  value: RecordValue | undefined;
}) {
  if (value === undefined) return null;
  if (property.type === 'select' || property.type === 'status' || property.type === 'multiSelect') {
    const ids = Array.isArray(value) ? value : [String(value)];
    const options = (property.options ?? []).filter((o) => ids.includes(o.id));
    return (
      <span className={styles.chips}>
        {options.map((o) => (
          <OptionChip key={o.id} option={o} status={property.type === 'status'} />
        ))}
      </span>
    );
  }
  return <span className={styles.valueText}>{displayValue(property, value)}</span>;
}

export interface ValueEditorProps {
  property: DatabaseProperty;
  value: RecordValue | undefined;
  onChange(value: RecordValue | null): void;
  /** Adds an option to the property and returns its ID (select, multi-select, status). */
  onCreateOption(name: string): Promise<string | null>;
  testId?: string;
}

/** An editor for one value; commits on Enter, blur or pick. */
export function ValueEditor(props: ValueEditorProps) {
  const { property, value, onChange, testId } = props;
  switch (property.type) {
    case 'checkbox':
      return (
        <input
          type="checkbox"
          className={styles.checkbox}
          data-testid={testId}
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
      );
    case 'date':
      return (
        <input
          type="date"
          className={styles.input}
          data-testid={testId}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value === '' ? null : event.target.value)}
        />
      );
    case 'select':
    case 'status':
    case 'multiSelect':
      return <OptionsEditor {...props} />;
    case 'number':
      return (
        <TextInput
          testId={testId}
          inputMode="decimal"
          value={typeof value === 'number' ? String(value) : ''}
          onCommit={(text) => {
            const trimmed = text.trim();
            if (trimmed === '') return onChange(null);
            const number = Number(trimmed.replace(',', '.'));
            if (Number.isFinite(number)) onChange(number);
          }}
        />
      );
    default:
      return (
        <TextInput
          testId={testId}
          value={typeof value === 'string' ? value : ''}
          onCommit={(text) => onChange(text === '' ? null : text)}
        />
      );
  }
}

/** A text box that keeps what is typed until Enter or blur; Escape puts the stored value back. */
export function TextInput({
  value,
  onCommit,
  testId,
  placeholder,
  inputMode,
  autoFocus,
  className,
}: {
  value: string;
  onCommit(text: string): void;
  testId?: string | undefined;
  placeholder?: string;
  inputMode?: 'decimal';
  autoFocus?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      className={className ?? styles.input}
      data-testid={testId}
      value={draft ?? value}
      placeholder={placeholder}
      inputMode={inputMode}
      autoFocus={autoFocus}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
          event.currentTarget.blur();
        } else if (event.key === 'Escape') {
          setDraft(null);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function OptionsEditor({ property, value, onChange, onCreateOption, testId }: ValueEditorProps) {
  const [open, setOpen] = useState<Anchor | null>(null);
  const [query, setQuery] = useState('');
  const multi = property.type === 'multiSelect';
  const selected = value === undefined ? [] : Array.isArray(value) ? value : [String(value)];
  const options = property.options ?? [];
  const matches = options.filter((o) => o.name.toLowerCase().includes(query.trim().toLowerCase()));
  const exact = options.some((o) => o.name === query.trim());

  const pick = (id: string) => {
    if (multi) {
      const next = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
      onChange(next.length > 0 ? next : null);
    } else {
      onChange(selected[0] === id ? null : id);
      setOpen(null);
    }
  };
  const create = async () => {
    const name = query.trim();
    if (!name) return;
    const id = await onCreateOption(name);
    setQuery('');
    if (!id) return;
    if (multi) onChange([...selected, id]);
    else {
      onChange(id);
      setOpen(null);
    }
  };

  return (
    <>
      <button
        type="button"
        className={styles.optionsButton}
        data-testid={testId}
        onClick={(event) => setOpen(anchorBelow(event.currentTarget))}
      >
        <ValueDisplay property={property} value={value} />
        {selected.length === 0 && <span className={styles.empty}>Empty</span>}
      </button>
      {open && (
        <Popover at={open} onClose={() => setOpen(null)} testId="option-picker" width={260}>
          <input
            className={styles.input}
            autoFocus
            placeholder={multi ? 'Search or add options' : 'Search or add an option'}
            data-testid="option-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              const first = matches[0];
              if (first && (exact || !query.trim())) pick(first.id);
              else void create();
            }}
          />
          <div className={styles.optionList} role="listbox">
            {matches.map((option) => (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={selected.includes(option.id)}
                className={styles.optionRow}
                data-testid="option-item"
                data-option-id={option.id}
                onClick={() => pick(option.id)}
              >
                <OptionChip option={option} />
                {selected.includes(option.id) && <span aria-hidden="true">✓</span>}
              </button>
            ))}
            {query.trim() && !exact && (
              <button
                type="button"
                className={styles.optionRow}
                data-testid="option-create"
                onClick={() => void create()}
              >
                Create “{query.trim()}”
              </button>
            )}
            {selected.length > 0 && (
              <button
                type="button"
                className={styles.optionRow}
                onClick={() => {
                  onChange(null);
                  setOpen(null);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </Popover>
      )}
    </>
  );
}
