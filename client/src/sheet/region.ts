// The regions of filled cells an edit works on: the block around a cell (Excel's current region), and what a sort
// reorders. Apart from edit.ts so that sheet protection can check the same cells a sort will change.

import { Kind, MAX_COLUMNS, MAX_ROWS } from './model/column.ts';
import type { Column, Grid } from './model/column.ts';
import type { BorderSide } from './model/styles.ts';
import type { Workbook } from './model/workbook.ts';
import type { CellRange, Worksheet } from './model/worksheet.ts';

/** Where each column's cells in use end, while neither they nor the styles around them have changed: asked after every edit. */
const usedRows = new WeakMap<Column, { changes: number; formulas: unknown; rowStyles: unknown; colStyle: number | undefined; col: number; rows: number }>();

/**
 * One past the last row and column in use: with a value, or an empty cell with a fill or a border of its own. One that shows
 * only what its row's or column's format does (held where the two cross) is not in use: it would print pages of nothing.
 */
export function usedExtent(book: Workbook, sheet: Worksheet): { rows: number; cols: number } {
  const { styles } = book;
  const look = (style: number) => {
    const f = styles.format(style);
    return { fill: f?.fill ?? 0, border: styles.borders[f?.border ?? 0] ?? {} };
  };
  const same = (a?: BorderSide, b?: BorderSide) => JSON.stringify(a) === JSON.stringify(b);
  const showing = (row: number, col: number, style: number): boolean => {
    const own = look(style);
    const lines = [sheet.rowStyles.get(row), sheet.colStyles.get(col)].filter((s) => s !== undefined).map(look);
    if (own.fill && !lines.some((l) => l.fill === own.fill)) return true;
    // The first row's top and the first column's left are where a formatted column's or row's outline ends.
    return (['top', 'bottom', 'left', 'right'] as const).some((side) => own.border[side] && !lines.some((l) => same(l.border[side], own.border[side])) && !(lines.length && ((side === 'top' && row === 0) || (side === 'left' && col === 0))));
  };
  // Millions of cells may be held, with a few combinations of styles.
  const known = new Map<number, boolean>();
  const shows = (row: number, col: number, style: number): boolean => {
    if (row === 0 || col === 0) return showing(row, col, style);
    const key = (style * 0x20000 + (sheet.rowStyles.get(row) ?? -1) + 1) * 0x20000 + (sheet.colStyles.get(col) ?? -1) + 1;
    let out = known.get(key);
    if (out === undefined) known.set(key, (out = showing(row, col, style)));
    return out;
  };
  let rows = 0;
  let cols = 0;
  sheet.grid.columns.forEach((column, col) => {
    if (!column) return;
    const now = { changes: column.changes, formulas: column.formulas, rowStyles: sheet.rowStyles, colStyle: sheet.colStyles.get(col), col };
    let used = usedRows.get(column);
    if (!used || used.changes !== now.changes || used.formulas !== now.formulas || used.rowStyles !== now.rowStyles || used.colStyle !== now.colStyle || used.col !== col) {
      used = { ...now, rows: column.extent((row, kind, style) => kind > Kind.Blank || !!column.formulaAt(row) || (style !== 0 && shows(row, col, style))) };
      usedRows.set(column, used);
    }
    if (used.rows) cols = col + 1;
    rows = Math.max(rows, used.rows);
  });
  return { rows, cols };
}

/** The block of filled cells around a cell (Excel's current region): grown while any cell next to it holds something. */
export function currentRegion(grid: Grid, row: number, col: number): CellRange {
  const filled = (r: number, c: number) => r >= 0 && c >= 0 && grid.filled(r, c);
  let r0 = row;
  let r1 = row;
  let c0 = col;
  let c1 = col;
  for (let grew = true; grew; ) {
    grew = false;
    const rowHas = (r: number) => r >= 0 && r < MAX_ROWS && Array.from({ length: c1 - c0 + 3 }, (_, i) => c0 - 1 + i).some((c) => filled(r, c));
    const colHas = (c: number) => c >= 0 && c < MAX_COLUMNS && Array.from({ length: r1 - r0 + 3 }, (_, i) => r0 - 1 + i).some((r) => filled(r, c));
    if (rowHas(r0 - 1)) (r0--, (grew = true));
    if (r1 < grid.rows && rowHas(r1 + 1)) (r1++, (grew = true));
    if (colHas(c0 - 1)) (c0--, (grew = true));
    if (c1 < grid.cols && colHas(c1 + 1)) (c1++, (grew = true));
  }
  return { r0, c0, r1, c1 };
}

/**
 * The cells a sort reorders. One cell: the block around it. Whole columns: the block of data they are part of, every
 * column of it, so a row's cells stay together (Excel's "expand the selection"). Any other range: just it.
 */
export function sortRegion(grid: Grid, range: CellRange): CellRange {
  if (range.r0 === range.r1 && range.c0 === range.c1) return currentRegion(grid, range.r0, range.c0);
  // A look below the data (a formatted row crossing a formatted column) is not something to sort.
  const { rows, cols } = grid.filledExtent();
  const clamped = { ...range, r1: Math.min(range.r1, Math.max(rows - 1, range.r0)) };
  if (range.r0 !== 0 || range.r1 < MAX_ROWS - 1) return clamped;
  // Linear in the cells looked at (currentRegion grows a row at a time, too slow for a column of 100,000 rows).
  const filled = (r: number, c: number) => grid.filled(r, c);
  const extent = (c: number): [number, number] | null => {
    let first = -1;
    let last = -1;
    for (let r = 0; r < rows; r++) {
      if (!filled(r, c)) continue;
      if (first < 0) first = r;
      last = r;
    }
    return first < 0 ? null : [first, last];
  };
  const hasIn = (c: number, r0: number, r1: number) => {
    if (c < 0 || c >= cols) return false;
    for (let r = r0; r <= r1; r++) if (filled(r, c)) return true;
    return false;
  };
  let r0 = Infinity;
  let r1 = -1;
  const take = (c: number) => {
    const e = extent(c);
    if (e) [r0, r1] = [Math.min(r0, e[0]), Math.max(r1, e[1])];
  };
  const c1Max = Math.min(range.c1, Math.max(cols - 1, range.c0));
  for (let c = range.c0; c <= c1Max; c++) take(c);
  if (r1 < 0) return clamped;
  let c0 = range.c0;
  let c1 = c1Max;
  // Grow sideways while the column next to the block holds data in its rows.
  for (let grew = true; grew; ) {
    grew = false;
    if (hasIn(c0 - 1, r0, r1)) (take(--c0), (grew = true));
    if (hasIn(c1 + 1, r0, r1)) (take(++c1), (grew = true));
  }
  return { r0, c0, r1, c1 };
}
