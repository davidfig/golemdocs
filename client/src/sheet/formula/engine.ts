// The calculation engine (docs/spreadsheets.md, "The formula engine"): it knows which formulas read which cells, works out
// what an edit makes out of date, and calculates those cells, writing their values into the grid as the file would hold
// them. Formulas read cells through the engine (it is their Host), so a cell not yet up to date is calculated when read;
// a cell reached again while it is being calculated is a circular reference: it reads as 0 there, and the cell it is
// calculated for gives 0, as Excel does, so it does not count up with each recalculation.
//
// Dependencies are kept per formula run, not per cell: a reference in a run filled down a million rows is one entry, and
// the rows of the run that read a changed row are worked out from how the reference moves along the run.

import { Kind, MAX_COLUMNS, MAX_ROWS } from '../model/column.ts';
import { externalBook, externalValue, hasValues } from '../externals.ts';
import type { Column, FormulaRun } from '../model/column.ts';
import { isWorksheet } from '../model/workbook.ts';
import type { AnySheet, Workbook } from '../model/workbook.ts';
import type { Worksheet } from '../model/worksheet.ts';
import { parseRange, rangeName } from '../refs.ts';
import { doubtful, mayBeOld } from './doubt.ts';
import { compiled, finish } from './evaluate.ts';
import { FUNCTIONS } from './functions/index.ts';
import { fromFileFormula } from './fileNames.ts';
import { shiftFormula } from './shift.ts';
import { parseFormula } from './parser.ts';
import type { Node, RefPart, SheetName } from './parser.ts';
import type { Context, Host } from './runtime.ts';
import { ArrayValue, BLANK, FormulaError, REF, RangeRef, SPILL } from './values.ts';
import { resolveStructured } from '../tables.ts';
import type { Table } from '../tables.ts';
import type { Scalar, Value } from './values.ts';

/** A rectangle of cells on a sheet that changed. */
export interface CellBox {
  sheet: number;
  r0: number;
  c0: number;
  r1: number;
  c1: number;
}

/** One end of a reference's rows as a run sees it: a fixed row, or one that moves with the cell (i + the cell's row offset). */
interface RowEnd {
  abs: boolean;
  i: number;
}

/** A formula run and where it is. */
interface RunAt {
  sheet: number;
  col: number;
  run: FormulaRun;
}

/** A run reads the columns c0..c1 of a sheet, rows between two ends. */
interface Dep {
  at: RunAt;
  sheet: number;
  c0: number;
  c1: number;
  r0: RowEnd;
  r1: RowEnd;
}

/** A dynamic array (or legacy array formula) and the cells it fills. */
export interface Spill {
  sheet: number;
  row: number;
  col: number;
  /** The range filled (or that it wanted to fill, when blocked). */
  range: RangeRef;
  blocked: boolean;
}

/** What the edit before a recalculation did to cells, for the engine to know which are still a spill's (`History.edited`). */
export interface EditedCells {
  /** Cells whose contents it wrote or took away: whatever they hold, it is no spill's. A look, a note or a size writes none. */
  written: CellBox[];
  /** Rows or columns inserted (n > 0) or deleted (n < 0): the spills went along. */
  moved?: { sheet: number; axis: 'row' | 'col'; at: number; n: number };
  /** The edit was undone: the spills there were before it (`Engine.filled`), whose cells hold again what they held. */
  undone?: readonly Spill[];
}

/** References wider than this many columns are kept in one list per sheet rather than under each column. */
const WIDE = 64;
/** How deep a chain of formulas is followed by recursion before the engine works on it from the far end. */
const MAX_DEPTH = 400;

/** A recalculation under way: the cells it changed so far, and which pass it is in (spills that move start another). */
interface Job {
  touched: CellBox[];
  pass: number;
}

class Defer {
  constructor(readonly key: number) {}
}

const cellKeyOf = (sheet: number, row: number, col: number): number => (sheet * MAX_COLUMNS + col) * MAX_ROWS + row;
const keyRow = (key: number): number => key % MAX_ROWS;
const keyColumn = (key: number): number => Math.floor(key / MAX_ROWS) % MAX_COLUMNS;
const keySheet = (key: number): number => Math.floor(key / MAX_ROWS / MAX_COLUMNS);

export class Engine implements Host {
  /** Runs that read each column (sheet * MAX_COLUMNS + col). */
  private byColumn = new Map<number, Dep[]>();
  /** Runs reading many columns of a sheet. */
  private wide = new Map<number, Dep[]>();
  /** Runs whose references cannot be known before calculating (names that are not plain ranges, INDIRECT, OFFSET...): every recalculation includes them. */
  private always: RunAt[] = [];
  private indexed = false;
  /** Cells out of date. */
  private dirty = new Set<number>();
  /** Dirty cells per column, for ranges read before they are reached. */
  private dirtyByColumn = new Map<number, Set<number>>();
  /** Cells being calculated (a cell reached again is a circular reference). */
  private computing = new Set<number>();
  /** Cells read while they were being calculated: they give 0 once done. */
  private circularHit = new Set<number>();
  /** The cells of circular references found by the last recalculation (Excel warns of them), as keys. */
  circular: number[] = [];

  /** The first cell of a circular reference the last recalculation found, or null. */
  circularCell(): { sheet: number; row: number; col: number } | null {
    const key = this.circular[0];
    return key === undefined ? null : { sheet: keySheet(key), row: keyRow(key), col: keyColumn(key) };
  }
  private depth = 0;
  private spills = new Map<number, Spill>();
  /** Cells filled by a spill, to the anchor's key. */
  private spilledBy = new Map<number, number>();
  /** Strings results were stored as, so the pool does not grow with every recalculation. */
  private strings = new Map<string, number>();
  /** Whether formulas that show #SPILL! are to be tried again: none is known here yet, nor what it wants to fill. */
  private seekBlocked = true;
  private time = 0;
  /** Values written during a recalculation whose readers must be calculated again (spills that changed). */
  private changedDuring: CellBox[] = [];

  /** The workbook's sheets and their names, as this engine last worked with them. */
  private sheets: AnySheet[];
  private sheetNames: string[];
  /** Each column's formulas, the names and the tables as they were last indexed: what reads otherwise now is calculated again. */
  private known = new Map<number, Column['formulas']>();
  private knownNames = new Map<string, string>();
  /** The formulas that use a name or a table, by what they call it. */
  private byName = new Map<string, Set<RunAt>>();
  /** Formula cells whose text, or what a name or table in it stands for, changed since the last recalculation. */
  private rewritten: CellBox[] = [];
  /** In a recalculation after an undo: the arrays calculated so far. */
  private restored: Set<number> | null = null;
  /** The cells of spills whose formulas are gone, since the last recalculation. */
  private emptied: CellBox[] = [];
  /** Sheets new to the formulas, while the formulas that depend on which sheets there are are gathered. */
  private newSheets: { names: Set<string>; runs: Set<RunAt> } | null = null;

  constructor(private readonly book: Workbook) {
    this.sheets = book.sheets.slice();
    this.sheetNames = book.sheets.map((s) => s.name);
    this.remember();
  }

  /** Whether sheets were added, deleted, moved or renamed since this engine was made. */
  get sheetsChanged(): boolean {
    const { sheets } = this.book;
    return sheets.length !== this.sheets.length || sheets.some((s, i) => s !== this.sheets[i] || s.name !== this.sheetNames[i]);
  }

  /**
   * The engine to go on with after sheets were added, moved or renamed (what an engine knows, it knows by sheet index), once
   * it has calculated again what depends on which sheets there are: references to a sheet not there before (or no longer),
   * or to all sheets between two, SHEET and SHEETS. Gives the cells changed too.
   */
  afterSheets(): { engine: Engine; changed: CellBox[] } {
    const engine = new Engine(this.book);
    // (A renamed sheet's formulas are new ones, over the ranges they had.)
    for (const { sheet, row, col } of this.filled()) {
      const at = this.sheets[sheet];
      const run = isWorksheet(at) ? at.grid.columns[col]?.formulaAt(row) : null;
      if (run && isRange(run.ref)) filling.add(run);
    }
    const had = new Set(this.sheetNames.map((n) => n.toLowerCase()));
    const gather = (engine.newSheets = { names: new Set(engine.sheetNames.map((n) => n.toLowerCase()).filter((n) => !had.has(n))), runs: new Set<RunAt>() });
    engine.index();
    engine.newSheets = null;
    return { engine, changed: engine.recalculate([...gather.runs].map(boxOf)) };
  }

