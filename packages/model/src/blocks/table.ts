// Simple table: the whole grid lives in `content` with IDs for columns, rows and cells (§6.3).
import { z } from 'zod';
import {
  colorSchema,
  idSchema,
  richTextLinks,
  richTextSchema,
  richTextToMarkdown,
  richTextToPlain,
  type Color,
  type Inline,
} from '../inline';
import type { BlockTypeDefinition } from '../registry';
import { newId } from '../uuid';
import { decodeInline, encodeInline } from './inline-codec';

type NonDefaultColor = Exclude<Color, 'default'>;

export interface TableCellProps {
  backgroundColor?: NonDefaultColor;
  textColor?: NonDefaultColor;
  textAlignment?: 'center' | 'right' | 'justify';
  colspan?: number;
  rowspan?: number;
}

export interface TableGrid {
  columns: { id: string; width?: number }[];
  rows: { id: string; cells: { id: string; content: Inline[]; props?: TableCellProps }[] }[];
  headerRows?: number;
  headerCols?: number;
}

export interface TableProps {
  textColor?: NonDefaultColor;
}

const MAX_SIDE = 1_000;
const nonDefault = colorSchema.exclude(['default']);

const cellPropsSchema = z
  .object({
    backgroundColor: nonDefault.optional(),
    textColor: nonDefault.optional(),
    textAlignment: z.enum(['center', 'right', 'justify']).optional(),
    colspan: z.number().int().min(2).max(MAX_SIDE).optional(),
    rowspan: z.number().int().min(2).max(MAX_SIDE).optional(),
  })
  .strict();

export const tableGridSchema = z
  .object({
    columns: z
      .array(
        z.object({ id: idSchema, width: z.number().positive().max(100_000).optional() }).strict(),
      )
      .max(MAX_SIDE),
    rows: z
      .array(
        z
          .object({
            id: idSchema,
            cells: z
              .array(
                z
                  .object({
                    id: idSchema,
                    content: richTextSchema,
                    props: cellPropsSchema.optional(),
                  })
                  .strict(),
              )
              .max(MAX_SIDE),
          })
          .strict(),
      )
      .max(MAX_SIDE),
    headerRows: z.number().int().min(1).max(MAX_SIDE).optional(),
    headerCols: z.number().int().min(1).max(MAX_SIDE).optional(),
  })
  .strict()
  .superRefine((grid, ctx) => {
    const seen = new Set<string>();
    const check = (id: string) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', message: `Duplicate table ID ${id}.` });
      seen.add(id);
    };
    for (const column of grid.columns) check(column.id);
    for (const row of grid.rows) {
      check(row.id);
      for (const cell of row.cells) check(cell.id);
    }
  }) as unknown as z.ZodType<TableGrid>;

function cellsOf(grid: TableGrid): Inline[][] {
  return grid.rows.flatMap((row) => row.cells.map((cell) => cell.content));
}

interface EditorTableCell {
  type: 'tableCell';
  props: Record<string, unknown>;
  content: unknown;
}

interface EditorTableContent {
  type: 'tableContent';
  columnWidths: (number | undefined | null)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: (EditorTableCell | unknown[])[] }[];
}

function encodeCellProps(props: Record<string, unknown> | undefined): TableCellProps | undefined {
  if (!props) return undefined;
  const out: Record<string, unknown> = {};
  for (const key of ['backgroundColor', 'textColor'] as const) {
    const value = props[key];
    if (typeof value === 'string' && value !== 'default') out[key] = value;
  }
  if (typeof props.textAlignment === 'string' && props.textAlignment !== 'left') {
    out.textAlignment = props.textAlignment;
  }
  for (const key of ['colspan', 'rowspan'] as const) {
    const value = props[key];
    if (typeof value === 'number' && value > 1) out[key] = value;
  }
  return Object.keys(out).length > 0 ? (out as TableCellProps) : undefined;
}

