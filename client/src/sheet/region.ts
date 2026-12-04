// The regions of filled cells an edit works on: the block around a cell (Excel's current region), and what a sort
// reorders. Apart from edit.ts so that sheet protection can check the same cells a sort will change.

import { Kind, MAX_COLUMNS, MAX_ROWS } from './model/column.ts';
import type { Grid } from './model/column.ts';
import type { CellRange } from './model/worksheet.ts';

/** The block of filled cells around a cell (Excel's current region): grown while any cell next to it holds something. */
export function currentRegion(grid: Grid, row: number, col: number): CellRange {
  const filled = (r: number, c: number) => r >= 0 && c >= 0 && (grid.columns[c]?.kind(r) ?? Kind.Empty) !== Kind.Empty;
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
  const clamped = { ...range, r1: Math.min(range.r1, Math.max(grid.rows - 1, range.r0)) };
  if (range.r0 !== 0 || range.r1 < MAX_ROWS - 1) return clamped;
  // Linear in the cells looked at (currentRegion grows a row at a time, too slow for a column of 100,000 rows).
  const filled = (r: number, c: number) => (grid.columns[c]?.kind(r) ?? Kind.Empty) !== Kind.Empty;
  const extent = (c: number): [number, number] | null => {
    let first = -1;
    let last = -1;
    for (let r = 0; r < grid.rows; r++) {
      if (!filled(r, c)) continue;
      if (first < 0) first = r;
      last = r;
    }
    return first < 0 ? null : [first, last];
  };
  const hasIn = (c: number, r0: number, r1: number) => {
    if (c < 0 || c >= grid.cols) return false;
    for (let r = r0; r <= r1; r++) if (filled(r, c)) return true;
    return false;
  };
  let r0 = Infinity;
  let r1 = -1;
  const take = (c: number) => {
    const e = extent(c);
    if (e) [r0, r1] = [Math.min(r0, e[0]), Math.max(r1, e[1])];
  };
  const c1Max = Math.min(range.c1, Math.max(grid.cols - 1, range.c0));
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