  // --- Host ---

  get date1904(): boolean {
    return this.book.date1904;
  }

  now(): number {
    if (!this.time) {
      const t = Date.now();
      const local = t - new Date(t).getTimezoneOffset() * 60_000;
      this.time = local / 86_400_000 + (this.book.date1904 ? 24107 : 25569);
    }
    return this.time;
  }

  random(): number {
    return Math.random();
  }

  sheetIndex(name: string): number {
    const lower = name.toLowerCase();
    const sheet = this.book.sheets.findIndex((s) => s.name.toLowerCase() === lower);
    if (this.careful?.running.length && !this.isWhole(sheet)) this.unsure();
    return sheet;
  }

  sheetName(sheet: number): string {
    return this.book.sheets[sheet]?.name ?? '';
  }

  sheetCount(): number {
    return this.book.sheets.length;
  }

  private worksheet(sheet: number): Worksheet | null {
    const s = this.book.sheets[sheet];
    return s && isWorksheet(s) ? s : null;
  }

  extent(sheet: number): { rows: number; cols: number } {
    const grid = this.worksheet(sheet)?.grid;
    return { rows: grid?.rows ?? 0, cols: grid?.cols ?? 0 };
  }

  external(name: string, sheet: string, r0: number, c0: number, r1: number, c1: number): Scalar | ArrayValue {
    const book = externalBook(this.book.externals, name);
    if (this.careful && !hasValues(book, sheet, r0, c0, r1, c1)) this.unsure();
    if (!book) return REF;
    // Most of a whole column: as far as the values kept go.
    const rows: Scalar[][] = [];
    for (let r = r0; r <= Math.min(r1, r0 + 9999); r++) {
      const row: Scalar[] = [];
      for (let c = c0; c <= Math.min(c1, c0 + 255); c++) {
        const value = externalValue(book, sheet, r, c);
        if (value === null) return REF;
        row.push(value);
      }
      rows.push(row);
    }
    return rows.length === 1 && rows[0].length === 1 ? rows[0][0] : ArrayValue.of(rows);
  }

  unresolved(): void {
    this.unsure();
  }

  rowHidden(sheet: number, row: number): boolean {
    return this.worksheet(sheet)?.rowSizes.hidden(row) ?? false;
  }

  formulaText(sheet: number, row: number, col: number): string | null {
    const run = this.worksheet(sheet)?.grid.columns[col]?.formulaAt(row);
    if (!run) return null;
    return '=' + fromFileFormula(shiftFormula(run.text, row - run.originRow, col - run.originCol));
  }

  /** A table by the name formulas call it (case does not matter), or the one holding a cell. */
  tableNamed(name: string, sheet: number, row: number, col: number): { sheet: number; table: Table } | null {
    const lower = name.toLowerCase();
    for (let s = 0; s < this.book.sheets.length; s++) {
      const ws = this.worksheet(s);
      for (const table of ws?.tables ?? []) {
        const r = table.range;
        if (name ? table.displayName.toLowerCase() === lower : s === sheet && row >= r.r0 && row <= r.r1 && col >= r.c0 && col <= r.c1) return { sheet: s, table };
      }
    }
    return null;
  }

  structured(table: string, spec: string, ctx: Context): RangeRef | FormulaError {
    const found = this.tableNamed(table, ctx.sheet, ctx.row, ctx.col);
    if (!found) return REF;
    const r = resolveStructured(found.table, spec, ctx.row);
    return r ? new RangeRef(found.sheet, r.r0, r.c0, r.r1, r.c1) : REF;
  }

  spillOf(sheet: number, row: number, col: number): RangeRef | null {
    const key = cellKeyOf(sheet, row, col);
    if (this.dirty.has(key)) this.calculate(key);
    if (this.careful?.doubt.has(key)) this.unsure();
    const spill = this.spills.get(key);
    if (spill) return spill.blocked ? null : spill.range;
    // A dynamic formula read from the file: its spill is the range the file gave it.
    const run = this.worksheet(sheet)?.grid.columns[col]?.formulaAt(row);
    if (run?.dynamic && run.ref && run.first === row) {
      const r = parseRange(run.ref);
      if (r) return new RangeRef(sheet, r.r0, r.c0, r.r1, r.c1);
    }
    return run ? new RangeRef(sheet, row, col, row, col) : null;
  }

  name(name: string, sheet: number, ctx: Context): Value | null {
    const lower = name.toLowerCase();
    const def = this.book.names.find((n) => n.sheet === sheet && n.name.toLowerCase() === lower) ?? this.book.names.find((n) => n.sheet === undefined && n.name.toLowerCase() === lower);
    if (!def) {
      this.unsure();
      return null;
    }
    const program = compiled(def.formula);
    return program.run({ ...ctx, dRow: 0, dCol: 0, scope: null });
  }

  value(sheet: number, row: number, col: number): Scalar {
    const key = cellKeyOf(sheet, row, col);
    if (this.computing.has(key)) {
      this.circularHit.add(key);
      this.unsure(key);
      return 0;
    }
    if (this.dirty.has(key)) {
      // Read from outside a calculation (a conditional format), a deep chain is worked on from its far end.
      if (this.depth === 0 && !this.computing.size) this.settle(key);
      else this.calculate(key);
    }
    if (this.careful?.doubt.has(key)) this.unsure();
    return this.stored(sheet, row, col);
  }

