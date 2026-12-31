// Pasting cells copied in the same workbook (Edit › Paste, Sheet › Paste Special): values, formulas (their relative
// references moved as if copied), and looks, or only some of them, and rows and columns swapped (transpose). Text from
// elsewhere is pasted as typed instead (the `paste` edit).

import { compiled } from './formula/evaluate.ts';
import { Kind, MAX_COLUMNS, MAX_ROWS, errorCode } from './model/column.ts';
import type { FormulaRun } from './model/column.ts';
import type { Workbook } from './model/workbook.ts';
import { isWorksheet } from './model/workbook.ts';
import { cellKey, keyCol, keyRow } from './model/worksheet.ts';
import type { CellRange, Worksheet } from './model/worksheet.ts';
import { shiftFormula } from './formula/shift.ts';
import { followCells } from './formula/move.ts';
import { setLink } from './links.ts';
import { parseRange, rangeName } from './refs.ts';
import { joinRuns } from './fill.ts';

export type PasteWhat = 'all' | 'values' | 'formulas' | 'formats';

interface Copied {
  kind: Kind;
  value: number;
  style: number;
  /** The formula as written in its cell, and whether it is dynamic. */
  formula: { text: string; dynamic: boolean; run: FormulaRun } | null;
}

/** The range a paste fills: the source's size (swapped for transpose) from `at`, clipped to the sheet. */
export function pasteTarget(source: CellRange, at: { row: number; col: number }, transpose: boolean): CellRange {
  const rows = transpose ? source.c1 - source.c0 + 1 : source.r1 - source.r0 + 1;
  const cols = transpose ? source.r1 - source.r0 + 1 : source.c1 - source.c0 + 1;
  return { r0: at.row, c0: at.col, r1: Math.min(MAX_ROWS - 1, at.row + rows - 1), c1: Math.min(MAX_COLUMNS - 1, at.col + cols - 1) };
}

