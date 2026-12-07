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

/**
 * BlockNote keeps no IDs inside a table, so IDs are carried over from the previous stored grid
 * by position; new positions get new IDs. Inserting a column in the middle therefore shifts the
 * IDs after it, which P4 (table editing) refines.
 */
export function encodeTable(content: unknown, previous: TableGrid | null): TableGrid {
  const table = content as EditorTableContent;
  const columnCount = Math.max(
    table.columnWidths.length,
    ...table.rows.map((row) => row.cells.length),
    0,
  );
  const grid: TableGrid = {
    columns: Array.from({ length: columnCount }, (_, i) => {
      const width = table.columnWidths[i];
      return {
        id: previous?.columns[i]?.id ?? newId(),
        ...(typeof width === 'number' ? { width } : {}),
      };
    }),
    rows: table.rows.map((row, r) => ({
      id: previous?.rows[r]?.id ?? newId(),
      cells: row.cells.map((cell, c) => {
        const full = Array.isArray(cell) ? { props: undefined, content: cell } : cell;
        const props = encodeCellProps(full.props);
        return {
          id: previous?.rows[r]?.cells[c]?.id ?? newId(),
          content: encodeInline(full.content),
          ...(props ? { props } : {}),
        };
      }),
    })),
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