  private settle(key: number): void {
    const stack = [key];
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (!this.dirty.has(top)) {
        stack.pop();
        continue;
      }
      try {
        this.depth = 0;
        this.calculate(top);
        stack.pop();
      } catch (e) {
        if (!(e instanceof Defer)) throw e;
        this.computing.clear();
        stack.push(e.key);
      }
    }
    this.depth = 0;
  }

  /** What a formula refers to (a range stays a range), relative to a cell: a list validation's source. */
  formulaReference(text: string, sheet: number, row: number, col: number): Value {
    return compiled(text).run({ host: this, sheet, row, col, dRow: 0, dCol: 0, dynamic: true, scope: null });
  }

  /** A formula's value for a cell, not stored: a conditional format's or a validation's formula, relative to its range's first cell. */
  formulaValue(text: string, sheet: number, row: number, col: number, originRow: number, originCol: number): Scalar {
    const ctx: Context = { host: this, sheet, row, col, dRow: row - originRow, dCol: col - originCol, dynamic: false, scope: null };
    const v = finish(compiled(text).run(ctx), ctx);
    return v instanceof ArrayValue ? v.get(0, 0) : v;
  }

  forEach(ref: RangeRef, fn: (value: Scalar, row: number, col: number) => void): void {
    const ws = this.worksheet(ref.sheet);
    if (!ws) return;
    const grid = ws.grid;
    const c1 = Math.min(ref.c1, grid.cols - 1);
    for (let c = ref.c0; c <= c1; c++) {
      const pending = this.dirtyByColumn.get(ref.sheet * MAX_COLUMNS + c);
      if (pending?.size) {
        for (const row of [...pending].sort((a, b) => a - b)) if (row >= ref.r0 && row <= ref.r1) this.calculate(cellKeyOf(ref.sheet, row, c));
      }
      const column = grid.columns[c];
      if (!column) continue;
      // Cells of the range being calculated now: a circular reference, read as 0.
      let mine: Set<number> | null = null;
      for (const key of this.computing) {
        if (keySheet(key) !== ref.sheet || keyColumn(key) !== c) continue;
        const r = keyRow(key);
        if (r < ref.r0 || r > ref.r1) continue;
        (mine ??= new Set()).add(r);
        this.circularHit.add(key);
        this.unsure(key);
      }
      const doubt = this.careful?.doubt.size ? this.careful.doubt : null;
      column.forEach(ref.r0, Math.min(ref.r1 + 1, MAX_ROWS), (row, kind, value) => {
        if (kind === Kind.Empty || kind === Kind.Blank) return;
        if (doubt?.has(cellKeyOf(ref.sheet, row, c))) this.unsure();
        fn(mine?.has(row) ? 0 : this.scalarOf(kind, value), row, c);
      });
    }
  }

  private stored(sheet: number, row: number, col: number): Scalar {
    const column = this.worksheet(sheet)?.grid.columns[col];
    if (!column) return BLANK;
    return this.scalarOf(column.kind(row), column.value(row));
  }

  private scalarOf(kind: Kind, value: number): Scalar {
    switch (kind) {
      case Kind.Number:
        return value;
      case Kind.String:
        return this.book.strings.get(value);
      case Kind.Boolean:
        return value !== 0;
      case Kind.Error:
        return FormulaError.all[value] ?? FormulaError.all[2];
      default:
        return BLANK;
    }
  }

  // --- Calculating ---

  /** A cell's formula value, calculated now and not stored (the oracle test uses it). */
  evaluate(sheet: number, row: number, col: number): Scalar | ArrayValue | null {
    const run = this.worksheet(sheet)?.grid.columns[col]?.formulaAt(row);
    if (!run) return null;
    return this.run(sheet, row, col, run);
  }

  private run(sheet: number, row: number, col: number, run: FormulaRun): Scalar | ArrayValue {
    const program = compiled(run.text);
    const ctx: Context = { host: this, sheet, row, col, dRow: row - run.originRow, dCol: col - run.originCol, dynamic: !!run.dynamic || run.kind === 'array', scope: null };
    return finish(program.run(ctx), ctx);
  }

  /** Calculates one dirty cell (and, through it, the cells it reads), writing its value. */
  private calculate(key: number): void {
    if (this.computing.has(key)) return; // A circular reference: its stored value stands (0 for a new formula).
    if (this.depth > MAX_DEPTH) throw new Defer(key);
    const sheet = keySheet(key);
    const row = keyRow(key);
    const col = keyColumn(key);
    const column = this.worksheet(sheet)?.grid.columns[col];
    const run = column?.formulaAt(row);
    this.clean(key);
    if (!column || !run) return;
    if (run.kind === 'dataTable' || compiled(run.text).external || this.keeps(column, row, run)) return this.doubt(key, run);
    const has = this.careful && hasResult(column, row);
    if (this.careful && (this.careful.doubt.has(key) || this.doubtful(sheet, col, run))) {
      this.doubt(key, run);
      if (has) return;
    }
    this.computing.add(key);
    this.careful?.running.push(key);
    this.depth++;
    let result: Scalar | ArrayValue;
    try {
      result = this.run(sheet, row, col, run);
    } catch (e) {
      // Put it back so it is calculated again once what it waited for is done.
      this.markDirty(key);
      throw e;
    } finally {
      this.depth--;
      this.computing.delete(key);
      this.careful?.running.pop();
    }
    if (this.careful?.unsure.delete(key)) {
      this.doubt(key, run);
      if (has) return void this.circularHit.delete(key);
    }
    if (this.circularHit.delete(key)) {
      result = 0;
      this.circular.push(key);
    }
    if (has && result instanceof FormulaError && column.kind(row) !== Kind.Error && compiled(run.text).volatile) return this.doubt(key, run); // OFFSET to what is not here.
    // Versions before 0.71.3 went on saying that an array come down to one value filled what it had: that may be typed since.
    if (this.leftovers && run.dynamic && isRange(run.ref) && !(result instanceof ArrayValue)) this.keepSingle(key, run);
    if (has && typeof result === 'number' && column.kind(row) === Kind.Number && alike(result, column.value(row))) return;
    if (result instanceof ArrayValue) this.spill(sheet, row, col, run, result);
    else {
      this.unspill(key);
      // (What it filled is no longer its own: a file that said so would have it empty what is typed there since.)
      if (run.dynamic && run.ref) this.keepSpillRange(sheet, row, col, run, new RangeRef(sheet, row, col, row, col));
      this.write(sheet, row, col, result);
    }
  }

  /** Whether a formula cell keeps the value it has: one that cannot be worked out here (it calls a function not known, or does not read) that came with a result. */
  private keeps(column: Column, row: number, run: FormulaRun): boolean {
    const { unknown, invalid } = compiled(run.text);
    if (!invalid && !unknown?.some((name) => !this.book.names.some((n) => n.name.toUpperCase() === name))) return false;
    return hasResult(column, row);
  }

  /** While a file an old version saved is brought up to date (`refreshOld`). */
  private careful: Careful | null = null;

  /** While such a file is calculated, all of it or in part: whether what is in a blocked formula's way may be its own values. */
  private leftovers = false;

  /** Notes that a cell's value (and those of its array) may be old or wrong: what reads it is not worked out from it. */
  private doubt(key: number, run: FormulaRun): void {
    const { careful } = this;
    if (!careful) return;
    const sheet = keySheet(key);
    const range = run.ref && run.kind !== 'shared' && run.kind !== 'normal' ? parseRange(run.ref) : null;
    const { doubt } = careful;
    const had = doubt.size;
    doubt.add(key);
    if (range) {
      const { rows, cols } = this.extent(sheet);
      for (let c = range.c0; c <= Math.min(range.c1, cols - 1); c++) for (let r = range.r0; r <= Math.min(range.r1, rows - 1); r++) doubt.add(cellKeyOf(sheet, r, c));
    }
    // A cell alone is calculated before what reads it, but in a later pass, or for an array's other cells, one may have read it.
    if (doubt.size > had + (careful.pass ? 0 : 1)) careful.late = true;
  }

  /** Puts all back as it was before anything was calculated in this pass. */
  private rewind(): void {
    const { before, formulas, sheetsDirty, spills, spilledBy } = this.careful!;
    for (const [key, { kind, value, style }] of before) this.worksheet(keySheet(key))!.grid.set(keyRow(key), keyColumn(key), kind, value, style);
    for (const [column, runs] of formulas) column.formulas = runs;
    this.book.sheets.forEach((sheet, i) => isWorksheet(sheet) && (sheet.dirty.cells = sheetsDirty[i]));
    this.spills = new Map(spills);
    this.spilledBy = new Map(spilledBy);
    this.changedDuring = [];
    this.indexed = false;
    for (const key of [...this.dirty]) this.clean(key);
  }

  /** Notes what a cell holds before it is written to. */
  private noteBefore(sheet: number, row: number, col: number): void {
    if (!this.careful) return;
    const { before } = this.careful;
    const key = cellKeyOf(sheet, row, col);
    if (before.has(key)) return;
    const target = this.worksheet(sheet)!;
    const column = target.grid.columns[col];
    before.set(key, { kind: column?.kind(row) ?? Kind.Empty, value: column?.value(row) ?? 0, style: target.styleAt(row, col) });
  }

  /** Notes that the cell being calculated reads something not known here; with a key, that it and all from that cell on read each other in a circle. */
  private unsure(from?: number): void {
    if (!this.careful) return;
    const { running, unsure } = this.careful;
    for (const key of running.slice(from === undefined ? -1 : running.indexOf(from))) unsure.add(key);
  }

  /** Whether a formula's result in the file is to stand, as this engine may not know better. */
  private doubtful(sheet: number, col: number, run: FormulaRun): boolean {
    const { doubts } = this.careful!;
    let doubt = doubts.get(run);
    if (doubt === undefined) {
      const node = parseFormula(run.text); // (One that does not read is kept already.)
      doubt = doubtful(node, run.kind !== 'array' && !run.dynamic, {
        name: (name, on) => {
          const lower = name.toLowerCase();
          const index = on ? this.sheetIndex(on.first) : sheet;
          const { names } = this.book;
          return (names.find((n) => n.sheet === index && n.name.toLowerCase() === lower) ?? names.find((n) => n.sheet === undefined && n.name.toLowerCase() === lower))?.formula ?? null;
        },
        table: (name) => !!this.tableNamed(name, sheet, run.first, col),
        sheets: (on) => {
          const first = this.sheetIndex(on.first);
          const last = on.last === undefined ? first : this.sheetIndex(on.last);
          if (first < 0 || last < 0) return false;
          for (let s = Math.min(first, last); s <= Math.max(first, last); s++) if (!this.isWhole(s)) return false;
          return true;
        },
      });
      doubts.set(run, doubt);
    }
    return doubt;
  }

  /** Whether a sheet's cells are certainly its own: a file those versions saved can have lost them, or give two tabs one part. */
  private isWhole(sheet: number): boolean {
    const { source } = this.book;
    if (!this.worksheet(sheet)) return false;
    const known = this.careful?.whole.get(sheet);
    if (known !== undefined) return known;
    const part = source?.parts[sheet];
    const whole = !part || (part.loaded && source.pkg.has(part.part) && source.parts.every((p, i) => i === sheet || p.part !== part.part));
    this.careful?.whole.set(sheet, whole);
    return whole;
  }

  /**
   * Brings up to date the results a version before 0.71.3 can have left old in the file, and what reads them (doubt.ts); all
   * others stay. One worked out from a cell whose value is itself in doubt stays too, whichever was calculated first: when
   * a cell comes to be in doubt that another may have read, all is put back and done again, knowing that.
   */
  async refreshOld(pause: () => Promise<void>): Promise<void> {
    const boxes: CellBox[] = [];
    // What-if data tables are not calculated here, so they may all be old.
    const tables: [number, FormulaRun][] = [];
    this.book.sheets.forEach((sheet, s) => {
      if (!isWorksheet(sheet)) return;
      sheet.grid.columns.forEach((column, c) => {
        for (const run of column?.formulas ?? []) {
          if (run.kind === 'dataTable') tables.push([cellKeyOf(s, run.first, c), run]);
          if (run.kind === 'dataTable' || compiled(run.text).invalid) continue;
          if (mayBeOld(parseFormula(run.text)) || (run.dynamic && (isRange(run.ref) || this.isBlocked({ sheet: s, col: c, run })))) boxes.push({ sheet: s, r0: run.first, c0: c, r1: run.last, c1: c });
          // Text those versions lost was read as nothing.
          else column!.forEach(run.first, run.last + 1, (row, kind, value) => void (kind === Kind.String && this.book.strings.get(value) === '' && boxes.push({ sheet: s, r0: row, c0: c, r1: row, c1: c })));
        }
      });
    });
    this.index();
    const sheetsDirty = this.book.sheets.map((sheet) => isWorksheet(sheet) && sheet.dirty.cells);
    const doubt = new Set<number>();
    this.leftovers = true;
    try {
      for (let tries = 1; ; tries++) {
        this.careful = { running: [], unsure: new Set(), doubts: new Map(), doubt, late: false, pass: 0, whole: new Map(), before: new Map(), formulas: new Map(), sheetsDirty, spills: new Map(this.spills), spilledBy: new Map(this.spilledBy) };
        for (const [key, run] of tables) this.doubt(key, run);
        this.careful.late = false;
        await this.recalculateInSlices(mergeBoxes(boxes), pause);
        if (!this.careful.late && !this.dirty.size) break;
        this.rewind();
        // (Never seen to take more than a few: the file's results stand then.)
        if (tries === MAX_TRIES) break;
      }
    } finally {
      this.careful = null;
      this.leftovers = false;
    }
    this.settleRanges();
  }

  /**
   * In a file a version before 0.71.3 saved, a formula come down to one value can still have the range it filled when it had
   * more, with something typed there since: one that gives a single value now has its own cell only. (No value is changed: those
   * whose results are in doubt, and all of a file calculated in a way the engine does not, are only looked at.)
   */
  settleRanges(): void {
    this.index();
    const single: RunAt[] = [];
    this.book.sheets.forEach((sheet, s) => {
      if (!isWorksheet(sheet)) return;
      sheet.grid.columns.forEach((column, c) => {
        for (const run of column?.formulas ?? []) {
          if (!run.dynamic || !isRange(run.ref) || compiled(run.text).invalid) continue;
          const result = this.evaluate(s, run.first, c);
          if (result instanceof ArrayValue || result === null || (result instanceof FormulaError && !this.holds(column, run.first, result))) continue;
          single.push({ sheet: s, col: c, run });
        }
      });
    });
    for (const { sheet, col, run } of single) this.keepSingle(cellKeyOf(sheet, run.first, col), run);
  }

  /** An array come down to one value: it fills its own cell only, and the others are left as they are. */
  private keepSingle(key: number, run: FormulaRun): void {
    const was = this.spills.get(key);
    if (was) this.forget(key, was);
    const [sheet, row, col] = [keySheet(key), keyRow(key), keyColumn(key)];
    this.keepSpillRange(sheet, row, col, run, new RangeRef(sheet, row, col, row, col));
  }

  /** Writes a dynamic array's values into the cells below and to the right of its formula, or #SPILL! if they are taken. */
  private spill(sheet: number, row: number, col: number, run: FormulaRun, array: ArrayValue): void {
    const key = cellKeyOf(sheet, row, col);
    // A legacy array formula (entered with Ctrl+Shift+Enter) fills the range it was given, whatever its result's size.
    const fixed = run.kind === 'array' && !run.dynamic && run.ref ? parseRange(run.ref) : null;
    const rows = fixed ? fixed.r1 - fixed.r0 + 1 : array.rows;
    const cols = fixed ? fixed.c1 - fixed.c0 + 1 : array.cols;
    const range = new RangeRef(sheet, row, col, Math.min(MAX_ROWS - 1, row + rows - 1), Math.min(MAX_COLUMNS - 1, col + cols - 1));
    const old = this.spills.get(key);
    const grid = this.worksheet(sheet)!.grid;
    let blocked = range.r1 - range.r0 + 1 < rows || range.c1 - range.c0 + 1 < cols;
    // Versions before 0.71.3 also blocked a formula with the values it had filled itself: still the same, they are its own.
    const leftover = this.leftovers && isRange(run.ref);
    if (!fixed) {
      for (let c = range.c0; c <= range.c1 && !blocked; c++) {
        const column = grid.columns[c];
        if (!column) continue;
        column.forEach(range.r0, range.r1 + 1, (r, kind) => {
          if (blocked || (r === row && c === col) || kind === Kind.Empty || kind === Kind.Blank) return;
          const owner = this.spilledBy.get(cellKeyOf(sheet, r, c));
          if (owner !== key && !(leftover && this.holds(column, r, array.get(r - row, c - col)))) blocked = true;
        });
        // (Its own cell can be one of a run filled down.)
        const from = c === col ? row + 1 : range.r0;
        if (!blocked && from <= range.r1) for (const f of column.formulas) if (f.last >= from && f.first <= range.r1) blocked = true;
      }
    }
    if (old) this.clearSpill(old, blocked ? null : range);
    if (blocked) {
      this.spills.set(key, { sheet, row, col, range, blocked: true });
      this.write(sheet, row, col, SPILL);
      // It fills its own cell only, in the file too, which would otherwise not know it for a dynamic one.
      if (!fixed) this.keepSpillRange(sheet, row, col, run, new RangeRef(sheet, row, col, row, col));
      return;
    }
    this.spills.set(key, { sheet, row, col, range, blocked: false });
    if (!fixed) this.keepSpillRange(sheet, row, col, run, range);
    // One that came out as it was changes nothing for what reads it, nor for itself: it would be gone over again and again.
    // (Undo put cells back as they were before what reads them was calculated again: the first time then, all count.)
    let changes = !!this.restored && !this.restored.has(key);
    if (changes) this.restored!.add(key);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = r < array.rows && c < array.cols ? array.get(r, c) : fixed && (array.rows === 1 || array.cols === 1) ? array.get(array.rows === 1 ? 0 : r, array.cols === 1 ? 0 : c) : FormulaError.all[6];
        const at = cellKeyOf(sheet, row + r, col + c);
        if (r || c) this.spilledBy.set(at, key);
        changes ||= !this.holds(grid.columns[col + c], row + r, v);
        this.write(sheet, row + r, col + c, v);
      }
    }
    if (rows * cols > 1 && changes) this.changedDuring.push({ sheet, r0: row, c0: col, r1: range.r1, c1: range.c1 });
  }

  /** A dynamic formula that spilled is kept as the file holds one: an array formula over the range it fills. */
  private keepSpillRange(sheet: number, row: number, col: number, run: FormulaRun, range: RangeRef): void {
    const ref = rangeName(range);
    if (run.kind === 'array' && run.ref === ref && run.first === run.last) {
      if (isRange(ref)) filling.add(run);
      return;
    }
    const target = this.worksheet(sheet)!;
    target.dirty.cells = true;
    const column = target.grid.column(col);
    if (this.careful && !this.careful.formulas.has(column)) this.careful.formulas.set(column, column.formulas);
    column.setFormula(row, { text: row === run.originRow && col === run.originCol ? run.text : shiftFormula(run.text, row - run.originRow, col - run.originCol), originRow: row, originCol: col, kind: 'array', shared: -1, ref, dynamic: true, ...(run.attrs && { attrs: run.attrs }) });
    if (isRange(ref)) filling.add(column.formulaAt(row)!);
    this.indexed = false;
  }

  /** Empties the cells an earlier spill filled that a new one (or none) no longer does. */
  private clearSpill(old: Spill, keep: RangeRef | null): void {
    const sheet = this.worksheet(old.sheet);
    if (!sheet || old.blocked) return;
    const { grid } = sheet;
    const anchor = cellKeyOf(old.sheet, old.row, old.col);
    let changes = false;
    for (let r = old.range.r0; r <= old.range.r1; r++) {
      for (let c = old.range.c0; c <= old.range.c1; c++) {
        if (r === old.row && c === old.col) continue;
        if (keep && r <= keep.r1 && c <= keep.c1) continue;
        const k = cellKeyOf(old.sheet, r, c);
        if (this.spilledBy.get(k) !== anchor) continue;
        this.spilledBy.delete(k);
        this.noteBefore(old.sheet, r, c);
        if (grid.columns[c]) sheet.setEmpty(r, c, sheet.styleAt(r, c));
        sheet.dirty.cells = true;
        changes = true;
      }
    }
    if (changes) this.changedDuring.push({ sheet: old.sheet, r0: old.range.r0, c0: old.range.c0, r1: old.range.r1, c1: old.range.c1 });
  }

  private unspill(key: number): void {
    const old = this.spills.get(key);
    if (!old) return;
    this.spills.delete(key);
    this.clearSpill(old, null);
  }

  /** Stores a value as the grid holds it (a blank result is 0, as Excel shows it). Data tables store theirs so too. */
  write(sheet: number, row: number, col: number, v: Scalar): void {
    this.noteBefore(sheet, row, col);
    const target = this.worksheet(sheet)!;
    const { grid } = target;
    const style = target.styleAt(row, col);
    // A sheet whose results change is written at the next save, though nothing on it was edited; one whose results come
    // out as they were is not.
    if (!target.dirty.cells) target.dirty.cells = !this.holds(grid.columns[col], row, v);
    if (typeof v === 'number') grid.set(row, col, Kind.Number, v, style);
    else if (typeof v === 'string') grid.set(row, col, Kind.String, this.intern(v), style);
    else if (typeof v === 'boolean') grid.set(row, col, Kind.Boolean, v ? 1 : 0, style);
    else if (v instanceof FormulaError) grid.set(row, col, Kind.Error, v.code, style);
    else grid.set(row, col, Kind.Number, 0, style);
  }

  /** Whether a cell has a value already, as `write` stores it. */
  private holds(column: Column | undefined, row: number, v: Scalar): boolean {
    const kind = column?.kind(row) ?? Kind.Empty;
    const value = column?.value(row) ?? 0;
    if (typeof v === 'string') return kind === Kind.String && this.book.strings.get(value) === v;
    if (typeof v === 'boolean') return kind === Kind.Boolean && value === (v ? 1 : 0);
    if (v instanceof FormulaError) return kind === Kind.Error && value === v.code;
    return kind === Kind.Number && value === (typeof v === 'number' ? v : 0);
  }

  private intern(text: string): number {
    let id = this.strings.get(text);
    if (id === undefined) {
      id = this.book.strings.add(text);
      this.strings.set(text, id);
    }
    return id;
  }

  private markDirty(key: number): void {
    if (this.dirty.has(key)) return;
    this.dirty.add(key);
    const columnKey = Math.floor(key / MAX_ROWS);
    let set = this.dirtyByColumn.get(columnKey);
    if (!set) this.dirtyByColumn.set(columnKey, (set = new Set()));
    set.add(keyRow(key));
  }

  private clean(key: number): void {
    if (!this.dirty.delete(key)) return;
    this.dirtyByColumn.get(Math.floor(key / MAX_ROWS))?.delete(keyRow(key));
  }

  // --- What depends on what ---

  /** Formulas changed (typed, cleared, moved): the dependencies are worked out again before the next recalculation. */
  formulasChanged(): void {
    this.indexed = false;
  }

  private index(): void {
    if (this.indexed) return;
    this.indexed = true;
    this.unsupported = false;
    this.byColumn.clear();
    this.wide.clear();
    this.always = [];
    this.byName.clear();
    const known = new Map<number, Column['formulas']>();
    this.book.sheets.forEach((sheet, s) => {
      if (!isWorksheet(sheet)) return;
      sheet.grid.columns.forEach((column, c) => {
        if (!column?.formulas.length) return;
        for (const run of column.formulas) this.indexRun({ sheet: s, col: c, run });
        const key = s * MAX_COLUMNS + c;
        known.set(key, column.formulas);
        const was = this.known.get(key) ?? [];
        if (was !== column.formulas) for (const [r0, r1] of rewrittenRows(was, column.formulas)) this.rewritten.push({ sheet: s, r0, c0: c, r1, c1: c });
      });
    });
    this.known = known;
    this.seekBlocked = false;
    this.noteNames();
    // Spills of formulas no longer there are forgotten.
    for (const [key, spill] of this.spills) {
      const run = this.worksheet(spill.sheet)?.grid.columns[spill.col]?.formulaAt(spill.row);
      if (!run) {
        this.spills.delete(key);
        this.clearSpill(spill, null);
        // (What reads the cells emptied is calculated again. Noted apart: the first pass begins with nothing changed.)
        if (!spill.blocked) this.emptied.push({ sheet: spill.sheet, r0: spill.range.r0, c0: spill.range.c0, r1: spill.range.r1, c1: spill.range.c1 });
      }
    }
  }

  /** What the formulas, names and tables are now: an edit's changes to them are told from it. For a workbook read since this engine was made. */
  remember(): void {
    this.known = new Map();
    this.book.sheets.forEach((sheet, s) => {
      if (isWorksheet(sheet)) sheet.grid.columns.forEach((column, c) => column?.formulas.length && this.known.set(s * MAX_COLUMNS + c, column.formulas));
    });
    this.knownNames = this.namesNow();
    this.rewritten = [];
    this.emptied = [];
    this.seekBlocked = true;
  }

  /** What each name and table stands for. */
  private namesNow(): Map<string, string> {
    const now = new Map<string, string>();
    for (const n of this.book.names) now.set(n.name.toLowerCase(), `${now.get(n.name.toLowerCase()) ?? ''}${n.sheet ?? ''}:${n.formula}\n`);
    this.book.sheets.forEach((sheet, s) => {
      if (isWorksheet(sheet)) for (const t of sheet.tables) now.set(tableKey(t.displayName), JSON.stringify([s, t.range, t.columns, t.header, t.totals]));
    });
    return now;
  }

  /** Notes the formulas that use a name or a table that is not what it was (its range lost its last rows, it is new...). */
  private noteNames(): void {
    const was = this.knownNames;
    const now = (this.knownNames = this.namesNow());
    for (const [name, runs] of this.byName) if (was.get(name) !== now.get(name)) for (const at of runs) this.rewritten.push(boxOf(at));
  }

  private uses(name: string, at: RunAt): void {
    const runs = this.byName.get(name);
    if (runs) runs.add(at);
    else this.byName.set(name, new Set([at]));
  }

  /** Whether some formula uses what the engine cannot calculate yet (an unknown function, a table reference). */
  get incomplete(): boolean {
    this.index();
    return this.unsupported;
  }

  private unsupported = false;

  /** Notes a formula the engine cannot calculate. */
  private check(node: Node): void {
    switch (node.t) {
      case 'func':
        if (!FUNCTIONS.has(node.name) && node.name !== 'LET' && node.name !== 'LAMBDA' && !this.book.names.some((n) => n.name.toUpperCase() === node.name)) this.unsupported = true;
        node.args.forEach((a) => this.check(a));
        return;
      case 'struct':
        if (!this.tableNamed(node.table, -1, -1, -1) && node.table) this.unsupported = true;
        return;
      case 'call':
        this.check(node.fn);
        node.args.forEach((a) => this.check(a));
        return;
      case 'unary':
      case 'postfix':
        this.check(node.x);
        return;
      case 'binary':
        this.check(node.a);
        this.check(node.b);
        return;
      case 'array':
        node.rows.forEach((r) => r.forEach((c) => this.check(c)));
        return;
    }
  }

  /**
   * Whether a dynamic array's formula shows #SPILL!: the cells it once filled hold something else. (Or it only reads one that
   * does. The range a file gives it does not tell: versions before 0.71.3 kept that of a blocked one, and what is typed there
   * would be lost. One given here does.)
   */
  private isBlocked(at: RunAt): boolean {
    if (filling.has(at.run)) return false;
    const column = this.worksheet(at.sheet)?.grid.columns[at.col];
    return column?.kind(at.run.first) === Kind.Error && column.value(at.run.first) === SPILL.code;
  }

  private indexRun(at: RunAt): void {
    // A data table's cells are filled by the what-if code (whatIf.ts), not by a formula of their own.
    if (at.run.kind === 'dataTable') return;
    // A dynamic array read from the file fills the range the file gives it.
    const anchor = cellKeyOf(at.sheet, at.run.first, at.col);
    if (at.run.dynamic && !this.spills.has(anchor)) {
      if (this.isBlocked(at)) {
        // Only calculated is it known which cells it wants: clearing what is in them must reach it.
        if (this.seekBlocked) this.rewritten.push(boxOf(at));
      } else if (isRange(at.run.ref)) {
        const r = parseRange(at.run.ref!);
        if (r && r.r0 === at.run.first && r.c0 === at.col) this.fills({ sheet: at.sheet, row: at.run.first, col: at.col, range: new RangeRef(at.sheet, r.r0, r.c0, r.r1, r.c1), blocked: false });
      }
    }
    const program = compiled(at.run.text);
    if (program.volatile || program.invalid) {
      this.always.push(at);
      if (program.invalid) return;
    }
    let node: Node;
    try {
      node = parseFormula(at.run.text);
    } catch {
      this.unsupported = true;
      return;
    }
    if (!this.unsupported) this.check(node);
    const deps: Dep[] = [];
    if (!this.collect(node, at, deps, 0)) {
      if (!this.always.includes(at)) this.always.push(at);
      return;
    }
    for (const dep of deps) {
      if (dep.c1 - dep.c0 >= WIDE) {
        let list = this.wide.get(dep.sheet);
        if (!list) this.wide.set(dep.sheet, (list = []));
        list.push(dep);
        continue;
      }
      for (let c = dep.c0; c <= dep.c1; c++) {
        const k = dep.sheet * MAX_COLUMNS + c;
        let list = this.byColumn.get(k);
        if (!list) this.byColumn.set(k, (list = []));
        list.push(dep);
      }
    }
  }

  /** Collects the ranges a formula reads; false when they cannot all be known (then it is recalculated every time). */
  private collect(node: Node, at: RunAt, deps: Dep[], nameDepth: number, root = at): boolean {
    const sheetsOf = (s: SheetName | null): number[] | null => {
      if (!s) return [at.sheet];
      if (s.book !== undefined) return [];
      const first = this.sheetIndex(s.first);
      if (this.newSheets && (first < 0 || s.last !== undefined || this.newSheets.names.has(s.first.toLowerCase()))) this.newSheets.runs.add(root);
      if (first < 0) return [];
      if (s.last === undefined) return [first];
      const last = this.sheetIndex(s.last);
      if (last < 0) return [];
      const out: number[] = [];
      for (let i = Math.min(first, last); i <= Math.max(first, last); i++) out.push(i);
      return out;
    };
    const dCol = at.col - at.run.originCol;
    const col = (p: RefPart): number => (p.abs || nameDepth ? p.i : p.i + dCol);
    const rowEnd = (p: RefPart): RowEnd => ({ abs: p.abs || nameDepth > 0, i: p.i });
    const add = (sheet: SheetName | null, c0: number, c1: number, r0: RowEnd, r1: RowEnd) => {
      const lo = Math.max(0, Math.min(c0, c1));
      const hi = Math.min(MAX_COLUMNS - 1, Math.max(c0, c1));
      if (hi < lo) return;
      for (const s of sheetsOf(sheet) ?? []) deps.push({ at, sheet: s, c0: lo, c1: hi, r0, r1 });
    };
    switch (node.t) {
      case 'cell':
        add(node.sheet, col(node.col), col(node.col), rowEnd(node.row), rowEnd(node.row));
        return true;
      case 'area':
        add(node.sheet, col(node.c0), col(node.c1), rowEnd(node.r0), rowEnd(node.r1));
        return true;
      case 'cols':
        add(node.sheet, col(node.c0), col(node.c1), { abs: true, i: 0 }, { abs: true, i: MAX_ROWS - 1 });
        return true;
      case 'rows':
        add(node.sheet, 0, MAX_COLUMNS - 1, rowEnd(node.r0), rowEnd(node.r1));
        return true;
      case 'name': {
        if (nameDepth > 8) return false;
        const sheet = node.sheet ? this.sheetIndex(node.sheet.first) : at.sheet;
        const lower = node.name.toLowerCase();
        this.uses(lower, root);
        const def = this.book.names.find((n) => n.sheet === sheet && n.name.toLowerCase() === lower) ?? this.book.names.find((n) => n.sheet === undefined && n.name.toLowerCase() === lower);
        // An unknown name is a LET or LAMBDA parameter (or #NAME?): it reads nothing.
        if (!def) return true;
        try {
          return this.collect(parseFormula(def.formula), { ...at }, deps, nameDepth + 1, root);
        } catch {
          return false;
        }
      }
      case 'struct': {
        // The whole table's columns the reference could reach (This Row reads one row of them; reading all is safe).
        const found = this.tableNamed(node.table, at.sheet, at.run.first, at.col);
        this.uses(tableKey(found?.table.displayName ?? node.table), root);
        if (!found) return false;
        const r = found.table.range;
        deps.push({ at, sheet: found.sheet, c0: r.c0, c1: r.c1, r0: { abs: true, i: r.r0 }, r1: { abs: true, i: r.r1 } });
        return true;
      }
      case 'unary':
        return this.collect(node.x, at, deps, nameDepth, root);
      case 'postfix':
        // A spill reference reads a range known only once its formula is calculated.
        return node.op === '#' ? false : this.collect(node.x, at, deps, nameDepth, root);
      case 'binary':
        // A range built from two references (A1:INDEX(...)) can reach cells neither names.
        if (node.op === ':' && !(node.a.t === 'cell' && node.b.t === 'cell')) return false;
        return this.collect(node.a, at, deps, nameDepth, root) && this.collect(node.b, at, deps, nameDepth, root);
      case 'func':
        if (!FUNCTIONS.has(node.name)) this.uses(node.name.toLowerCase(), root);
        if (this.newSheets && (node.name === 'SHEET' || node.name === 'SHEETS')) this.newSheets.runs.add(root);
        return node.args.every((a) => this.collect(a, at, deps, nameDepth, root));
      case 'call':
        return this.collect(node.fn, at, deps, nameDepth, root) && node.args.every((a) => this.collect(a, at, deps, nameDepth, root));
      case 'array':
        return node.rows.every((r) => r.every((c) => this.collect(c, at, deps, nameDepth, root)));
      default:
        return true;
    }
  }

  /** The rows of a run that read any of rows x0..x1 through a reference with these ends, or null. */
  private static readers(dep: Dep, x0: number, x1: number): [number, number] | null {
    const { run } = dep.at;
    const o = run.originRow;
    // Both ends rise with the cell's row (or stay): the cell reads x0..x1 when its higher end reaches x0 and its lower end x1.
    const reach = (e: RowEnd, x: number, above: boolean): number => {
      if (e.abs) return above ? (e.i >= x ? -Infinity : Infinity) : e.i <= x ? Infinity : -Infinity;
      return x - e.i + o;
    };
    const lo = Math.min(reach(dep.r0, x0, true), reach(dep.r1, x0, true));
    const hi = Math.max(reach(dep.r0, x1, false), reach(dep.r1, x1, false));
    const from = Math.max(run.first, lo);
    const to = Math.min(run.last, hi);
    return from <= to ? [from, to] : null;
  }

  /** Marks out of date every formula cell that reads a changed box, and the cells that read those, and so on. */
  private invalidate(boxes: CellBox[]): void {
    let queue = boxes.slice();
    // What is calculated every time may come out otherwise: so may what reads it.
    for (const at of this.always) {
      for (let r = at.run.first; r <= at.run.last; r++) this.markDirty(cellKeyOf(at.sheet, r, at.col));
      queue.push(boxOf(at));
    }
    const visit = (dep: Dep, x0: number, x1: number) => {
      const rows = Engine.readers(dep, x0, x1);
      if (!rows) return;
      const { sheet, col } = dep.at;
      let added = false;
      for (let r = rows[0]; r <= rows[1]; r++) {
        const key = cellKeyOf(sheet, r, col);
        if (this.dirty.has(key)) continue;
        this.markDirty(key);
        added = true;
      }
      if (added) queue.push({ sheet, r0: rows[0], c0: col, r1: rows[1], c1: col });
    };
    while (queue.length) {
      // (Joined: thousands of rows can each have a formula of their own, or an array.)
      const next = mergeBoxes(queue);
      queue = [];
      for (const box of next) {
        if (box.c1 - box.c0 <= 4 * WIDE) {
          for (let c = box.c0; c <= box.c1; c++) for (const dep of this.byColumn.get(box.sheet * MAX_COLUMNS + c) ?? []) visit(dep, box.r0, box.r1);
        } else {
          // A wide box (whole rows): look only at the columns some formula reads.
          for (const [k, list] of this.byColumn) {
            const c = k % MAX_COLUMNS;
            if (Math.floor(k / MAX_COLUMNS) === box.sheet && c >= box.c0 && c <= box.c1) for (const dep of list) visit(dep, box.r0, box.r1);
          }
        }
        for (const dep of this.wide.get(box.sheet) ?? []) if (dep.c0 <= box.c1 && dep.c1 >= box.c0) visit(dep, box.r0, box.r1);
        // A spill whose cells were typed into (or that a cleared cell no longer blocks) is calculated again.
        for (const [key, spill] of this.spills) {
          const r = spill.range;
          if (spill.sheet !== box.sheet || this.dirty.has(key)) continue;
          if (r.r0 <= box.r1 && r.r1 >= box.r0 && r.c0 <= box.c1 && r.c1 >= box.c0 && !(box.r0 === spill.row && box.r1 === spill.row && box.c0 === spill.col && box.c1 === spill.col)) {
            this.markDirty(key);
            queue.push({ sheet: spill.sheet, r0: spill.row, c0: spill.col, r1: spill.row, c1: spill.col });
          }
        }
      }
    }
  }

  /**
   * Brings every formula up to date after cells changed (and marks the formula cells inside the boxes themselves dirty, for
   * formulas just typed). `edited`: what the edit did to cells, if one was made. Returns the boxes of cells whose values changed.
   */
  recalculate(changed: CellBox[], edited?: EditedCells): CellBox[] {
    const job = this.start(changed, edited);
    while (!this.step(job, Infinity));
    return mergeBoxes(job.touched);
  }

  /** recalculate(), giving way (`pause`) every 50 ms so the worker answers other requests meanwhile. */
  async recalculateInSlices(changed: CellBox[], pause: () => Promise<void>, edited?: EditedCells): Promise<CellBox[]> {
    const job = this.start(changed, edited);
    while (!this.step(job, performance.now() + 50)) await pause();
    return mergeBoxes(job.touched);
  }

  private start(changed: CellBox[], edited?: EditedCells): Job {
    // Whose each cell is comes first: emptying the spills of formulas no longer there would take what was just pasted over them too.
    if (edited) changed = [...changed, ...this.follow(edited)];
    this.index();
    this.restored = edited?.undone ? new Set() : null;
    this.time = 0;
    this.circular = [];
    this.circularHit.clear();
    // Formulas the edit rewrote, wherever they are: a range that lost its last rows reads nothing that changed.
    changed = [...changed, ...mergeBoxes(this.rewritten), ...this.emptied];
    this.rewritten = [];
    const touched = this.emptied;
    this.emptied = [];
    for (const box of changed) {
      const grid = this.worksheet(box.sheet)?.grid;
      if (!grid) continue;
      for (let c = box.c0; c <= Math.min(box.c1, grid.cols - 1); c++) {
        const runs = grid.columns[c]?.formulas ?? [];
        // (There can be as many runs as boxes: found, not gone through, for each.)
        let at = 0;
        for (let end = runs.length; at < end; ) {
          const mid = (at + end) >> 1;
          if (runs[mid].last < box.r0) at = mid + 1;
          else end = mid;
        }
        for (; at < runs.length && runs[at].first <= box.r1; at++) {
          const run = runs[at];
          for (let r = Math.max(run.first, box.r0); r <= Math.min(run.last, box.r1); r++) this.markDirty(cellKeyOf(box.sheet, r, c));
        }
      }
    }
    this.invalidate(changed);
    this.stack = null;
    return { touched, pass: 0 };
  }

  /** Works on a recalculation until it is done (true) or the deadline passes (false). */
  private step(job: Job, deadline: number): boolean {
    while (job.pass < 8 && this.dirty.size) {
      if (this.careful) this.careful.pass = job.pass;
      if (!this.stack) {
        // A new pass: everything dirty now is what it will change.
        job.touched.push(...this.dirtyBoxes());
        this.changedDuring = [];
      }
      if (!this.drain(deadline)) return false;
      job.pass++;
      if (!this.changedDuring.length) break;
      job.touched.push(...this.changedDuring);
      this.invalidate(this.changedDuring);
    }
    return true;
  }

  /** The dirty cells as boxes, one per run of rows in a column. */
  private dirtyBoxes(): CellBox[] {
    const out: CellBox[] = [];
    for (const [columnKey, rows] of this.dirtyByColumn) {
      if (!rows.size) continue;
      const sheet = Math.floor(columnKey / MAX_COLUMNS);
      const col = columnKey % MAX_COLUMNS;
      const sorted = Int32Array.from(rows).sort();
      let r0 = sorted[0];
      let prev = r0;
      for (let i = 1; i <= sorted.length; i++) {
        if (i < sorted.length && sorted[i] === prev + 1) {
          prev = sorted[i];
          continue;
        }
        out.push({ sheet, r0, c0: col, r1: prev, c1: col });
        if (i < sorted.length) r0 = prev = sorted[i];
      }
    }
    return out;
  }

  /** The arrays that fill more than their formula's cell: which cells are a spill's now, for undo to know it again. */
  filled(): Spill[] {
    // (Until formulas were first gone over, those read from the file are not known.)
    if (this.seekBlocked) this.index();
    return [...this.spills.values()].filter(({ blocked, range }) => !blocked && (range.r1 > range.r0 || range.c1 > range.c0));
  }

  /** Notes a spill, and that the cells it fills are its own. */
  private fills(spill: Spill): void {
    const { sheet, row, col, range } = spill;
    const key = cellKeyOf(sheet, row, col);
    this.spills.set(key, spill);
    if (spill.blocked) return;
    for (let c = range.c0; c <= range.c1; c++) for (let r = range.r0; r <= range.r1; r++) if (r !== row || c !== col) this.spilledBy.set(cellKeyOf(sheet, r, c), key);
  }

  /** Forgets a spill; its cells keep what they hold. */
  private forget(key: number, { sheet, range, blocked }: Spill): void {
    this.spills.delete(key);
    if (blocked) return;
    for (let c = range.c0; c <= range.c1; c++) {
      for (let r = range.r0; r <= range.r1; r++) {
        const k = cellKeyOf(sheet, r, c);
        if (this.spilledBy.get(k) === key) this.spilledBy.delete(k);
      }
    }
  }

  /** Brings which cells are a spill's up to date with an edit, or its undo. Returns the cells to calculate for it besides. */
  private follow({ written, moved, undone }: EditedCells): CellBox[] {
    if (!undone) {
      const again = moved ? this.moveSpills(moved) : [];
      this.release(written);
      return again;
    }
    // Rows and columns moved back: the whole sheet is as it was, so none of its spills are where they are known to be.
    if (moved) {
      for (const [key, spill] of this.spills) if (spill.sheet === moved.sheet) this.forget(key, spill);
      this.seekBlocked = true;
      this.indexed = false;
    }
    this.release(written);
    const again: CellBox[] = [];
    for (const was of undone) {
      const { sheet, row, col, range: a } = was;
      const now = this.spills.get(cellKeyOf(sheet, row, col));
      const b = now && !now.blocked ? now.range : null;
      const same = b && a.r1 === b.r1 && a.c1 === b.c1;
      if (same && !written.some((w) => w.sheet === sheet && w.r0 <= a.r1 && w.r1 >= a.r0 && w.c0 <= a.c1 && w.c1 >= a.c0)) continue;
      this.fills(was);
      if (same) continue;
      // Cells it fills now and did not then are emptied when it is calculated again.
      if (b) this.spills.set(cellKeyOf(sheet, row, col), { ...was, range: new RangeRef(sheet, a.r0, a.c0, Math.max(a.r1, b.r1), Math.max(a.c1, b.c1)) });
      again.push({ sheet, r0: row, c0: col, r1: row, c1: col });
    }
    return again;
  }

  /**
   * Moves the spills along with inserted or deleted rows or columns. One whose formula was deleted
   * leaves its other cells: they are emptied. Returns those, and the formulas moved: what blocked one may be gone, or its last cells.
   */
  private moveSpills({ sheet, axis, at, n }: NonNullable<EditedCells['moved']>): CellBox[] {
    const row = axis === 'row';
    const last = (row ? MAX_ROWS : MAX_COLUMNS) - 1;
    const gone = (i: number) => n < 0 && i >= at && i < at - n;
    // Where a range starts, and where it ends: deleted, the next cell after, and the one before.
    const start = (i: number) => (i < at ? i : gone(i) ? at : i + n);
    const end = (i: number) => Math.min(last, i < at ? i : gone(i) ? at - 1 : i + n);
    const along: Spill[] = [];
    const left: CellBox[] = [];
    const again: CellBox[] = [];
    for (const [key, spill] of this.spills) {
      const { range } = spill;
      if (spill.sheet !== sheet || (row ? range.r1 : range.c1) < at) continue;
      this.forget(key, spill);
      const to = row ? new RangeRef(sheet, start(range.r0), range.c0, end(range.r1), range.c1) : new RangeRef(sheet, range.r0, start(range.c0), range.r1, end(range.c1));
      if (gone(row ? spill.row : spill.col)) {
        if (!spill.blocked && to.r1 >= to.r0 && to.c1 >= to.c0) left.push({ sheet, r0: to.r0, c0: to.c0, r1: to.r1, c1: to.c1 });
      } else if ((row ? to.r0 : to.c0) <= last) along.push({ ...spill, row: row ? start(spill.row) : spill.row, col: row ? spill.col : start(spill.col), range: to });
    }
    for (const spill of along) {
      this.fills(spill);
      again.push({ sheet, r0: spill.row, c0: spill.col, r1: spill.row, c1: spill.col });
    }
    const target = this.worksheet(sheet);
    for (const box of target ? left : []) {
      for (let c = box.c0; c <= box.c1; c++) {
        if (!target!.grid.columns[c]) continue;
        for (let r = box.r0; r <= box.r1; r++) target!.setEmpty(r, c, target!.styleAt(r, c));
      }
      target!.dirty.cells = true;
    }
    return [...left, ...again];
  }

  /** Cells written to are no longer a spill's: a spill reaching them is blocked. */
  private release(boxes: CellBox[]): void {
    if (!this.spilledBy.size) return;
    for (const box of boxes) {
      if ((box.r1 - box.r0 + 1) * (box.c1 - box.c0 + 1) <= this.spilledBy.size) {
        for (let c = box.c0; c <= box.c1; c++) for (let r = box.r0; r <= box.r1; r++) this.spilledBy.delete(cellKeyOf(box.sheet, r, c));
      } else {
        for (const key of this.spilledBy.keys()) {
          const r = keyRow(key);
          const c = keyColumn(key);
          if (keySheet(key) === box.sheet && r >= box.r0 && r <= box.r1 && c >= box.c0 && c <= box.c1) this.spilledBy.delete(key);
        }
      }
    }
  }

  /** Every formula calculated again (Excel's full recalculation). `old`: of a file a version before 0.71.3 saved. */
  recalculateAll(old = false): CellBox[] {
    this.leftovers = old;
    try {
      return this.recalculate(this.allFormulas());
    } finally {
      this.leftovers = false;
    }
  }

  /** Every formula cell. */
  allFormulas(): CellBox[] {
    this.indexed = false;
    const boxes: CellBox[] = [];
    this.book.sheets.forEach((sheet, s) => {
      if (!isWorksheet(sheet)) return;
      sheet.grid.columns.forEach((column, c) => {
        for (const run of column?.formulas ?? []) boxes.push({ sheet: s, r0: run.first, c0: c, r1: run.last, c1: c });
      });
    });
    return mergeBoxes(boxes);
  }

  /** The cells left to calculate in this pass, the next on top. */
  private stack: number[] | null = null;

  /** Calculates the dirty cells, in order down each column, working on a deep chain from its far end. False if the deadline came first. */
  private drain(deadline: number): boolean {
    this.stack ??= [...this.dirty].sort((a, b) => b - a);
    const stack = this.stack;
    let n = 0;
    while (stack.length) {
      if ((++n & 1023) === 0 && performance.now() > deadline) return false;
      const key = stack[stack.length - 1];
      if (!this.dirty.has(key)) {
        stack.pop();
        continue;
      }
      try {
        this.depth = 0;
        this.calculate(key);
        stack.pop();
      } catch (e) {
        if (!(e instanceof Defer)) throw e;
        this.computing.clear();
        stack.push(e.key);
      }
    }
    this.stack = null;
    return true;
  }
}