/** `cut`: the cells are moved, not copied (`moveCells`), so their formulas are pasted as they read. */
export function pasteCells(book: Workbook, fromSheet: number, source: CellRange, target: Worksheet, at: { row: number; col: number }, what: PasteWhat, transpose: boolean, cut = false): CellRange | null {
  const from = book.sheets[fromSheet];
  if (!from || !isWorksheet(from)) return null;
  // Read every source cell first: the source and the target may overlap.
  const cells: Copied[][] = [];
  const spills = cut ? spillsIn(from, source) : [];
  for (let r = source.r0; r <= source.r1; r++) {
    const row: Copied[] = [];
    for (let c = source.c0; c <= source.c1; c++) {
      const column = from.grid.columns[c];
      const run = column?.formulaAt(r);
      // What a formula spilled is not moved: the formula fills the cells again where it goes.
      const spilled = spills.some((s) => within({ r0: r, c0: c, r1: r, c1: c }, s) && (r !== s.r0 || c !== s.c0));
      row.push({
        kind: spilled ? Kind.Empty : (column?.kind(r) ?? Kind.Empty),
        value: column?.value(r) ?? 0,
        style: from.styleAt(r, c),
        formula: run ? { text: r === run.originRow && c === run.originCol ? run.text : shiftFormula(run.text, r - run.originRow, c - run.originCol), dynamic: !!run.dynamic, run } : null,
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
        const text = cut ? formula.text : shiftFormula(formula.text, r - (source.r0 + i), c - (source.c0 + j));
        const runs = placed.get(c) ?? [];
        const run: FormulaRun = { text, first: r, last: r, originRow: r, originCol: c, kind: 'normal', shared: -1, ...(formula.dynamic && { dynamic: true }) };
        const kept = cut ? movedRun(formula.run, run, source, from === target) : run;
        if (kept) runs.push(kept);
        placed.set(c, runs);
      }
      // A copy that reads other cells than the original, by a function not known here, has no result of its own.
      const without = formula && !cut && compiled(formula.text).unknown && placed.get(c)!.at(-1)!.text !== formula.text;
      if (without) grid.set(r, c, Kind.Blank, 0, style);
      else if (cell.kind === Kind.Empty && !formula) target.setEmpty(r, c, style);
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

// --- Cut and pasted ---

const within = (r: CellRange, box: CellRange): boolean => r.r0 >= box.r0 && r.r1 <= box.r1 && r.c0 >= box.c0 && r.c1 <= box.c1;
const overlaps = (a: CellRange, b: CellRange): boolean => a.r0 <= b.r1 && a.r1 >= b.r0 && a.c0 <= b.c1 && a.c1 >= b.c0;

/** The ranges filled by the dynamic arrays whose formulas are in a range (one that is blocked fills none). */
export function spillsIn(sheet: Worksheet, range: CellRange): CellRange[] {
  const out: CellRange[] = [];
  for (let c = range.c0; c <= range.c1; c++) {
    const column = sheet.grid.columns[c];
    for (const run of column?.formulas ?? []) {
      if (!run.dynamic || !run.ref || run.first < range.r0 || run.first > range.r1) continue;
      if (column!.kind(run.first) === Kind.Error && column!.value(run.first) === errorCode('#SPILL!')) continue;
      const ref = parseRange(run.ref);
      if (ref) out.push(ref);
    }
  }
  return out;
}

/**
 * A cut cell's formula where it goes (`as`: as an ordinary one). An array formula and a data table keep their kind, and the
 * part of their range that was cut with them. A data table cut in part, or away from its input cells' sheet, leaves only its
 * values (null).
 */
function movedRun(run: FormulaRun, as: FormulaRun, source: CellRange, sameSheet: boolean): FormulaRun | null {
  const ref = run.ref ? parseRange(run.ref) : null;
  const kept = { ...as, ...(run.attrs && { attrs: run.attrs }) };
  if (!ref || (run.kind !== 'array' && run.kind !== 'dataTable')) return kept;
  if (run.kind === 'dataTable' && (!sameSheet || !within(ref, source))) return null;
  const [dRow, dCol] = [as.first - run.first, as.originCol - ref.c0];
  return { ...kept, kind: run.kind, ref: rangeName({ r0: ref.r0 + dRow, c0: ref.c0 + dCol, r1: Math.min(ref.r1, source.r1) + dRow, c1: Math.min(ref.c1, source.c1) + dCol }) };
}

/** What of a range is outside another: up to four ranges. */
function outside(r: CellRange, other: CellRange): CellRange[] {
  if (!overlaps(r, other)) return [r];
  const [r0, r1] = [Math.max(r.r0, other.r0), Math.min(r.r1, other.r1)];
  return [
    { ...r, r1: r0 - 1 },
    { ...r, r0: r1 + 1 },
    { r0, r1, c0: r.c0, c1: other.c0 - 1 },
    { r0, r1, c0: other.c1 + 1, c1: r.c1 },
  ].filter((x) => x.r0 <= x.r1 && x.c0 <= x.c1);
}

/** Leaves a range's cells with nothing in them and no look of their own. Only cells in its columns change. */
function emptyRange(sheet: Worksheet, r: CellRange): void {
  const wholeRows = r.c0 === 0 && r.c1 >= MAX_COLUMNS - 1;
  const wholeColumns = r.r0 === 0 && r.r1 >= MAX_ROWS - 1;
  if (wholeColumns) for (let c = r.c0; c <= r.c1; c++) sheet.colStyles.delete(c);
  // A row's default style hides its columns'.
  if (wholeRows) for (let row = r.r0; row <= Math.min(r.r1, MAX_ROWS - 1); row++) if (sheet.colStyles.size) sheet.rowStyles.set(row, 0); else sheet.rowStyles.delete(row);
  for (let c = r.c0; c <= r.c1; c++) {
    const column = sheet.grid.columns[c];
    if (column) {
      const rows: number[] = [];
      column.forEach(r.r0, r.r1 + 1, (row) => rows.push(row));
      for (const row of rows) sheet.setEmpty(row, c, 0);
      column.setFormulas(r.r0, r.r1, null);
    }
    if (wholeRows) continue;
    if (wholeColumns || !sheet.colStyles.get(c)) {
      for (const [row, style] of sheet.rowStyles) if (style && row >= r.r0 && row <= r.r1) sheet.setEmpty(row, c, 0);
    } else for (let row = r.r0; row <= r.r1; row++) sheet.setEmpty(row, c, 0);
  }
}

/**
 * Pastes cut cells: they move, with everything on them (values, formulas, looks, merges, notes, links, sparklines, and the
 * tables wholly among them), and replace what was there. Their formulas go on reading the cells they read, and what read
 * them reads them where they are now. Gives the ranges filled and emptied, or why not (nothing is changed then): they have to
 * fit on the sheet, all of them.
 */
export function moveCells(book: Workbook, fromSheet: number, cut: CellRange, toSheet: number, at: { row: number; col: number }): { filled: CellRange; source: CellRange } | { message: string } | null {
  const [from, to] = [book.sheets[fromSheet], book.sheets[toSheet]];
  if (!from || !to || !isWorksheet(from) || !isWorksheet(to)) return null;
  const source = cut;
  const filled = pasteTarget(cut, at, false);
  if (filled.r1 - filled.r0 < cut.r1 - cut.r0 || filled.c1 - filled.c0 < cut.c1 - cut.c0) return { message: 'doesNotFit' };
  const [dRow, dCol] = [filled.r0 - source.r0, filled.c0 - source.c0];
  const moved = (r: CellRange): CellRange => ({ r0: r.r0 + dRow, c0: r.c0 + dCol, r1: r.r1 + dRow, c1: r.c1 + dCol });
  const inCut = (row: number, col: number) => within({ r0: row, c0: col, r1: row, c1: col }, source);
  const inFilled = (row: number, col: number) => within({ r0: row, c0: col, r1: row, c1: col }, filled);

  // Tables may not overlap, nor lie under the sheet's filter.
  const tables = from.tables.filter((t) => within(t.range, source));
  const taken = [...to.tables.filter((t) => !tables.includes(t)).map((t) => t.range), ...(to.autoFilter ? [to.autoFilter.range] : [])];
  if (tables.some((t) => taken.some((r) => overlaps(r, moved(t.range))))) return { message: 'tableOverlap' };

  followCells(book, { from: fromSheet, source, to: toSheet, dRow, dCol });
  pasteCells(book, fromSheet, source, to, at, 'all', false, true);
  for (const r of from === to ? outside(source, filled) : [source]) emptyRange(from, r);

  /** Takes a sheet's things on the cut cells off it, and the ones they replace off the other, then puts them there. */
  const carry = <T>(get: (s: Worksheet) => T[], put: (s: Worksheet, list: T[]) => void, cutOnes: (x: T) => boolean, replaced: (x: T) => boolean, place: (x: T) => T): void => {
    const carried = get(from).filter(cutOnes);
    if (carried.length) put(from, get(from).filter((x) => !carried.includes(x)));
    if (carried.length || get(to).some(replaced)) put(to, [...get(to).filter((x) => !replaced(x)), ...carried.map(place)]);
  };
  const here = from === to;
  // A merge the pasted cells only partly cover goes too: they would be hidden under it.
  carry((s) => s.merges, (s, list) => (s.merges = list), (m) => within(m, source), (m) => overlaps(m, filled), moved);
  // On another sheet a note gets a new shape in that sheet's drawing, a link a relationship of that sheet, a table a part.
  carry((s) => s.notes, (s, list) => (s.notes = list), (n) => inCut(n.row, n.col), (n) => inFilled(n.row, n.col), (n) => ({ ...n, row: n.row + dRow, col: n.col + dCol, ...(!here && { drawn: null }) }));
  carry((s) => s.links, (s, list) => (s.links = list), (l) => within(l.ref, source), (l) => !setLink([l], filled, null).length, (l) => ({ ...l, ref: moved(l.ref), ...(!here && { rId: undefined }) }));
  carry((s) => s.tables, (s, list) => (s.tables = list), (t) => tables.includes(t), () => false, (t) => ({ ...t, range: moved(t.range), ...(!here && { part: '', rId: undefined }) }));
  const attrs = [...from.cellAttrs].filter(([k]) => inCut(keyRow(k), keyCol(k)));
  for (const [k] of attrs) from.cellAttrs.delete(k);
  for (const k of [...to.cellAttrs.keys()]) if (inFilled(keyRow(k), keyCol(k))) to.cellAttrs.delete(k);
  for (const [k, v] of attrs) to.cellAttrs.set(cellKey(keyRow(k) + dRow, keyCol(k) + dCol), v);
  const groups = from.sparklines.map((g) => g.sparklines.filter((s) => inCut(s.row, s.col)).map((s) => ({ ...s, row: s.row + dRow, col: s.col + dCol })));
  if (groups.some((g) => g.length) || to.sparklines.length) {
    const cutGroups = from.sparklines;
    from.sparklines = cutGroups.map((g) => ({ ...g, sparklines: g.sparklines.filter((s) => !inCut(s.row, s.col)) }));
    to.sparklines = to.sparklines.map((g) => ({ ...g, sparklines: g.sparklines.filter((s) => !inFilled(s.row, s.col)) }));
    // On the same sheet they stay in their group.
    if (here) to.sparklines = to.sparklines.map((g, i) => ({ ...g, sparklines: [...g.sparklines, ...groups[i]] }));
    else to.sparklines = [...to.sparklines, ...cutGroups.map((g, i) => ({ ...g, sparklines: groups[i] }))];
    for (const s of [from, to]) s.sparklines = s.sparklines.filter((g) => g.sparklines.length);
  }
  from.grid.measure();
  to.grid.measure();
  from.dirty.cells = from.dirty.layout = true;
  return { filled, source };
}
