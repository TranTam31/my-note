import { describe, expect, it } from 'vitest';
import { blockTypes, type DatabaseProps } from '@mynote/model';
import {
  CsvError,
  detectDelimiter,
  parseCsvRows,
  planCsvImport,
  previewCsv,
  readCsv,
  readDate,
  readNumber,
  type CsvChoices,
  type ImportBlock,
} from '@mynote/import/files';

const encoder = new TextEncoder();
const csv = (text: string) => readCsv(encoder.encode(text));

function plan(text: string, choices: Partial<CsvChoices> & { types: CsvChoices['types'] }) {
  return planCsvImport(csv(text), {
    runId: 'run-csv',
    name: 'Danh sách.csv',
    choices: { titleColumn: 0, dateOrder: 'dmy', decimal: '.', ...choices },
  });
}

const all = (blocks: readonly ImportBlock[]): ImportBlock[] =>
  blocks.flatMap((b) => [b, ...all(b.children)]);

function expectValid(blocks: readonly ImportBlock[]): void {
  for (const block of all(blocks)) {
    const definition = blockTypes.get(block.type)!;
    expect(definition.props.safeParse(block.props).success, `${block.type} props`).toBe(true);
  }
}

describe('CSV: reading', () => {
  it('reads quotes, doubled quotes, line breaks in fields and CRLF', () => {
    const { rows, more } = parseCsvRows(
      'a,b\r\n"x, y","he said ""hi"""\r\n"two\nlines",z\n\n',
      ',',
      10,
    );
    expect(rows).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
      ['two\nlines', 'z'],
    ]);
    expect(more).toBe(0);
  });

  it('picks the delimiter the header uses most', () => {
    expect(detectDelimiter('a;b;c\n1,5;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n')).toBe('\t');
    expect(detectDelimiter('"a;b",c\n')).toBe(',');
    expect(detectDelimiter('single')).toBe(',');
  });

  it('names blank and repeated columns, pads short rows and counts long ones', () => {
    const table = csv('﻿Name,,Name\nA,1\nB,2,3,4\n');
    expect(table.columns).toEqual(['Name', 'Column 2', 'Name (2)']);
    expect(table.rows).toEqual([
      ['A', '1', ''],
      ['B', '2', '3'],
    ]);
    expect(table.longRows).toBe(1);
    expect(previewCsv(table)).toEqual({
      columns: table.columns,
      sample: table.rows,
      rowCount: 2,
      decimal: '.',
    });
    expect(previewCsv(csv('a;b\n1;2')).decimal).toBe(',');
  });

  it('falls back to Windows-1252 for files that are not UTF-8', () => {
    const table = readCsv(new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0x43, 0x61, 0x66, 0xe9]));
    expect(table.rows).toEqual([['Café']]);
    expect(table.legacyEncoding).toBe(true);
  });

  it('refuses an empty file', () => {
    expect(() => csv('')).toThrow(CsvError);
    expect(() => csv('\n\n')).toThrow(CsvError);
  });

  it('reads numbers with the separator the person chose', () => {
    expect(readNumber('1,200.50', '.')).toBe(1200.5);
    expect(readNumber('45.000', ',')).toBe(45000);
    expect(readNumber('45.000', '.')).toBe(45);
    expect(readNumber('1.234,5 ₫', ',')).toBe(1234.5);
    expect(readNumber('$ 3', '.')).toBe(3);
    expect(readNumber('-12 %', '.')).toBe(-12);
    expect(readNumber('1 000 000', '.')).toBe(1000000);
    expect(readNumber('1.2.3', '.')).toBeNull();
    expect(readNumber('abc12', '.')).toBeNull();
    expect(readNumber('12abc', '.')).toBeNull();
  });

  it('reads ISO, day-first, month-first and written dates', () => {
    expect(readDate('2026-12-08', 'dmy')).toEqual({ day: '2026-12-08', simplified: false });
    expect(readDate('2026/1/5 10:30', 'dmy')).toEqual({ day: '2026-01-05', simplified: true });
    expect(readDate('03/04/2026', 'dmy')).toEqual({ day: '2026-04-03', simplified: false });
    expect(readDate('03/04/2026', 'mdy')).toEqual({ day: '2026-03-04', simplified: false });
    expect(readDate('December 8, 2026', 'dmy')).toEqual({ day: '2026-12-08', simplified: false });
    expect(readDate('31/02/2026', 'dmy')).toBeNull();
    expect(readDate('soon', 'dmy')).toBeNull();
  });
});