/** How often bringing an old file up to date starts again. */
const MAX_TRIES = 8;

/** Bringing a file an old version saved up to date (`Engine.refreshOld`). */
interface Careful {
  /** The cells being calculated, the innermost last. */
  running: number[];
  /** Cells that read something not known here, until they are done. */
  unsure: Set<number>;
  /** Which formulas are doubtful (doubt.ts). */
  doubts: Map<FormulaRun, boolean>;
  /** Cells whose value may be old or wrong. */
  doubt: Set<number>;
  /** Whether something may have read a cell before it was known to be in doubt. */
  late: boolean;
  pass: number;
  /** Sheets whose cells are certainly their own, or not. */
  whole: Map<number, boolean>;
  /** What was there before, to put back: values, columns' formulas, which sheets were to be written, spills. */
  before: Map<number, { kind: Kind; value: number; style: number }>;
  formulas: Map<Column, Column['formulas']>;
  sheetsDirty: boolean[];
  spills: Map<number, Spill>;
  spilledBy: Map<number, number>;
}

/** Whether a formula cell has a result. */
const hasResult = (column: Column, row: number): boolean => column.kind(row) !== Kind.Empty && column.kind(row) !== Kind.Blank;

/** Whether two numbers differ by no more than two programs' ways of working out the same one. */
const alike = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b)) || (!(a && b) && Math.abs(a - b) < 1e-12);

