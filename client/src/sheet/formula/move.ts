// Moving references when rows or columns are inserted or deleted, and when sheets are renamed or deleted, as Excel does: a
// reference to a cell that moved follows it ($ or not), a range grows when rows are inserted inside it and shrinks when
// some of its rows are deleted, and a reference whose cells are all deleted becomes #REF!.
//
// A formula run is one text for many cells, and a relative reference reaches a different row from each cell; an insert can
// move the cells some of them read and not others. So a run is cut where that changes, and each piece gets its own text.

import { moveScenarios } from '../scenarios.ts';
import { calculatedFormula, dataRows, withCalculated } from '../tables.ts';
import { rewriteChart } from '../charts/model.ts';
import type { AnchorPoint } from '../charts/model.ts';
import type { CellRange, Worksheet } from '../model/worksheet.ts';
import { MAX_COLUMNS, MAX_ROWS, columnIndex, columnName } from '../model/column.ts';
import type { Column, FormulaRun } from '../model/column.ts';
import { isWorksheet } from '../model/workbook.ts';
import type { Workbook } from '../model/workbook.ts';
import { parseRange, rangeName } from '../refs.ts';
import { REFERENCE, outsideLiterals, shiftFormula } from './shift.ts';

/** Rows or columns inserted (`n` > 0) or deleted (`n` < 0, so -n of them from `at`) on a sheet. */
export interface Move {
  sheet: number;
  axis: 'row' | 'col';
  at: number;
  n: number;
}

const unquote = (name: string): string => (name.startsWith("'") ? name.slice(1, -1).replace(/''/g, "'") : name);

