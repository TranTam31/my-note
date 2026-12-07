// Reading and writing record values (ARCHITECTURE.md §6.7). A schema change writes only the
// database block, so stored values may no longer fit their property's type: they are read
// leniently, and written strictly.
import { DATABASE_LIMITS, type DatabaseProperty, type RecordValue } from './schema';

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day written `YYYY-MM-DD` (no time, no time zone). */
export function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Case and Vietnamese accents ignored (đ counts as d), for text matching (§6.7). */
export function foldText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
}

function optionIds(property: DatabaseProperty): Set<string> {
  return new Set((property.options ?? []).map((o) => o.id));
}

function optionNames(property: DatabaseProperty, ids: readonly string[]): string {
  const byId = new Map((property.options ?? []).map((o) => [o.id, o.name]));
  return ids
    .map((id) => byId.get(id))
    .filter((n): n is string => n !== undefined)
    .join(', ');
}

/**
 * A stored value as its property's current type sees it, or null when it is empty or does not
 * fit (a value written under an earlier type). The title property is not read here.
 */
export function readValue(property: DatabaseProperty, raw: unknown): RecordValue | null {
  if (raw === undefined || raw === null) return property.type === 'checkbox' ? false : null;
  switch (property.type) {
    case 'title':
      return null;
    case 'text':
    case 'url': {
      let text: string | null = null;
      if (typeof raw === 'string') {
        // An option ID written under a select type reads as the option's name.
        text = optionIds(property).has(raw) ? optionNames(property, [raw]) : raw;
      } else if (typeof raw === 'number') text = String(raw);
      else if (Array.isArray(raw)) text = optionNames(property, raw as string[]);
      return text ? text : null;
    }
    case 'number': {
      if (typeof raw === 'number') return raw;
      if (typeof raw === 'string' && raw.trim() !== '') {
        const parsed = Number(raw.trim());
        return Number.isFinite(parsed) ? parsed : null;
      }
      return null;
    }
    case 'select':
    case 'status': {
      const ids = optionIds(property);
      if (typeof raw === 'string') return ids.has(raw) ? raw : null;
      if (Array.isArray(raw)) return (raw as string[]).find((id) => ids.has(id)) ?? null;
      return null;
    }
    case 'multiSelect': {
      const ids = optionIds(property);
      const list = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? (raw as string[]) : [];
      const kept = list.filter((id) => ids.has(id));
      return kept.length > 0 ? kept : null;
    }
    case 'date':
      return typeof raw === 'string' && isCalendarDate(raw) ? raw : null;
    case 'checkbox':
      return raw === true;
  }
}

export function isEmptyValue(value: RecordValue | null): boolean {
  if (value === null || value === '') return true;
  return Array.isArray(value) && value.length === 0;
}

export type WriteCheck = { ok: true; value: RecordValue | null } | { ok: false; message: string };

/**
 * Checks a value written by the user for a property: the stored value, or null to remove it
 * (cleared text, no options, an unchecked checkbox). The title is written as the record's title.
 */
export function checkValueForWrite(property: DatabaseProperty, value: unknown): WriteCheck {
  const fail = (message: string): WriteCheck => ({ ok: false, message });
  if (value === null || value === undefined) return { ok: true, value: null };
  switch (property.type) {
    case 'title':
      return fail('The title is changed as the record title.');
    case 'text':
    case 'url':
      if (typeof value !== 'string') return fail(`${property.name} takes text.`);
      if (value.length > DATABASE_LIMITS.text) return fail(`${property.name} is too long.`);
      return { ok: true, value: value === '' ? null : value };
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return fail(`${property.name} takes a number.`);
      }
      return { ok: true, value };
    case 'select':
    case 'status':
      if (typeof value !== 'string' || !optionIds(property).has(value)) {
        return fail(`${property.name} has no such option.`);
      }
      return { ok: true, value };
    case 'multiSelect': {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
        return fail(`${property.name} takes a list of options.`);
      }
      const ids = optionIds(property);
      const list = [...new Set(value as string[])];
      if (list.some((id) => !ids.has(id))) return fail(`${property.name} has no such option.`);
      return { ok: true, value: list.length > 0 ? list : null };
    }
    case 'date':
      if (typeof value !== 'string' || !isCalendarDate(value)) {
        return fail(`${property.name} takes a day written YYYY-MM-DD.`);
      }
      return { ok: true, value };
    case 'checkbox':
      if (typeof value !== 'boolean') return fail(`${property.name} is checked or not.`);
      return { ok: true, value: value ? true : null };
  }
}

/** A value as plain text: option names, numbers, days, ✓ for a checked box. */
export function displayValue(property: DatabaseProperty, value: RecordValue | null): string {
  if (value === null) return '';
  switch (property.type) {
    case 'select':
    case 'status':
    case 'multiSelect':
      return optionNames(property, Array.isArray(value) ? value : [String(value)]);
    case 'checkbox':
      return value === true ? '✓' : '';
    default:
      return String(value);
  }
}