/** Share of cells two rows (or columns) have in common, as multisets of cell contents: 0 to 1. */
function overlap(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const counts = new Map<string, number>();
  for (const cell of a) counts.set(cell, (counts.get(cell) ?? 0) + 1);
  let common = 0;
  for (const cell of b) {
    const left = counts.get(cell) ?? 0;
    if (left > 0) {
      common += 1;
      counts.set(cell, left - 1);
    }
  }
  return common / Math.max(a.length, b.length);
}

/** Rows or columns sharing at least half their cells are the same row or column. */
const SAME = 0.5;
/** Beyond this many cell comparisons, rows and columns are matched by position. */
const MAX_COMPARISONS = 4_000_000;

/**
 * Pairs the rows (or columns) of a new grid with the previous ones, each given as its cells'
 * contents. First the best order-preserving pairing of similar items (at least half their cells
 * in common, so an inserted column does not hide the rows), then, between two such pairs, the
 * remaining items in order (an edited row stays the same row), then whatever is left on both
 * sides, in order. Returns, for each new item, the index of its previous item or null (new).
 */
export function matchSequence(
  previous: readonly (readonly string[])[],
  next: readonly (readonly string[])[],
): (number | null)[] {
  const n = previous.length;
  const m = next.length;
  const width = Math.max(1, ...previous.map((p) => p.length), ...next.map((p) => p.length));
  if (n * m * width > MAX_COMPARISONS) return next.map((_, i) => (i < n ? i : null));
  const similarity = previous.map((p) => next.map((q) => overlap(p, q)));
  // score[i][j]: the best total similarity pairing previous[i..] with next[j..].
  const score: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const s = similarity[i]![j]!;
      score[i]![j] = Math.max(
        score[i + 1]![j]!,
        score[i]![j + 1]!,
        s >= SAME ? s + score[i + 1]![j + 1]! : 0,
      );
    }
  }
  const anchors: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    const s = similarity[i]![j]!;
    if (s >= SAME && score[i]![j] === s + score[i + 1]![j + 1]!) {
      anchors.push([i, j]);
      i += 1;
      j += 1;
    } else if (score[i + 1]![j]! >= score[i]![j + 1]!) i += 1;
    else j += 1;
  }
  const out: (number | null)[] = Array.from({ length: m }, () => null);
  let lastI = -1;
  let lastJ = -1;
  for (const [ai, aj] of [...anchors, [n, m] as [number, number]]) {
    // Pair what is left between the previous anchor and this one, in order.
    for (let i = lastI + 1, j = lastJ + 1; i < ai && j < aj; i += 1, j += 1) out[j] = i;
    if (ai < n) out[aj] = ai;
    lastI = ai;
    lastJ = aj;
  }
  // An item edited and moved in the same save: pair what is still left, in order.
  const used = new Set(out.filter((i): i is number => i !== null));
  const free = previous.map((_, i) => i).filter((i) => !used.has(i));
  for (let j = 0; j < m && free.length > 0; j += 1) if (out[j] === null) out[j] = free.shift()!;
  return out;
}

/**
 * BlockNote keeps no IDs inside a table, so rows and columns are matched with the previous stored
 * grid by their content (`matchSequence`): inserting, deleting or moving a row or column keeps the
 * other IDs, and an edited row or column keeps its own. New ones get new IDs.
 */
