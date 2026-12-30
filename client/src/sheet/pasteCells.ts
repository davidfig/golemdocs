// Pasting cells copied in the same workbook (Edit › Paste, Sheet › Paste Special): values, formulas (their relative
// references moved as if copied), and looks, or only some of them, and rows and columns swapped (transpose). Text from
// elsewhere is pasted as typed instead (the `paste` edit).

import { Kind, MAX_COLUMNS, MAX_ROWS } from './model/column.ts';
import type { FormulaRun } from './model/column.ts';
import type { Workbook } from './model/workbook.ts';
import { isWorksheet } from './model/workbook.ts';
import type { CellRange, Worksheet } from './model/worksheet.ts';
import { shiftFormula } from './formula/shift.ts';
import { joinRuns } from './fill.ts';

export type PasteWhat = 'all' | 'values' | 'formulas' | 'formats';

interface Copied {
  kind: Kind;
  value: number;
  style: number;
  /** The formula as written in its cell, and whether it is dynamic. */
  formula: { text: string; dynamic: boolean } | null;
}

/** The range a paste fills: the source's size (swapped for transpose) from `at`, clipped to the sheet. */
export function pasteTarget(source: CellRange, at: { row: number; col: number }, transpose: boolean): CellRange {
  const rows = transpose ? source.c1 - source.c0 + 1 : source.r1 - source.r0 + 1;
  const cols = transpose ? source.r1 - source.r0 + 1 : source.c1 - source.c0 + 1;
  return { r0: at.row, c0: at.col, r1: Math.min(MAX_ROWS - 1, at.row + rows - 1), c1: Math.min(MAX_COLUMNS - 1, at.col + cols - 1) };
}

export function pasteCells(book: Workbook, fromSheet: number, source: CellRange, target: Worksheet, at: { row: number; col: number }, what: PasteWhat, transpose: boolean): CellRange | null {
  const from = book.sheets[fromSheet];
  if (!from || !isWorksheet(from)) return null;
  // Read every source cell first: the source and the target may overlap.
  const cells: Copied[][] = [];
  for (let r = source.r0; r <= source.r1; r++) {
    const row: Copied[] = [];
    for (let c = source.c0; c <= source.c1; c++) {
      const column = from.grid.columns[c];
      const run = column?.formulaAt(r);
      row.push({
        kind: column?.kind(r) ?? Kind.Empty,
        value: column?.value(r) ?? 0,
        style: from.styleAt(r, c),
        formula: run ? { text: r === run.originRow && c === run.originCol ? run.text : shiftFormula(run.text, r - run.originRow, c - run.originCol), dynamic: !!run.dynamic } : null,
      });
    }
    cells.push(row);
  }
  const range = pasteTarget(source, at, transpose);
  const grid = target.grid;
  const placed = new Map<number, FormulaRun[]>();
  if (!transpose && (what === 'all' || what === 'formats')) pasteWholeStyles(from, source, target, range);
  for (let r = range.r0; r <= range.r1; r++) {
    for (let c = range.c0; c <= range.c1; c++) {
      const i = transpose ? c - range.c0 : r - range.r0;
      const j = transpose ? r - range.r0 : c - range.c0;
      const cell = cells[i][j];
      const style = what === 'values' || what === 'formulas' ? target.styleAt(r, c) : cell.style;
      if (what === 'formats') {
        const column = grid.columns[c];
        const kind = column?.kind(r) ?? Kind.Empty;
        if (kind === Kind.Empty) target.setEmpty(r, c, style);
        else grid.set(r, c, kind, column!.value(r), style);
        continue;
      }
      const formula = what !== 'values' && cell.formula;
      if (formula) {
        // Moved as copied: by the distance from where it was to where it goes.
        const text = shiftFormula(formula.text, r - (source.r0 + i), c - (source.c0 + j));
        const runs = placed.get(c) ?? [];
        runs.push({ text, first: r, last: r, originRow: r, originCol: c, kind: 'normal', shared: -1, ...(formula.dynamic && { dynamic: true }) });
        placed.set(c, runs);
      }
      if (cell.kind === Kind.Empty && !formula) target.setEmpty(r, c, style);
      else grid.set(r, c, cell.kind === Kind.Empty ? Kind.Blank : cell.kind, cell.value, style);
    }
  }
  if (what !== 'formats') {
    for (let c = range.c0; c <= range.c1; c++) {
      const runs = placed.get(c);
      const column = grid.columns[c];
      if (!column) continue;
      column.setFormulas(range.r0, range.r1, null);
      if (runs) column.formulas = joinRuns([...column.formulas, ...runs].sort((a, b) => a.first - b.first));
    }
  }
  return range;
}

/** Whole columns (or rows) pasted with their looks bring the columns' (rows') own styles, so their empty cells need none. */
function pasteWholeStyles(from: Worksheet, source: CellRange, target: Worksheet, range: CellRange): void {
  const whole = (r: CellRange, rows: boolean) => (rows ? r.c0 === 0 && r.c1 >= MAX_COLUMNS - 1 : r.r0 === 0 && r.r1 >= MAX_ROWS - 1);
  for (const rows of [false, true]) {
    if (!whole(source, rows) || !whole(range, rows)) continue;
    const [read, write] = rows ? [from.rowStyles, target.rowStyles] : [from.colStyles, target.colStyles];
    const [first, to, last] = rows ? [source.r0, range.r0, range.r1] : [source.c0, range.c0, range.c1];
    // Read before writing: the source and the target may overlap.
    const styles = Array.from({ length: last - to + 1 }, (_, i) => read.get(first + i));
    styles.forEach((style, i) => (style === undefined ? write.delete(to + i) : write.set(to + i, style)));
  }
}
