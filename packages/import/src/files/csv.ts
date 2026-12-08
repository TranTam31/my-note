// CSV → a database (ARCHITECTURE.md §11.2). The first row names the columns. Nothing is guessed:
// the person picks the title column and each column's type, and values that do not fit their
// type are left empty and counted. The file becomes a page holding the database, one record a row.
import { posix } from 'node:path';
import {
  checkValueForWrite,
  COLORS,
  DATABASE_LIMITS,
  isCalendarDate,
  parseWebUrl,
  type Color,
  type DatabaseProperty,
  type DatabaseProps,
  type RecordValues,
  type SelectOption,
} from '@mynote/model';
import { deriveId, ReportBuilder, type ImportPlan } from './plan';

export const CSV_LIMITS = {
  maxFileBytes: 64 * 1024 * 1024,
  maxRows: 100_000,
  maxColumns: DATABASE_LIMITS.properties,
  maxCell: DATABASE_LIMITS.text,
  /** Rows shown in the dialog where the person picks the types. */
  sampleRows: 8,
};

export const CSV_COLUMN_TYPES = [
  'text',
  'number',
  'select',
  'multiSelect',
  'date',
  'checkbox',
  'url',
  'skip',
] as const;
export type CsvColumnType = (typeof CSV_COLUMN_TYPES)[number];

export interface CsvChoices {
  /** Index of the column whose values become record titles. */
  titleColumn: number;
  /** One per column; the title column's entry is ignored. */
  types: CsvColumnType[];
  /** How to read dates such as 03/04/2026 (ISO dates are always read). */
  dateOrder: 'dmy' | 'mdy';
  /** The decimal separator: "1,234.5" or "1.234,5". */
  decimal: '.' | ',';
}

export interface CsvTable {
  columns: string[];
  rows: string[][];
  /** Rows past the limit, left out. */
  droppedRows: number;
  /** Columns past the limit, left out. */
  droppedColumns: number;
  /** Rows with more cells than the header (the extra cells are left out). */
  longRows: number;
  /** The file was not UTF-8 and was read as Windows-1252. */
  legacyEncoding: boolean;
  delimiter: string;
}

export interface CsvPreview {
  columns: string[];
  sample: string[][];
  rowCount: number;
  /** A suggestion only: files separated by semicolons usually write decimals with a comma. */
  decimal: '.' | ',';
}

export class CsvError extends Error {
  constructor(
    readonly code: 'empty' | 'too-large',
    message: string,
  ) {
    super(message);
  }
}

/** UTF-8 (with or without a byte order mark); anything else is read as Windows-1252. */
export function decodeCsv(bytes: Uint8Array): { text: string; legacy: boolean } {
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\ufeff/, ''),
      legacy: false,
    };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), legacy: true };
  }
}

/** Comma, semicolon (Excel in many locales) or tab: whichever the first line has most of. */
export function detectDelimiter(text: string): string {
  const counts = new Map([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ]);
  let quoted = false;
  for (const ch of text.slice(0, 64 * 1024)) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) break;
    else if (!quoted && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1);
  }
  let best = ',';
  for (const [delimiter, count] of counts) if (count > counts.get(best)!) best = delimiter;
  return best;
}

/**
 * RFC 4180 rows: quoted fields may hold delimiters, quotes ("") and line breaks. Stops after
 * `maxRows` rows and reports how many more there were. Blank lines are skipped.
 */
export function parseCsvRows(
  text: string,
  delimiter: string,
  maxRows: number,
): { rows: string[][]; more: number } {
  const rows: string[][] = [];
  let more = 0;
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let fieldStarted = false;
  const endRow = () => {
    row.push(field);
    field = '';
    fieldStarted = false;
    if (!(row.length === 1 && row[0] === '')) {
      if (rows.length < maxRows) rows.push(row);
      else more++;
    }
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else if (field.length < CSV_LIMITS.maxCell) {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && !fieldStarted) {
      quoted = true;
      fieldStarted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
      fieldStarted = false;
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      fieldStarted = true;
      if (field.length < CSV_LIMITS.maxCell) field += ch;
    }
  }
  if (field !== '' || row.length > 0 || fieldStarted) endRow();
  return { rows, more };
}