export function encodeTable(content: unknown, previous: TableGrid | null): TableGrid {
  const table = content as EditorTableContent;
  const columnCount = Math.max(
    table.columnWidths.length,
    ...table.rows.map((row) => row.cells.length),
    0,
  );
  const rows = table.rows.map((row) =>
    row.cells.map((cell) => {
      const full = Array.isArray(cell) ? { props: undefined, content: cell } : cell;
      return { content: encodeInline(full.content), props: encodeCellProps(full.props) };
    }),
  );
  const prev = previous ?? { columns: [], rows: [] };
  const keys = (cellsByRow: readonly (readonly { content: Inline[] }[])[]) =>
    cellsByRow.map((cells) => cells.map((cell) => JSON.stringify(cell.content)));
  const prevKeys = keys(prev.rows.map((row) => row.cells));
  const nextKeys = keys(rows);
  const column = (grid: string[][], c: number) => grid.map((cells) => cells[c] ?? '');
  const rowMatch = matchSequence(prevKeys, nextKeys);
  const columnMatch = matchSequence(
    prev.columns.map((_, c) => column(prevKeys, c)),
    Array.from({ length: columnCount }, (_, c) => column(nextKeys, c)),
  );
  const grid: TableGrid = {
    columns: Array.from({ length: columnCount }, (_, i) => {
      const width = table.columnWidths[i];
      const from = columnMatch[i];
      return {
        id: (from !== null && from !== undefined ? prev.columns[from]?.id : undefined) ?? newId(),
        ...(typeof width === 'number' ? { width } : {}),
      };
    }),
    rows: rows.map((cells, r) => {
      const fromRow = rowMatch[r];
      const previousRow =
        fromRow !== null && fromRow !== undefined ? prev.rows[fromRow] : undefined;
      return {
        id: previousRow?.id ?? newId(),
        cells: cells.map((cell, c) => {
          const fromColumn = columnMatch[c];
          const previousCell =
            fromColumn !== null && fromColumn !== undefined
              ? previousRow?.cells[fromColumn]
              : undefined;
          return {
            id: previousCell?.id ?? newId(),
            content: cell.content,
            ...(cell.props ? { props: cell.props } : {}),
          };
        }),
      };
    }),
  };
  if (table.headerRows && table.headerRows > 0) grid.headerRows = table.headerRows;
  if (table.headerCols && table.headerCols > 0) grid.headerCols = table.headerCols;
  return grid;
}

export function decodeTable(grid: TableGrid): EditorTableContent {
  return {
    type: 'tableContent',
    columnWidths: grid.columns.map((column) => column.width),
    ...(grid.headerRows ? { headerRows: grid.headerRows } : {}),
    ...(grid.headerCols ? { headerCols: grid.headerCols } : {}),
    rows: grid.rows.map((row) => ({
      cells: row.cells.map((cell) => ({
        type: 'tableCell',
        props: {
          backgroundColor: cell.props?.backgroundColor ?? 'default',
          textColor: cell.props?.textColor ?? 'default',
          textAlignment: cell.props?.textAlignment ?? 'left',
          ...(cell.props?.colspan ? { colspan: cell.props.colspan } : {}),
          ...(cell.props?.rowspan ? { rowspan: cell.props.rowspan } : {}),
        },
        content: decodeInline(cell.content),
      })),
    })),
  };
}

function markdownCell(content: Inline[]): string {
  return richTextToMarkdown(content).replace(/\|/g, '\\|').replace(/\n/g, '<br>');
}

export const table: BlockTypeDefinition<TableProps, TableGrid> = {
  type: 'table',
  version: 1,
  props: z.object({ textColor: nonDefault.optional() }).strict() as z.ZodType<TableProps>,
  content: tableGridSchema,
  contentProps: ['textColor'],
  text: ({ content }) =>
    (content?.rows ?? [])
      .map((row) => row.cells.map((cell) => richTextToPlain(cell.content)).join('\t'))
      .join('\n'),
  links: ({ content }) => [
    ...new Set(cellsOf(content ?? { columns: [], rows: [] }).flatMap(richTextLinks)),
  ],
  markdown: ({ content }) => {
    const rows = content?.rows ?? [];
    if (rows.length === 0) return '';
    const width = Math.max(...rows.map((row) => row.cells.length), 1);
    const line = (cells: string[]) =>
      `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
    const [first, ...rest] = rows.map((row) => row.cells.map((cell) => markdownCell(cell.content)));
    return [line(first!), line(Array(width).fill('---')), ...rest.map(line)].join('\n');
  },
  canContain: 'none',
  loadChildrenWithParent: true,
  editor: {
    editorType: 'table',
    encode: (block, previous) => {
      const props: TableProps = {};
      const color = block.props.textColor;
      if (typeof color === 'string' && color !== 'default')
        props.textColor = color as NonDefaultColor;
      return { props, content: encodeTable(block.content, previous) };
    },
    decode: ({ props, content }) => ({
      props: { textColor: props.textColor ?? 'default' },
      content: decodeTable(content ?? { columns: [], rows: [] }),
    }),
  },
};