/** A sheet name as references write it: quoted unless it is a plain word that could not be read as something else. */
export const quoteSheet = (name: string): string => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^(TRUE|FALSE)$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`);

/** Where an index goes: moved past an insert, closed up after a delete; null when it was deleted or pushed off the sheet. */
function moveIndex(i: number, at: number, n: number, limit: number): number | null {
  if (i < at) return i;
  if (n > 0) return i + n < limit ? i + n : null;
  return i >= at - n ? i + n : null;
}

/**
 * A span's new ends (a range shrinks when some of it is deleted), or null when all of it was. Ends written the other way
 * round (a filled `$A1:A$5` past its fifth row) stay so: each keeps the `$` it has.
 */
function moveSpan(a: number, b: number, at: number, n: number, limit: number): [number, number] | null {
  if (a > b) {
    const span = moveSpan(b, a, at, n, limit);
    return span && [span[1], span[0]];
  }
  if (n > 0) {
    const x = a >= at ? a + n : a;
    const y = b >= at ? b + n : b;
    if (x >= limit) return null;
    return [x, Math.min(y, limit - 1)];
  }
  const d = -n;
  const x = a < at ? a : a >= at + d ? a - d : at;
  const y = b < at ? b : b >= at + d ? b - d : at - 1;
  return y < x ? null : [x, y];
}

/**
 * Moves the references in a formula, written as it is in its cell (A1 style, as people write it or with the file's
 * prefixes), on `target` (a sheet's name) for an insert or delete along `axis`. `home` is the formula's own sheet's name
 * (its references without a sheet name are on it), or null for a defined name's formula.
 */
export function moveText(text: string, home: string | null, target: string, axis: 'row' | 'col', at: number, n: number): string {
  const lower = target.toLowerCase();
  return outsideLiterals(text, (part) =>
    part.replace(REFERENCE, (whole, sheet: string | undefined, ...g: string[]) => {
      const on = sheet ? unquote(sheet.slice(0, -1)).toLowerCase() : home?.toLowerCase();
      if (on !== lower) return whole;
      const prefix = sheet ?? '';
      const rowAxis = axis === 'row';
      const limit = rowAxis ? MAX_ROWS : MAX_COLUMNS;
      if (g[2] !== undefined) {
        // A1 or A1:B2.
        const c0 = columnIndex(g[1]);
        const r0 = +g[3] - 1;
        const c1 = g[5] !== undefined ? columnIndex(g[5]) : c0;
        const r1 = g[5] !== undefined ? +g[7] - 1 : r0;
        const span = rowAxis ? moveSpan(r0, r1, at, n, limit) : moveSpan(c0, c1, at, n, limit);
        if (g[5] === undefined) {
          const moved = moveIndex(rowAxis ? r0 : c0, at, n, limit);
          if (moved === null) return prefix + '#REF!';
          return rowAxis ? `${prefix}${g[0]}${g[1]}${g[2]}${moved + 1}` : `${prefix}${g[0]}${columnName(moved)}${g[2]}${g[3]}`;
        }
        if (!span) return prefix + '#REF!';
        const [x, y] = span;
        if (rowAxis) return `${prefix}${g[0]}${g[1]}${g[2]}${x + 1}:${g[4]}${g[5]}${g[6]}${y + 1}`;
        return `${prefix}${g[0]}${columnName(x)}${g[2]}${g[3]}:${g[4]}${columnName(y)}${g[6]}${g[7]}`;
      }
      if (g[9] !== undefined) {
        // A:C, moved only by columns.
        if (rowAxis) return whole;
        const span = moveSpan(columnIndex(g[9]), columnIndex(g[11]), at, n, limit);
        return span ? `${prefix}${g[8]}${columnName(span[0])}:${g[10]}${columnName(span[1])}` : prefix + '#REF!';
      }
      if (g[13] !== undefined) {
        // 3:5, moved only by rows.
        if (!rowAxis) return whole;
        const span = moveSpan(+g[13] - 1, +g[15] - 1, at, n, limit);
        return span ? `${prefix}${g[12]}${span[0] + 1}:${g[14]}${span[1] + 1}` : prefix + '#REF!';
      }
      return whole;
    }),
  );
}

/** The rows of a run at which a relative row reference to the target sheet starts or stops reaching moved rows. */
function breakpoints(run: FormulaRun, home: string, target: string, move: Move): number[] {
  const lower = target.toLowerCase();
  const out: number[] = [];
  const edges = move.n > 0 ? [move.at] : [move.at, move.at - move.n];
  outsideLiterals(run.text, (part) => {
    for (const m of part.matchAll(REFERENCE)) {
      const sheet = m[1];
      const on = sheet ? unquote(sheet.slice(0, -1)).toLowerCase() : home.toLowerCase();
      if (on !== lower) continue;
      const rows: [string, string][] = [];
      if (m[4] !== undefined) {
        rows.push([m[4], m[5]]);
        if (m[7] !== undefined) rows.push([m[8], m[9]]);
      } else if (m[15] !== undefined) rows.push([m[14], m[15]], [m[16], m[17]]);
      for (const [abs, digits] of rows) {
        if (abs) continue;
        // The cell at row r reads row i + (r - origin); it reaches an edge e at r = e - i + origin.
        const i = +digits - 1;
        for (const e of edges) out.push(e - i + run.originRow);
      }
    }
    return part;
  });
  return out;
}

/** A sheet's position change for a cell (null when deleted). */
const movedCell = (index: number, move: Move, axis: 'row' | 'col'): number | null =>
  move.axis !== axis ? index : moveIndex(index, move.at, move.n, axis === 'row' ? MAX_ROWS : MAX_COLUMNS);

/**
 * The formula runs of a whole workbook after a move: every reference to the moved sheet follows its cells. Runs on the moved
 * sheet are given in the positions they will have once its cells have moved (the caller moves the cells, then puts these
 * lists in). Returns new lists only for the columns that change.
 */
export function moveFormulas(book: Workbook, move: Move): Map<Column, FormulaRun[]> {
  const target = book.sheets[move.sheet].name;
  const lower = target.toLowerCase();
  const mentions = (text: string, home: string) => (home.toLowerCase() === lower ? true : text.toLowerCase().includes(lower.replace(/'/g, "''")));
  const out = new Map<Column, FormulaRun[]>();
  book.sheets.forEach((sheet, s) => {
    if (!isWorksheet(sheet)) return;
    const onTarget = s === move.sheet;
    sheet.grid.columns.forEach((column, c) => {
      if (!column?.formulas.length) return;
      const newCol = onTarget ? movedCell(c, move, 'col') : c;
      let changed = false;
      const runs: FormulaRun[] = [];
      for (const run of column.formulas) {
        const touchesCells = onTarget && (move.axis === 'col' ? c >= move.at : run.last >= move.at);
        const refs = mentions(run.text, sheet.name);
        if (!touchesCells && !refs) {
          runs.push(run);
          continue;
        }
        changed = true;
        if (newCol === null) continue;
        // Cut the run where the cells it reads (or its own cells) start or stop moving.
        const cuts = new Set<number>();
        if (move.axis === 'row') {
          if (onTarget) {
            cuts.add(move.at);
            if (move.n < 0) cuts.add(move.at - move.n);
          }
          if (refs) for (const b of breakpoints(run, sheet.name, target, move)) cuts.add(b);
        }
        const starts = [run.first, ...[...cuts].filter((b) => b > run.first && b <= run.last).sort((a, b) => a - b)];
        const pieces = starts.map((p0, k): [number, number] => [p0, k + 1 < starts.length ? starts[k + 1] - 1 : run.last]);
        const textAt = (row: number) => {
          const was = shiftFormula(run.text, row - run.originRow, c - run.originCol);
          return refs ? moveText(was, sheet.name, target, move.axis, move.at, move.n) : was;
        };
        for (let piece = pieces.shift(); piece; piece = pieces.shift()) {
          const [p0, p1] = piece;
          // A range with an end in the deleted rows ends at the last row before them (or starts at the first after), the
          // same row for each formula that reads it: such a piece is halved until each part is one text again.
          if (refs && move.axis === 'row' && move.n < -1 && p1 > p0 && shiftFormula(textAt(p0), p1 - p0, 0) !== textAt(p1)) {
            const mid = (p0 + p1) >> 1;
            pieces.unshift([p0, mid], [mid + 1, p1]);
            continue;
          }
          // Rows of the piece that remain once the move is done.
          let first = p0;
          while (first <= p1 && onTarget && movedCell(first, move, 'row') === null) first++;
          if (first > p1) continue;
          let last = p1;
          while (last >= first && onTarget && movedCell(last, move, 'row') === null) last--;
          const text = textAt(first);
          const newFirst = onTarget ? movedCell(first, move, 'row')! : first;
          const newLast = onTarget ? movedCell(last, move, 'row')! : last;
          let ref = run.ref;
          if (ref && onTarget) {
            const r = parseRange(ref);
            if (r) {
              const moved = moveText(rangeName(r), target, target, move.axis, move.at, move.n);
              ref = moved.includes('#REF!') ? rangeName({ r0: newFirst, c0: newCol, r1: newFirst, c1: newCol }) : moved;
            }
          }
          runs.push({ ...run, text, first: newFirst, last: newLast, originRow: newFirst, originCol: newCol, shared: -1, ...(ref !== undefined && { ref }) });
        }
      }
      if (changed) {
        out.set(column, runs);
        sheet.dirty.cells = true;
      }
    });
  });
  return out;
}

/** The moved sheet's conditional formats: their ranges follow the cells (a range all deleted goes), their formulas too. */
export function moveConditional(book: Workbook, move: Move): void {
  const sheet = book.sheets[move.sheet];
  if (!isWorksheet(sheet) || !sheet.conditional.length) return;
  const name = sheet.name;
  sheet.conditional = sheet.conditional.flatMap((format) => {
    const ranges = format.ranges.flatMap((r) => {
      const moved = moveText(rangeName(r), name, name, move.axis, move.at, move.n);
      const range = moved.includes('#REF!') ? null : parseRange(moved);
      return range ? [range] : [];
    });
    if (!ranges.length) return [];
    const rules = format.rules.map((rule) => ({
      ...rule,
      formulas: rule.formulas.map((f) => moveText(f, name, name, move.axis, move.at, move.n)),
    }));
    return [{ ...format, ranges, rules }];
  });
  sheet.dirty.layout = true;
}

/** The moved sheet's AutoFilter range follows its cells (and goes if all of it was deleted). */
export function moveFilter(book: Workbook, move: Move): void {
  const sheet = book.sheets[move.sheet];
  if (!isWorksheet(sheet) || !sheet.autoFilter) return;
  const moved = moveText(rangeName(sheet.autoFilter.range), sheet.name, sheet.name, move.axis, move.at, move.n);
  const range = moved.includes('#REF!') ? null : parseRange(moved);
  sheet.autoFilter = range ? { ...sheet.autoFilter, range } : null;
}

/** The moved sheet's tables follow their cells (a table all deleted keeps its range). */
export function moveTables(book: Workbook, move: Move): void {
  const sheet = book.sheets[move.sheet];
  if (!isWorksheet(sheet) || !sheet.tables.length) return;
  sheet.tables = sheet.tables.map((t) => {
    const moved = moveText(rangeName(t.range), sheet.name, sheet.name, move.axis, move.at, move.n);
    const range = moved.includes('#REF!') ? null : parseRange(moved);
    return range ? { ...t, range } : t;
  });
}

/** The moved sheet's validation rules follow their cells, their formulas too (a rule whose cells are all deleted goes). */
export function moveValidations(book: Workbook, move: Move): void {
  const sheet = book.sheets[move.sheet];
  if (!isWorksheet(sheet) || !sheet.validations.length) return;
  const name = sheet.name;
  const text = (f: string | undefined) => (f === undefined || f.startsWith('"') ? f : moveText(f, name, name, move.axis, move.at, move.n));
  sheet.validations = sheet.validations.flatMap((v) => {
    const ranges = v.ranges.flatMap((r) => {
      const moved = moveText(rangeName(r), name, name, move.axis, move.at, move.n);
      const range = moved.includes('#REF!') ? null : parseRange(moved);
      return range ? [range] : [];
    });
    return ranges.length ? [{ ...v, ranges, formula1: text(v.formula1), formula2: text(v.formula2) }] : [];
  });
}

/** The moved sheet's links follow their cells; a link whose cells were all deleted goes. */
export function moveLinks(book: Workbook, move: Move): void {
  const sheet = book.sheets[move.sheet];
  if (!isWorksheet(sheet) || !sheet.links.length) return;
  const name = sheet.name;
  sheet.links = sheet.links.flatMap((l) => {
    const moved = moveText(rangeName(l.ref), name, name, move.axis, move.at, move.n);
    const ref = moved.includes('#REF!') ? null : parseRange(moved);
    return ref ? [{ ...l, ref }] : [];
  });
}

/** The moved sheet's notes follow their cells (a note whose cell was deleted goes, as in Excel). */
/** A sheet's charts with their references rewritten (the sheet is written again when one changed). */
function rewriteCharts(sheet: Worksheet, fn: (text: string) => string): void {
  if (!sheet.charts.length) return;
  const charts = sheet.charts.map((c) => rewriteChart(c, fn));
  if (charts.every((c, i) => c === sheet.charts[i])) return;
  sheet.charts = charts;
  sheet.dirty.layout = true;
}

/** Sparklines after a move: every one's values reference, and the cells of those on the moved sheet (one in a deleted
 * row or column goes with it). */
export function moveSparklines(book: Workbook, move: Move): void {
  const target = book.sheets[move.sheet].name;
  const limit = move.axis === 'row' ? MAX_ROWS : MAX_COLUMNS;
  for (const [index, sheet] of book.sheets.entries()) {
    if (!isWorksheet(sheet) || !sheet.sparklines.length) continue;
    sheet.sparklines = sheet.sparklines.map((g) => ({
      ...g,
      sparklines: g.sparklines.flatMap((s) => {
        let { row, col } = s;
        if (index === move.sheet) {
          const at = move.axis === 'row' ? row : col;
          const moved = at < move.at ? at : move.n > 0 ? at + move.n : at >= move.at - move.n ? at + move.n : -1;
          if (moved < 0 || moved >= limit) return [];
          if (move.axis === 'row') row = moved;
          else col = moved;
        }
        return [{ row, col, ref: moveText(s.ref, sheet.name, target, move.axis, move.at, move.n) }];
      }),
    }));
    sheet.dirty.layout = true;
  }
}

/** Charts after a move: every chart's references to the moved sheet, and the anchors of the charts on it (a corner past
 * the move moves with it; one in deleted rows or columns goes to where they were). */
export function moveCharts(book: Workbook, move: Move): void {
  const target = book.sheets[move.sheet].name;
  for (const sheet of book.sheets) if (isWorksheet(sheet)) rewriteCharts(sheet, (text) => moveText(text, sheet.name, target, move.axis, move.at, move.n));
  const sheet = book.sheets[move.sheet];
  if (!isWorksheet(sheet) || !sheet.charts.length) return;
  const shift = (p: AnchorPoint): AnchorPoint => {
    const index = move.axis === 'row' ? p.row : p.col;
    let moved = index;
    if (index >= move.at) moved = move.n > 0 ? index + move.n : Math.max(move.at, index + move.n);
    // A corner inside deleted rows or columns lands at their start, at its edge.
    const inside = move.n < 0 && index >= move.at && index < move.at - move.n;
    return move.axis === 'row' ? { ...p, row: moved, dy: inside ? 0 : p.dy } : { ...p, col: moved, dx: inside ? 0 : p.dx };
  };
  sheet.charts = sheet.charts.map((c) => ({ ...c, anchor: { ...c.anchor, from: shift(c.anchor.from), to: c.anchor.to && shift(c.anchor.to) } }));
  sheet.dirty.layout = true;
}

/** A sheet's scenarios' cells after a move. */
export function moveScenarioCells(book: Workbook, move: Move): void {
  const sheet = book.sheets[move.sheet];
  if (isWorksheet(sheet)) sheet.scenarios = moveScenarios(sheet.scenarios, move.axis, move.at, move.n);
}

export function moveNotes(book: Workbook, move: Move): void {
  const sheet = book.sheets[move.sheet];
  if (!isWorksheet(sheet) || !sheet.notes.length) return;
  const limit = move.axis === 'row' ? MAX_ROWS : MAX_COLUMNS;
  sheet.notes = sheet.notes.flatMap((n) => {
    const index = move.axis === 'row' ? n.row : n.col;
    const moved = index < move.at ? index : move.n > 0 ? index + move.n : index >= move.at - move.n ? index + move.n : -1;
    if (moved < 0 || moved >= limit) return [];
    return [{ ...n, ...(move.axis === 'row' ? { row: moved } : { col: moved }) }];
  });
}

/** Defined names after a move. */
export function moveNames(book: Workbook, move: Move): void {
  const target = book.sheets[move.sheet].name;
  book.names = book.names.map((n) => {
    const home = n.sheet === undefined ? null : (book.sheets[n.sheet]?.name ?? null);
    const formula = moveText(n.formula, home, target, move.axis, move.at, move.n);
    if (formula === n.formula) return n;
    // Names are the workbook part's, which is written only when something in it changed.
    book.dirty = true;
    return { ...n, formula };
  });
}

/** References to a renamed sheet, with its new name (quoted as it needs). */
export function renameText(text: string, from: string, to: string): string {
  const lower = from.toLowerCase();
  return outsideLiterals(text, (part) =>
    part.replace(/(?<![\p{L}\p{N}_.$!\]])(?<!\][\p{L}\p{N}_.]*:)('(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)(?::('(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*))?!/gu, (whole, a: string, b: string | undefined) => {
      const first = unquote(a).toLowerCase() === lower ? to : unquote(a);
      const second = b === undefined ? undefined : unquote(b).toLowerCase() === lower ? to : unquote(b);
      if (first === unquote(a) && second === (b === undefined ? undefined : unquote(b))) return whole;
      if (second === undefined) return `${quoteSheet(first)}!`;
      // A 3D reference is quoted as one name when either end needs it.
      const plain = quoteSheet(first) === first && quoteSheet(second) === second;
      return plain ? `${first}:${second}!` : `'${first.replace(/'/g, "''")}:${second.replace(/'/g, "''")}'!`;
    }),
  );
}

/** References to a deleted sheet become #REF!. */
export function deleteSheetText(text: string, name: string): string {
  const lower = name.toLowerCase();
  return outsideLiterals(text, (part) =>
    part.replace(REFERENCE, (whole, sheet: string | undefined) => (sheet && unquote(sheet.slice(0, -1)).toLowerCase() === lower ? '#REF!' : whole)),
  );
}

/** Rewrites every formula and defined name of a workbook with `fn` (for renamed and deleted sheets). */
export function rewriteAll(book: Workbook, fn: (text: string) => string): void {
  for (const sheet of book.sheets) {
    if (!isWorksheet(sheet)) continue;
    rewriteCharts(sheet, fn);
    if (sheet.sparklines.length) {
      sheet.sparklines = sheet.sparklines.map((g) => ({ ...g, sparklines: g.sparklines.map((s) => ({ ...s, ref: fn(s.ref) })) }));
      sheet.dirty.layout = true;
    }
    for (const column of sheet.grid.columns) {
      if (!column?.formulas.length) continue;
      let changed = false;
      const runs = column.formulas.map((run) => {
        const text = fn(run.text);
        if (text === run.text) return run;
        changed = true;
        return { ...run, text, shared: -1 };
      });
      if (changed) {
        column.formulas = runs;
        sheet.dirty.cells = true;
      }
    }
  }
  book.names = book.names.map((n) => {
    const formula = fn(n.formula);
    return formula === n.formula ? n : { ...n, formula };
  });
}

// --- Cells cut and pasted ---

/** Cells cut and pasted elsewhere: `source` on the sheet `from`, now `dRow` rows and `dCol` columns away on the sheet `to`. */
export interface CellMove {
  from: number;
  source: CellRange;
  to: number;
  dRow: number;
  dCol: number;
}

/** A reference's end, as [$ or nothing, column, $ or nothing, row]: a whole column has no row, a whole row no column. */
type Corner = [string, number | null, string, number | null];

/**
 * The ends of a range (low, high) along one axis after some of its rows (or columns), with one end of it, were cut and moved
 * along that axis by `d`: as far as what stayed and what moved now reach, so no value of it is lost. Null: neither end, or
 * the whole of it, was cut.
 */
function stretch(low: number, high: number, cut0: number, cut1: number, d: number): [number, number] | null {
  if (cut0 > low && cut0 <= high && cut1 >= high) return [Math.min(low, cut0 + d), Math.max(cut0 - 1, high + d)];
  if (cut0 <= low && cut1 >= low && cut1 < high) return [Math.min(cut1 + 1, low + d), Math.max(high, cut1 + d)];
  return null;
}

/** A reference's corners after a cut and paste on its sheet (or from it), or null when it stays as it is. */
function followCorners(corners: Corner[], move: CellMove): Corner[] | null {
  const { source: s, dRow, dCol } = move;
  const cols = corners.map((c) => c[1]).filter((c) => c !== null);
  const rows = corners.map((c) => c[3]).filter((r) => r !== null);
  const all = (at: number[], first: number, last: number, limit: number) => (at.length ? at.every((i) => i >= first && i <= last) : first === 0 && last >= limit - 1);
  const allCols = all(cols, s.c0, s.c1, MAX_COLUMNS);
  const allRows = all(rows, s.r0, s.r1, MAX_ROWS);
  if (allCols && allRows) return corners.map(([ca, c, ra, r]) => [ca, c === null ? c : c + dCol, ra, r === null ? r : r + dRow]);
  // A whole edge of it moved along it: that edge goes too, as in Excel.
  if (corners.length < 2 || move.from !== move.to) return null;
  const axis = allCols && !dCol && rows.length ? 3 : allRows && !dRow && cols.length ? 1 : null;
  if (axis === null) return null;
  const [a, b] = axis === 3 ? rows : cols;
  const now = axis === 3 ? stretch(Math.min(a, b), Math.max(a, b), s.r0, s.r1, dRow) : stretch(Math.min(a, b), Math.max(a, b), s.c0, s.c1, dCol);
  if (!now) return null;
  return corners.map((corner, i) => {
    const out: Corner = [...corner];
    out[axis] = now[(i === 0) === a <= b ? 0 : 1];
    return out;
  });
}

/**
 * The references in a formula after a cut and paste, `move`'s sheets by name: one to cells that moved follows them (onto the
 * other sheet too: `followCorners`); any other stays as it is. `home` is the sheet the formula was on (null for a workbook's
 * name) and `newHome` the one it is on now: a reference that named no sheet gets one when that would now be another.
 * `fixed`: only references all of `$` follow.
 */
function followText(text: string, home: string | null, newHome: string | null, book: Workbook, move: CellMove, fixed = false): string {
  const from = book.sheets[move.from].name;
  const to = book.sheets[move.to].name;
  return outsideLiterals(text, (part) =>
    part.replace(REFERENCE, (whole: string, ...args: (string | number | undefined)[]) => {
      const sheet = args[0] as string | undefined;
      const g = args.slice(1, 17) as string[];
      // The end of a 3D reference (Sheet1:Sheet3!A1) is not a sheet of its own.
      if (sheet && part[(args[17] as number) - 1] === ':') return whole;
      const on = sheet ? unquote(sheet.slice(0, -1)) : home;
      if (on === null) return whole;
      const corner = (i: number, j: number): Corner => [g[i] ?? '', i < 0 ? null : columnIndex(g[i + 1]), g[j] ?? '', j < 0 ? null : +g[j + 1] - 1];
      const corners = g[2] !== undefined ? [corner(0, 2), ...(g[5] !== undefined ? [corner(4, 6)] : [])] : g[9] !== undefined ? [corner(8, -1), corner(10, -1)] : [corner(-1, 12), corner(-1, 14)];
      const relative = corners.some(([ca, c, ra, r]) => (c !== null && !ca) || (r !== null && !ra));
      const moved = on.toLowerCase() === from.toLowerCase() && !(fixed && relative) ? followCorners(corners, move) : null;
      const now = moved ? to : on;
      const prefix = sheet && !(moved && move.from !== move.to) ? sheet : !sheet && now.toLowerCase() === newHome?.toLowerCase() ? '' : `${quoteSheet(now)}!`;
      if (!moved) return prefix + whole.slice(sheet?.length ?? 0);
      return prefix + moved.map(([ca, c, ra, r]) => (c === null ? '' : ca + columnName(c)) + (r === null ? '' : ra + (r + 1))).join(':');
    }),
  );
}

/** The rows of a run at which a relative reference of it goes into or out of rows r0..r1 (of any sheet). */
function edgesOf(run: FormulaRun, r0: number, r1: number): number[] {
  const out: number[] = [];
  outsideLiterals(run.text, (part) => {
    for (const m of part.matchAll(REFERENCE)) {
      for (const [abs, digits] of [[m[4], m[5]], [m[8], m[9]], [m[14], m[15]], [m[16], m[17]]]) {
        if (digits === undefined || abs) continue;
        for (const e of [r0, r1 + 1]) out.push(e - (+digits - 1) + run.originRow);
      }
    }
    return part;
  });
  return out;
}

/**
 * One text for the cells of some ranges, written for the first one's first cell (a rule's formula, a table column's), after a
 * cut and paste. The cells stay (or move with it all, `newHome`), so a relative reference follows only when it does so for
 * every one of them; and not when some of them are among those cut, which read themselves by it.
 */
function followShared(text: string, ranges: CellRange[], home: string, newHome: string, book: Workbook, move: CellMove, someCut: boolean): string {
  const { r0, c0 } = ranges[0];
  const follow = (f: string) => followText(f, home, newHome, book, move);
  const out = follow(text);
  if (out === text) return text;
  // Between corners that all go the same way, so does every cell.
  const alike = ranges.every((r) => [r.r0, r.r1].every((row) => [r.c0, r.c1].every((col) => shiftFormula(out, row - r0, col - c0) === follow(shiftFormula(text, row - r0, col - c0)))));
  return alike && !someCut ? out : followText(text, home, newHome, book, move, true);
}

/** What else on a sheet reads cells: rules, a table's stored formulas, scenarios and pivot tables' sources. */
function followOthers(sheet: Worksheet, onFrom: boolean, book: Workbook, move: CellMove): void {
  const { source, dRow, dCol } = move;
  const to = book.sheets[move.to].name;
  const cuts = (ranges: CellRange[]) => onFrom && ranges.some((r) => r.r0 <= source.r1 && r.r1 >= source.r0 && r.c0 <= source.c1 && r.c1 >= source.c0);
  /** The list with what `fn` changes in it (`fn` gives an item itself when nothing does). */
  const change = <T>(list: T[], fn: (x: T) => T): T[] => {
    const out = list.map(fn);
    if (out.every((x, i) => x === list[i])) return list;
    sheet.dirty.layout = true;
    return out;
  };
  const rule = (text: string, ranges: CellRange[]) => (ranges.length ? followShared(text, ranges, sheet.name, sheet.name, book, move, cuts(ranges)) : text);
  sheet.validations = change(sheet.validations, (v) => {
    const [formula1, formula2] = [v.formula1, v.formula2].map((f) => (f === undefined ? f : rule(f, v.ranges)));
    return formula1 === v.formula1 && formula2 === v.formula2 ? v : { ...v, formula1, formula2 };
  });
  sheet.conditional = change(sheet.conditional, (format) => {
    const rules = format.rules.map((r) => {
      const formulas = r.formulas.map((f) => rule(f, format.ranges));
      return formulas.every((f, i) => f === r.formulas[i]) ? r : { ...r, formulas };
    });
    return rules.every((r, i) => r === format.rules[i]) ? format : { ...format, rules };
  });
  sheet.tables = change(sheet.tables, (table) => {
    const [d0, d1] = dataRows(table);
    if (d1 < d0) return table;
    const whole = onFrom && table.range.r0 >= source.r0 && table.range.r1 <= source.r1 && table.range.c0 >= source.c0 && table.range.c1 <= source.c1;
    let out = table;
    for (let i = 0; i < table.columns.length; i++) {
      const was = calculatedFormula(table, i);
      if (!was) continue;
      const c = table.range.c0 + i;
      const cells = [{ r0: d0, c0: c, r1: d1, c1: c }];
      const now = followShared(was, cells, sheet.name, whole ? to : sheet.name, book, move, !whole && cuts(cells));
      if (now !== was) out = withCalculated(out, i, now);
    }
    return out;
  });
  if (sheet.scenarios && onFrom && move.from === move.to) {
    // A scenario's cells are on its own sheet: those cut to another stay.
    const cut = (row: number, col: number) => row >= source.r0 && row <= source.r1 && col >= source.c0 && col <= source.c1;
    const before = sheet.scenarios;
    const list = change(before.list, (x) => {
      if (!x.inputs.some((i) => cut(i.row, i.col))) return x;
      const inputs = x.inputs.map((i) => (cut(i.row, i.col) ? { ...i, row: i.row + dRow, col: i.col + dCol } : i));
      // One moved onto another takes its place, as its cell did.
      return { ...x, inputs: inputs.filter((i, k) => cut(x.inputs[k].row, x.inputs[k].col) || !inputs.some((j, n) => n !== k && j.row === i.row && j.col === i.col)) };
    });
    const results = followText(before.results, sheet.name, sheet.name, book, move);
    if (results !== before.results) sheet.dirty.layout = true;
    if (list !== before.list || results !== before.results) sheet.scenarios = { ...before, list, results };
  }
  const name = book.sheets[move.from].name;
  setPivotSources(sheet, sheet.pivots.map(({ cache }) => {
    if (cache.sheet.toLowerCase() !== name.toLowerCase()) return cache;
    const now = followText(cache.ref, name, name, book, move);
    if (now === cache.ref) return cache;
    const bang = now.lastIndexOf('!');
    return { sheet: bang < 0 ? cache.sheet : to, ref: now.slice(bang + 1) };
  }));
}

/** Where a sheet's pivot tables read (each by its place in the list). */
export function setPivotSources(sheet: Worksheet, sources: { sheet: string; ref: string }[]): void {
  const pivots = sheet.pivots.map((p, i) => {
    const source = sources[i];
    if (!source || (source.sheet === p.cache.sheet && source.ref === p.cache.ref)) return p;
    return { ...p, cache: { ...p.cache, sheet: source.sheet, ref: source.ref } };
  });
  if (pivots.every((p, i) => p === sheet.pivots[i])) return;
  sheet.pivots = pivots;
  sheet.dirty.layout = true;
  sheet.dirty.pivotSources = true;
}

/**
 * Every reference in the workbook after a cut and paste (`followText`): in formulas, defined names, charts, sparklines and
 * what else reads cells. Run before the cells move: the cut cells' own formulas get the text they will have where they go.
 */
export function followCells(book: Workbook, move: CellMove): void {
  const { source } = move;
  const to = book.sheets[move.to].name;
  const from = book.sheets[move.from].name.toLowerCase().replace(/'/g, "''");
  for (const [s, sheet] of book.sheets.entries()) {
    if (!isWorksheet(sheet)) continue;
    const follow = (text: string) => followText(text, sheet.name, sheet.name, book, move);
    rewriteCharts(sheet, follow);
    if (sheet.sparklines.some((g) => g.sparklines.some((x) => follow(x.ref) !== x.ref))) {
      sheet.sparklines = sheet.sparklines.map((g) => ({ ...g, sparklines: g.sparklines.map((x) => ({ ...x, ref: follow(x.ref) })) }));
      sheet.dirty.layout = true;
    }
    followOthers(sheet, s === move.from, book, move);
    sheet.grid.columns.forEach((column, c) => {
      if (!column?.formulas.length) return;
      const cut = s === move.from && c >= source.c0 && c <= source.c1;
      let changed = false;
      const runs = column.formulas.flatMap((run): Readonly<FormulaRun>[] => {
        if (run.kind === 'dataTable') {
          // Its input cells, which are on its own sheet.
          const attrs = run.attrs?.replace(/\b(r[12])="([^"]*)"/g, (whole, name: string, ref: string) => {
            const moved = follow(ref);
            return moved.includes('!') ? whole : `${name}="${moved}"`;
          });
          if (attrs === run.attrs) return [run];
          changed = true;
          return [{ ...run, attrs }];
        }
        // A formula of another sheet that doesn't name this one reads none of its cells.
        if (s !== move.from && !run.text.toLowerCase().includes(from)) return [run];
        // Cut where the cells it reads (or its own) start or stop moving, so each piece's cells are all alike.
        const cuts = new Set(run.first < run.last ? edgesOf(run, source.r0, source.r1) : []);
        if (cut) cuts.add(source.r0).add(source.r1 + 1);
        const starts = [run.first, ...[...cuts].filter((r) => r > run.first && r <= run.last).sort((a, b) => a - b)];
        let moved = false;
        const pieces: FormulaRun[] = [];
        const add = (first: number, last: number, newHome: string): void => {
          const was = (row: number) => shiftFormula(run.text, row - run.originRow, c - run.originCol);
          const text = followText(was(first), sheet.name, newHome, book, move);
          // A range that lost only its end stops where the cut began (`stretch`), the same row for each formula that reads
          // it: such a piece is halved until each part is one text again.
          if (last > first && shiftFormula(text, last - first, 0) !== followText(was(last), sheet.name, newHome, book, move)) {
            const mid = (first + last) >> 1;
            add(first, mid, newHome);
            add(mid + 1, last, newHome);
            return;
          }
          moved ||= text !== was(first);
          pieces.push({ ...run, text, first, last, originRow: first, originCol: c, shared: -1 });
        };
        starts.forEach((first, i) => add(first, i + 1 < starts.length ? starts[i + 1] - 1 : run.last, cut && first >= source.r0 && first <= source.r1 ? to : sheet.name));
        if (!moved) return [run];
        changed = true;
        return pieces;
      });
      if (!changed) return;
      column.formulas = runs;
      sheet.dirty.cells = true;
    });
  }
  // Excel's own names (print areas, filters) stay with the sheet's place, as the filter and the page setup do.
  const names = book.names.map((n) => {
    const home = n.sheet === undefined ? null : (book.sheets[n.sheet]?.name ?? null);
    const formula = n.name.startsWith('_xlnm.') ? n.formula : followText(n.formula, home, home, book, move);
    return formula === n.formula ? n : { ...n, formula };
  });
  if (names.some((n, i) => n !== book.names[i])) book.dirty = true;
  book.names = names;
}
