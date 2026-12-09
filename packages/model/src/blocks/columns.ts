// Column layouts (PLAN.md P11.6, ARCHITECTURE.md §7.4): a column list holds two or more columns
// side by side; each column holds ordinary blocks, as in Notion. Neither has text of its own.
// A column's `width` is its share of the row relative to the others (1 when left out), so
// widths survive adding or removing a column.
import { z } from 'zod';
import type { BlockTypeDefinition } from '../registry';

export type ColumnListProps = Record<string, never>;

export interface ColumnProps {
  width?: number;
}

/** Widths outside this range are clamped when read from a source (a column 50× another). */
export const COLUMN_WIDTH_RANGE = { min: 0.05, max: 20 } as const;

/** A width as stored: rounded to four decimals, clamped, and left out when it is 1. */
export function columnWidth(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return undefined;
  const clamped = Math.min(COLUMN_WIDTH_RANGE.max, Math.max(COLUMN_WIDTH_RANGE.min, raw));
  const rounded = Math.round(clamped * 10_000) / 10_000;
  return rounded === 1 ? undefined : rounded;
}

/**
 * Widths for columns given as shares of the row (Notion's ratios, which add up to about 1, or
 * percentages): scaled so they average 1, so equal shares store nothing.
 */
export function columnWidthsFromShares(
  shares: readonly (number | undefined)[],
): (number | undefined)[] {
  const valid = shares.map((s) =>
    typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : undefined,
  );
  const known = valid.filter((s): s is number => s !== undefined);
  if (known.length === 0) return shares.map(() => undefined);
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  return valid.map((s) => (s === undefined ? undefined : columnWidth(s / mean)));
}

export const columnList: BlockTypeDefinition<ColumnListProps, null> = {
  type: 'columnList',
  version: 1,
  props: z.object({}).strict() as unknown as z.ZodType<ColumnListProps>,
  content: null,
  contentProps: [],
  text: () => '',
  links: () => [],
  // Markdown has no columns: their blocks follow one column after another.
  markdown: (_block, children) => children,
  canContain: 'columns',
  loadChildrenWithParent: true,
  editor: {
    editorType: 'columnList',
    encode: () => ({ props: {}, content: null }),
    decode: () => ({ props: {}, content: undefined }),
  },
};

export const column: BlockTypeDefinition<ColumnProps, null> = {
  type: 'column',
  version: 1,
  props: z
    .object({
      width: z
        .number()
        .min(COLUMN_WIDTH_RANGE.min)
        .max(COLUMN_WIDTH_RANGE.max)
        .refine((w) => w !== 1)
        .optional(),
    })
    .strict() as z.ZodType<ColumnProps>,
  content: null,
  // The width is layout, like a table column's: changing it does not edit the page's content.
  contentProps: [],
  text: () => '',
  links: () => [],
  markdown: (_block, children) => children,
  // Pages may sit in a column, as in Notion; a column list inside a column may not.
  canContain: 'pages-and-blocks',
  refusesChildren: ['columnList'],
  onlyIn: ['columnList'],
  loadChildrenWithParent: true,
  editor: {
    editorType: 'column',
    encode: (block) => {
      const width = columnWidth(block.props.width);
      return { props: width === undefined ? {} : { width }, content: null };
    },
    decode: ({ props }) => ({ props: { width: props.width ?? 1 }, content: undefined }),
  },
};