/** The header and rows of a CSV file, within the limits. */
export function readCsv(bytes: Uint8Array): CsvTable {
  if (bytes.length > CSV_LIMITS.maxFileBytes) {
    throw new CsvError('too-large', 'The CSV file is larger than 64 MB.');
  }
  const { text, legacy } = decodeCsv(bytes);
  const delimiter = detectDelimiter(text);
  const { rows, more } = parseCsvRows(text, delimiter, CSV_LIMITS.maxRows + 1);
  const header = rows.shift();
  if (!header || header.every((cell) => cell.trim() === '')) {
    throw new CsvError('empty', 'The CSV file has no header row.');
  }
  const width = Math.min(header.length, CSV_LIMITS.maxColumns);
  const used = new Set<string>();
  const columns = header.slice(0, width).map((raw, index) => {
    const base = raw.trim().slice(0, DATABASE_LIMITS.name) || `Column ${index + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++)
      name = `${base.slice(0, DATABASE_LIMITS.name - 6)} (${n})`;
    used.add(name.toLowerCase());
    return name;
  });
  let longRows = 0;
  // Rows with no value at all (spreadsheets leave them at the end) are not records.
  const filled = rows.filter((row) => row.some((cell) => cell.trim() !== ''));
  const body = filled.map((row) => {
    if (row.length > header.length) longRows++;
    const cells = row.slice(0, width);
    while (cells.length < width) cells.push('');
    return cells;
  });
  return {
    columns,
    rows: body,
    droppedRows: more,
    droppedColumns: header.length - width,
    longRows,
    legacyEncoding: legacy,
    delimiter,
  };
}

export function previewCsv(table: CsvTable): CsvPreview {
  return {
    columns: table.columns,
    sample: table.rows.slice(0, CSV_LIMITS.sampleRows),
    rowCount: table.rows.length,
    decimal: table.delimiter === ';' ? ',' : '.',
  };
}

const TRUE_WORDS = new Set(['true', 'yes', 'y', 'x', '1', '✓', '✔', 'checked', 'on', 'có']);
const FALSE_WORDS = new Set(['false', 'no', 'n', '0', '', 'unchecked', 'off', 'không']);
const OPTION_COLORS = COLORS.filter((c) => c !== 'default') as Color[];

/**
 * A number written by people: digits with group separators, a sign, a currency or a percent sign.
 * `decimal` says which of "." and "," ends the whole part; the other one only groups digits.
 */
export function readNumber(text: string, decimal: '.' | ','): number | null {
  const match =
    /^\s*([+\-−]?)\s*(?:[$€£¥₫]\s*)?([\d.,\s]*\d[\d.,]*)\s*(?:%|[$€£¥₫]|đ|vnd|usd|eur)?\s*$/i.exec(
      text,
    );
  if (!match) return null;
  const group = decimal === '.' ? ',' : '.';
  const digits = match[2]!.replace(/[\s]/g, '').split(group).join('');
  if (digits.split(decimal).length > 2) return null;
  const value = Number(`${match[1] ? '-' : ''}${digits.replace(decimal, '.')}`);
  return Number.isFinite(value) ? value : null;
}

/** A calendar day from ISO, day-first or month-first numbers, or "Dec 8, 2026". */
export function readDate(
  text: string,
  order: 'dmy' | 'mdy',
): { day: string; simplified: boolean } | null {
  const pad = (n: number) => String(n).padStart(2, '0');
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(.*)$/.exec(text);
  if (iso) {
    const day = `${iso[1]}-${pad(Number(iso[2]))}-${pad(Number(iso[3]))}`;
    return isCalendarDate(day) ? { day, simplified: iso[4]!.trim() !== '' } : null;
  }
  const numeric = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(.*)$/.exec(text);
  if (numeric) {
    const [a, b] = [Number(numeric[1]), Number(numeric[2])];
    const [d, m] = order === 'dmy' ? [a, b] : [b, a];
    const day = `${numeric[3]}-${pad(m)}-${pad(d)}`;
    return isCalendarDate(day) ? { day, simplified: numeric[4]!.trim() !== '' } : null;
  }
  if (/[a-z]{3}/i.test(text)) {
    const time = Date.parse(`${text.replace(/\s+\d{1,2}:\d{2}.*$/, '')} 12:00 UTC`);
    if (!Number.isFinite(time)) return null;
    const date = new Date(time);
    const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
    return isCalendarDate(day) ? { day, simplified: /\d{1,2}:\d{2}/.test(text) } : null;
  }
  return null;
}

export interface CsvImportOptions {
  runId: string;
  /** The file name; the page and the database take it without the extension. */
  name: string;
  choices: CsvChoices;
}

/** The page, its database and one record per row. */
export function planCsvImport(table: CsvTable, options: CsvImportOptions): ImportPlan {
  const { runId, choices } = options;
  const report = new ReportBuilder();
  const title =
    posix
      .basename(options.name)
      .replace(/\.[^.]+$/, '')
      .slice(0, 10_000) || 'CSV';
  if (
    !Number.isInteger(choices.titleColumn) ||
    choices.titleColumn < 0 ||
    choices.titleColumn >= table.columns.length
  ) {
    throw new RangeError('The title column is not one of the columns.');
  }
  const properties: DatabaseProperty[] = [];
  const byColumn = new Map<number, DatabaseProperty>();
  table.columns.forEach((name, index) => {
    const id = deriveId(runId, `csv/property/${index}`);
    if (index === choices.titleColumn) {
      const property: DatabaseProperty = { id, name, type: 'title' };
      properties.push(property);
      byColumn.set(index, property);
      return;
    }
    const type = choices.types[index] ?? 'text';
    if (type === 'skip') return;
    const property: DatabaseProperty = { id, name, type };
    if (type === 'select' || type === 'multiSelect') {
      const seen = new Map<string, SelectOption>();
      for (const row of table.rows) {
        const cell = row[index]!.trim();
        const names = type === 'select' ? [cell] : cell.split(',').map((s) => s.trim());
        for (const option of names) {
          const key = option.slice(0, DATABASE_LIMITS.name);
          if (key === '' || seen.has(key) || seen.size >= DATABASE_LIMITS.options) continue;
          seen.set(key, {
            id: deriveId(runId, `csv/property/${index}/option/${key}`),
            name: key,
            color: OPTION_COLORS[seen.size % OPTION_COLORS.length]!,
          });
        }
      }
      property.options = [...seen.values()];
    }
    properties.push(property);
    byColumn.set(index, property);
  });
  // The title first, as in every database.
  properties.sort((a, b) => (a.type === 'title' ? -1 : b.type === 'title' ? 1 : 0));

  const databaseId = deriveId(runId, 'csv/database');
  const records = table.rows.map((row, r) => {
    const values: RecordValues = {};
    let recordTitle = '';
    row.forEach((raw, index) => {
      const property = byColumn.get(index);
      if (!property) return;
      const cell = raw.trim();
      if (property.type === 'title') {
        recordTitle = cell.slice(0, 10_000);
        return;
      }
      if (cell === '') return;
      let value: unknown = null;
      switch (property.type) {
        case 'text':
          value = raw;
          break;
        case 'number':
          value = readNumber(cell, choices.decimal);
          break;
        case 'url':
          value = parseWebUrl(cell) ? cell : null;
          break;
        case 'checkbox': {
          const word = cell.toLowerCase();
          value = TRUE_WORDS.has(word) ? true : FALSE_WORDS.has(word) ? false : null;
          if (value === false) return;
          break;
        }
        case 'date': {
          const date = readDate(cell, choices.dateOrder);
          value = date?.day ?? null;
          if (date?.simplified) {
            report.add(
              'value-simplified',
              'Dates with a time kept their day only.',
              `${property.name}: ${cell.slice(0, 40)}`,
            );
          }
          break;
        }
        case 'select':
          value = property.options?.find((o) => o.name === cell.slice(0, 200))?.id ?? null;
          break;
        case 'multiSelect': {
          const names = cell
            .split(',')
            .map((s) => s.trim().slice(0, 200))
            .filter(Boolean);
          const ids = names
            .map((n) => property.options?.find((o) => o.name === n)?.id)
            .filter((id): id is string => id !== undefined);
          value = ids.length === names.length && ids.length > 0 ? [...new Set(ids)] : null;
          break;
        }
      }
      const checked = value === null ? null : checkValueForWrite(property, value);
      if (!checked || !checked.ok || checked.value === null) {
        report.add(
          'invalid-value',
          'Some values did not fit their column’s type and were left empty.',
          `${property.name}: ${cell.slice(0, 40)}`,
        );
        return;
      }
      values[property.id] = checked.value;
    });
    report.records++;
    const props: Record<string, unknown> = { title: recordTitle };
    if (Object.keys(values).length > 0) props.values = values;
    return {
      id: deriveId(runId, `csv/row/${r}`),
      type: 'page',
      props,
      content: null,
      children: [],
    };
  });

  if (table.droppedRows > 0) {
    report.add(
      'value-simplified',
      `Only the first ${CSV_LIMITS.maxRows.toLocaleString('en')} rows were imported.`,
      `${table.droppedRows} more`,
    );
  }
  if (table.droppedColumns > 0) {
    report.add(
      'value-simplified',
      `Only the first ${CSV_LIMITS.maxColumns} columns were imported.`,
      `${table.droppedColumns} more`,
    );
  }
  if (table.longRows > 0) {
    report.add(
      'value-simplified',
      'Some rows had cells past the last named column; those cells were left out.',
      undefined,
      table.longRows,
    );
  }
  if (table.legacyEncoding) {
    report.add(
      'value-simplified',
      'The file was not UTF-8 and was read as Windows-1252; if letters look wrong, save it as “CSV UTF-8” and import it again.',
    );
  }
  table.columns.forEach((name, i) => {
    if (choices.types[i] === 'skip' && i !== choices.titleColumn)
      report.add('file-skipped', 'Columns you chose to skip were left out.', name);
  });

  const view = {
    id: deriveId(runId, 'csv/view'),
    name: 'Table view',
    layout: 'table' as const,
    filters: [],
    sorts: [],
    columns: properties.map((p) => ({ propertyId: p.id, visible: true })),
  };
  const databaseProps: DatabaseProps = { title, properties, views: [view] };
  report.pages = 1;
  report.databases = 1;
  report.blocks = 1;
  const pageId = deriveId(runId, 'csv/page');
  return {
    roots: [
      {
        id: pageId,
        type: 'page',
        props: { title },
        content: null,
        children: [
          {
            id: databaseId,
            type: 'database',
            props: databaseProps,
            content: null,
            children: records,
          },
        ],
      },
    ],
    origins: [{ sourceSystem: 'csv', sourceId: posix.basename(options.name), localId: databaseId }],
    report: report.result(),
  };
}
