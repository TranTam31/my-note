// Rectangular paste into a simple table (ARCHITECTURE.md §2.1, PLAN.md P4.5): cells from a
// spreadsheet (tab-separated text) or a web table fill the table from the caret's cell, growing it
// as needed, within size limits. Pure, except `parseHtmlTable`, which needs the DOM.

/** Limits for one paste; the stored grid allows up to 1,000 × 1,000. */
export const TABLE_PASTE_LIMITS = { maxRows: 1_000, maxColumns: 100, maxCells: 20_000 } as const;

/**
 * Tab-separated text as Excel and Google Sheets write it: rows end with a line break, cells are
 * separated by tabs, and a cell in double quotes may hold tabs, line breaks and `""` for a quote.
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  const source = text.replace(/\r\n?/g, '\n');
  let atCellStart = true;
  while (i < source.length) {
    const c = source[i]!;
    if (atCellStart && c === '"') {
      // Quoted cell.
      i += 1;
      while (i < source.length) {
        if (source[i] === '"') {
          if (source[i + 1] === '"') {
            cell += '"';
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        cell += source[i];
        i += 1;
      }
      atCellStart = false;
      continue;
    }
    atCellStart = false;
    if (c === '\t') {
      row.push(cell);
      cell = '';
      atCellStart = true;
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      atCellStart = true;
    } else {
      cell += c;
    }
    i += 1;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Whether tab-separated text is a grid rather than ordinary text: some line has a tab. (Lines
 * without tabs paste as text in one cell; a one-column range from a spreadsheet also comes as an
 * HTML table, which is read instead.)
 */
export function isGrid(rows: readonly (readonly string[])[]): boolean {
  return rows.some((r) => r.length > 1);
}

/** The cells of the first `<table>` in some HTML, as text (line breaks kept); null without one. */
export function parseHtmlTable(html: string): string[][] | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return null;
  const rows: string[][] = [];
  for (const tr of table.querySelectorAll('tr')) {
    if (tr.closest('table') !== table) continue;
    const cells: string[] = [];
    for (const cell of tr.children) {
      if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
      for (const br of cell.querySelectorAll('br')) br.replaceWith('\n');
      for (const block of cell.querySelectorAll('p, div, li')) block.append('\n');
      cells.push((cell.textContent ?? '').replace(/\n+$/, ''));
    }
    rows.push(cells);
  }
  return rows.length > 0 ? rows : null;
}

interface CellLike {
  type: 'tableCell';
  props: Record<string, unknown>;
  content: unknown;
}

/** BlockNote's table content, reduced to what the paste reads and writes. */
export interface TableContentLike {
  type: 'tableContent';
  columnWidths: (number | undefined | null)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: (CellLike | unknown[])[] }[];
}

export interface GridPasteResult {
  content: TableContentLike;
  /** Rows and columns left out because of the limits, if any. */
  clipped: { rows: number; columns: number } | null;
}

const emptyCell = (): CellLike => ({
  type: 'tableCell',
  props: { backgroundColor: 'default', textColor: 'default', textAlignment: 'left' },
  content: [],
});

/**
 * Writes `grid` into a table from cell (`row`, `column`), adding rows and columns where it runs
 * past the edge. Pasted cells replace the text of the cells they land on and keep their colors.
 */
export function pasteIntoTable(
  table: TableContentLike,
  at: { row: number; column: number },
  grid: readonly (readonly string[])[],
  limits: { maxRows: number; maxColumns: number; maxCells: number } = TABLE_PASTE_LIMITS,
): GridPasteResult {
  const width = Math.max(0, ...grid.map((r) => r.length));
  let rowsTaken = Math.min(grid.length, Math.max(0, limits.maxRows - at.row));
  let columnsTaken = Math.min(width, Math.max(0, limits.maxColumns - at.column));
  while (rowsTaken * columnsTaken > limits.maxCells && rowsTaken > 1) rowsTaken -= 1;
  if (rowsTaken * columnsTaken > limits.maxCells) columnsTaken = limits.maxCells;
  const clipped =
    rowsTaken < grid.length || columnsTaken < width
      ? { rows: grid.length - rowsTaken, columns: width - columnsTaken }
      : null;

  const currentWidth = Math.max(
    table.columnWidths.length,
    ...table.rows.map((r) => r.cells.length),
    0,
  );
  const newWidth = Math.max(currentWidth, at.column + columnsTaken);
  const newHeight = Math.max(table.rows.length, at.row + rowsTaken);
  const rows = Array.from({ length: newHeight }, (_, r) => {
    const cells = (table.rows[r]?.cells ?? []).map((cell) =>
      Array.isArray(cell) ? { ...emptyCell(), content: cell } : { ...cell },
    );
    while (cells.length < newWidth) cells.push(emptyCell());
    return { cells };
  });
  for (let r = 0; r < rowsTaken; r += 1) {
    for (let c = 0; c < columnsTaken; c += 1) {
      const text = grid[r]?.[c] ?? '';
      const target = rows[at.row + r]!.cells[at.column + c]!;
      target.content = text === '' ? [] : [{ type: 'text', text, styles: {} }];
    }
  }
  const columnWidths = Array.from(
    { length: newWidth },
    (_, c) => table.columnWidths[c] ?? undefined,
  );
  return { content: { ...table, columnWidths, rows }, clipped };
}