/** Arrays' formulas that an engine here had fill the range they have: an engine made anew (a sheet added, renamed) knows them by it. */
const filling = new WeakSet<FormulaRun>();

/** Whether the range a file gives an array is more than its formula's cell. */
const isRange = (ref: string | undefined): boolean => !!ref?.includes(':');

const boxOf = (at: RunAt): CellBox => ({ sheet: at.sheet, r0: at.run.first, c0: at.col, r1: at.run.last, c1: at.col });

const tableKey = (name: string): string => `[${name.toLowerCase()}`;

/** The rows of a column's formulas whose text is not what it was in those rows. */
function rewrittenRows(was: Column['formulas'], now: Column['formulas']): [number, number][] {
  const out: [number, number][] = [];
  let i = 0;
  for (const run of now) {
    while (i < was.length && was[i].last < run.first) i++;
    if (was[i] === run) continue;
    let row = run.first;
    for (let k = i; row <= run.last; k++) {
      const old = was[k];
      if (!old || old.first > run.last) {
        out.push([row, run.last]);
        break;
      }
      if (old.first > row) out.push([row, old.first - 1]);
      const from = Math.max(row, old.first);
      const to = Math.min(run.last, old.last);
      const same = old.text === run.text && old.originRow === run.originRow && old.originCol === run.originCol;
      if (!same && shiftFormula(old.text, run.originRow - old.originRow, run.originCol - old.originCol) !== run.text) out.push([from, to]);
      row = to + 1;
    }
  }
  return out;
}

/** Joins boxes in the same column and sheet that touch, so a filled column is one box. */
function mergeBoxes(boxes: CellBox[]): CellBox[] {
  boxes.sort((a, b) => a.sheet - b.sheet || a.c0 - b.c0 || a.c1 - b.c1 || a.r0 - b.r0);
  const out: CellBox[] = [];
  for (const b of boxes) {
    const last = out[out.length - 1];
    if (last && last.sheet === b.sheet && last.c0 === b.c0 && last.c1 === b.c1 && b.r0 <= last.r1 + 1) last.r1 = Math.max(last.r1, b.r1);
    else out.push({ ...b });
  }
  return out;
}