describe('CSV: a database from the person’s choices', () => {
  const TEXT = [
    'Tên,Ghi chú,Giá,Loại,Thẻ,Ngày,Xong,Trang,Bỏ',
    'Một,"dòng 1\ndòng 2","1,200.50",A,"x, y",08/12/2026,yes,https://example.com,z',
    'Hai,,abc,B,y,2026-12-09 10:00,no,not a url,z',
    'Ba,c,12 %,A,,31/02/2026,maybe,,z',
    ',,,,,,,,',
  ].join('\n');
  const TYPES: CsvChoices['types'] = [
    'text',
    'text',
    'number',
    'select',
    'multiSelect',
    'date',
    'checkbox',
    'url',
    'skip',
  ];

  it('makes a page holding a database with one record per row', () => {
    const result = plan(TEXT, { types: TYPES });
    expectValid(result.roots);
    expect(result.roots).toHaveLength(1);
    const page = result.roots[0]!;
    expect(page.props).toEqual({ title: 'Danh sách' });
    const database = page.children[0]!;
    expect(database.type).toBe('database');
    const props = database.props as DatabaseProps;
    expect(props.title).toBe('Danh sách');
    expect(props.properties.map((p) => [p.name, p.type])).toEqual([
      ['Tên', 'title'],
      ['Ghi chú', 'text'],
      ['Giá', 'number'],
      ['Loại', 'select'],
      ['Thẻ', 'multiSelect'],
      ['Ngày', 'date'],
      ['Xong', 'checkbox'],
      ['Trang', 'url'],
    ]);
    const select = props.properties[3]!;
    expect(select.options!.map((o) => o.name)).toEqual(['A', 'B']);
    expect(new Set(select.options!.map((o) => o.color)).size).toBe(2);
    expect(props.properties[4]!.options!.map((o) => o.name)).toEqual(['x', 'y']);
    expect(props.views[0]!.columns).toHaveLength(8);

    // The row with no value at all is left out.
    expect(database.children).toHaveLength(3);
    const byName = (name: string) => props.properties.find((p) => p.name === name)!.id;
    const [one, two, three] = database.children.map(
      (r) => r.props as { title: string; values?: Record<string, unknown> },
    );
    expect(one!.title).toBe('Một');
    expect(one!.values).toEqual({
      [byName('Ghi chú')]: 'dòng 1\ndòng 2',
      [byName('Giá')]: 1200.5,
      [byName('Loại')]: select.options![0]!.id,
      [byName('Thẻ')]: props.properties[4]!.options!.map((o) => o.id),
      [byName('Ngày')]: '2026-12-08',
      [byName('Xong')]: true,
      [byName('Trang')]: 'https://example.com',
    });
    expect(two!.values).toEqual({
      [byName('Loại')]: select.options![1]!.id,
      [byName('Thẻ')]: [props.properties[4]!.options![1]!.id],
      [byName('Ngày')]: '2026-12-09',
    });
    expect(three!.values).toEqual({
      [byName('Ghi chú')]: 'c',
      [byName('Giá')]: 12,
      [byName('Loại')]: select.options![0]!.id,
    });

    expect(result.report).toMatchObject({ pages: 1, databases: 1, records: 3 });
    const issues = Object.fromEntries(result.report.issues.map((i) => [i.message, i]));
    const invalid = issues['Some values did not fit their column’s type and were left empty.']!;
    expect(invalid.count).toBe(4);
    expect(invalid.examples).toEqual([
      'Giá: abc',
      'Trang: not a url',
      'Ngày: 31/02/2026',
      'Xong: maybe',
    ]);
    expect(issues['Dates with a time kept their day only.']!.count).toBe(1);
    expect(issues['Columns you chose to skip were left out.']!.examples).toEqual(['Bỏ']);
    expect(result.origins).toEqual([
      { sourceSystem: 'csv', sourceId: 'Danh sách.csv', localId: database.id },
    ]);
  });

  it('puts the chosen title column first and keeps the rest in file order', () => {
    const result = plan('a,b,c\n1,2,3', { titleColumn: 2, types: ['number', 'text', 'text'] });
    const props = result.roots[0]!.children[0]!.props as DatabaseProps;
    expect(props.properties.map((p) => [p.name, p.type])).toEqual([
      ['c', 'title'],
      ['a', 'number'],
      ['b', 'text'],
    ]);
    expect(result.roots[0]!.children[0]!.children[0]!.props).toMatchObject({ title: '3' });
  });

  it('refuses a title column that is not there', () => {
    expect(() => plan('a\n1', { titleColumn: 3, types: ['text'] })).toThrow(RangeError);
  });

  it('caps rows and reports the rest', () => {
    const rows = Array.from({ length: 100_005 }, (_, i) => `r${i}`).join('\n');
    const table = csv(`Name\n${rows}`);
    expect(table.rows).toHaveLength(100_000);
    expect(table.droppedRows).toBe(5);
    const result = planCsvImport(table, {
      runId: 'r',
      name: 'big.csv',
      choices: { titleColumn: 0, types: ['text'], dateOrder: 'dmy', decimal: '.' },
    });
    expect(result.report.issues.map((i) => i.message)).toContain(
      'Only the first 100,000 rows were imported.',
    );
  });
});
