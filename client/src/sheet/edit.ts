// Edits to a workbook, with undo (docs/spreadsheets.md, "The editor"). An edit takes a snapshot of what it may change
// before it changes it (a column's snapshot shares its chunks, frozen, so it costs a few references), then a second after,
// so undo and redo each put one back. Formulas typed here are kept as text until the engine (M3) calculates them; references
// in other formulas are moved by the engine too when rows and columns move.

import { newSparklineGroup } from './sparklines.ts';
import { addSheetLive, removeSheetLive } from '../live/sheetRanges.ts';
import { dataTableRun } from './whatIf.ts';
import { writeSolverModel } from './solver.ts';
import { printNames, setPrintNames } from './print.ts';
import { applyChoice, gridValue, newPivot, refreshPivot, setPivotField } from './pivot.ts';
import { rangeName } from './refs.ts';
import { changeKind, newChart, withData } from './charts/make.ts';
import { Column, Kind, MAX_COLUMNS, MAX_ROWS, columnName, sameState } from './model/column.ts';
import type { ChangedChunks, ColumnState, Grid } from './model/column.ts';
import { Sizes } from './model/sizes.ts';
import { Workbook, isWorksheet } from './model/workbook.ts';
import type { AnySheet, DefinedName } from './model/workbook.ts';
import { Worksheet, cellKey, keyCol, keyRow } from './model/worksheet.ts';
import type { CellRange, Pane } from './model/worksheet.ts';
import { expandStructured, fromFileFormula, toFileFormula } from './formula/fileNames.ts';
import type { EditedCells, Spill } from './formula/engine.ts';
import { shiftFormula } from './formula/shift.ts';
import { deleteSheetText, moveCharts, moveSparklines, moveConditional, moveFilter, moveFormulas, moveLinks, moveNotes, moveScenarioCells, moveTables, moveValidations, moveNames, quoteSheet, renameText, rewriteAll, setPivotSources } from './formula/move.ts';
import type { Move } from './formula/move.ts';
import { look, restyle } from './format/styleChange.ts';
import { fillRange } from './fill.ts';
import { moveCells, pasteCells, pasteTarget, spillsIn } from './pasteCells.ts';
import { applyFilter } from './filter.ts';
import { calculatedFormula, dataRows, newTable, tableFilter, withCalculated } from './tables.ts';
import { newNote, withText } from './notes.ts';
import { setLink } from './links.ts';
import { applyDrawingEdits, moveDrawingAnchors } from './drawings.ts';
import { passwordOpens, protect, refuses } from './protection.ts';
import { displayText, editText } from './format/display.ts';
import type { Edges, StyleChange } from './format/styleChange.ts';
import { parseInput } from './input.ts';
import { currentRegion, sortRegion } from './region.ts';
import type { Changed, EditOp } from './protocol.ts';

/** The most cells one edit may fill (typing into a whole column fills a million). */
export { currentRegion, sortRegion } from './region.ts';

const MAX_FILL = 4_000_000;

type SizesState = ReturnType<Sizes['state']>;

interface SheetSnapshot {
  sheet: Worksheet;
  columns: Map<number, ColumnState | null>;
  extent: [number, number];
  sizes?: { rows: SizesState; cols: SizesState };
  meta?: {
    rowStyles: Map<number, number>;
    colStyles: Map<number, number>;
    rowOutline: Worksheet['rowOutline'];
    colOutline: Worksheet['colOutline'];
    cellAttrs: Map<number, string>;
    rowAttrs: Map<number, string>;
    merges: CellRange[];
    pane: Pane | null;
    conditional: Worksheet['conditional'];
    autoFilter: Worksheet['autoFilter'];
    tables: Worksheet['tables'];
    validations: Worksheet['validations'];
    links: Worksheet['links'];
    drawings: Worksheet['drawings'];
    notes: Worksheet['notes'];
    protection: Worksheet['protection'];
    scenarios: Worksheet['scenarios'];
    pageSetup: Worksheet['pageSetup'];
    charts: Worksheet['charts'];
    sparklines: Worksheet['sparklines'];
    pivots: Worksheet['pivots'];
  };
  /** The whole column list (structure moved: columns inserted or deleted). */
  columnList?: (Column | undefined)[];
}

/** What else on a sheet reads cells, anywhere in the workbook; and where its pivot tables read. */
type Readers = Partial<Pick<Worksheet, (typeof READERS)[number]>> & { pivotSources?: { sheet: string; ref: string }[] };
const READERS = ['charts', 'sparklines', 'conditional', 'validations', 'tables', 'scenarios'] as const;

interface BookSnapshot {
  sheets?: { list: AnySheet[]; titles: string[]; parts: NonNullable<Workbook['source']>['parts']; names: DefinedName[]; active: number };
  sheet?: SheetSnapshot;
  /** The sheet cells were cut from, when they were pasted on another. */
  cutFrom?: SheetSnapshot;
  /** Every sheet's scenarios, for a summary of them (which is a new sheet, and keeps its result cells with them). */
  scenarios?: [Worksheet, Worksheet['scenarios']][];
  /** The defined names, for an edit that changes some (Solver's model, the print area and titles). */
  names?: DefinedName[];
  /** Every column's formulas (by sheet and place: undo and redo may put another Column there) and the defined names, for an edit that moves references throughout the workbook. */
  formulas?: { columns: [Worksheet, number, Column['formulas']][]; names: DefinedName[]; others: [Worksheet, Readers][] };
}

interface Step {
  /** Which step this is, for a column widened to fit it (History.join). */
  id: number;
  op: EditOp;
  sheet: number;
  before: BookSnapshot;
  after: BookSnapshot;
  /** The cells it wrote, on its sheet and the one it cut from: what reads them is calculated again when it is undone. */
  changed: Pick<Changed, 'ranges' | 'cutFrom'>;
  /** What of those lost or got contents, and the arrays that filled cells before it. */
  edited: EditedCells;
  spills: readonly Spill[];
}

export class History {
  private undoStack: Step[] = [];
  private redoStack: Step[] = [];
  private steps = 0;
  limit = 100;

  constructor(private readonly book: Workbook) {}

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** What the last edit, undo or redo did to cells, for the recalculation after it. */
  edited: EditedCells = { written: [] };

  /** Makes an edit. `spills`: the arrays that fill cells before it (`Engine.filled`), whose cells undo gives back to them. */
  apply(sheetIndex: number, op: EditOp, spills: readonly Spill[] = []): Changed {
    this.edited = { written: [] };
    if (op.kind === 'columnWidth' && op.join !== undefined) return this.join(sheetIndex, op);
    const book = this.book;
    const sheet = book.sheets[sheetIndex];
    const before = snapshot(book, sheetIndex, op);
    const changed = applyEdit(book, sheetIndex, op);
    if (changed.message && !changed.ranges.length && !changed.info) return changed;
    if (op.kind === 'activeSheet') return changed;
    const after = snapshot(book, sheetIndex, op);
    if (formats(op)) onlyChanged(before.sheet, after.sheet);
    onlyMoved(before.formulas, after.formulas);
    const id = ++this.steps;
    this.undoStack.push({ id, op, sheet: sheetIndex, before, after, changed: { ranges: changed.ranges.slice(), cutFrom: changed.cutFrom }, edited: (this.edited = inColumns(editedCells(op, sheetIndex, changed), sheetIndex, before.sheet?.columns)), spills });
    changed.step = id;
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    if (isWorksheet(sheet)) markDirty(sheet, op);
    return changed;
  }

  /**
   * A column widened to fit what an edit put in it (`op.join`, the step that edit made): part of that edit, undone with
   * it. It comes a few round trips after the edit, so it is dropped unless that edit is still the last step (another edit
   * came first, or it was undone): joined to another, it would be undone with that one. 0: a file just opened, whose
   * columns are fitted as part of the opening: no step, never undone.
   */
  private join(sheetIndex: number, op: Extract<EditOp, { kind: 'columnWidth' }>): Changed {
    const sheet = this.book.sheets[sheetIndex];
    if (!op.join) {
      const changed = applyEdit(this.book, sheetIndex, op);
      if (isWorksheet(sheet)) markDirty(sheet, op);
      return changed;
    }
    const prev = this.undoStack[this.undoStack.length - 1];
    if (this.redoStack.length || !prev || prev.id !== op.join) return { ranges: [] };
    if (prev.sheet !== sheetIndex || !prev.before.sheet || !prev.after.sheet) return { ranges: [] };
    const before = snapshot(this.book, sheetIndex, op);
    const changed = applyEdit(this.book, sheetIndex, op);
    if (isWorksheet(sheet)) markDirty(sheet, op);
    prev.before.sheet.sizes ??= before.sheet?.sizes;
    prev.after.sheet.sizes = snapshot(this.book, sheetIndex, op).sheet?.sizes;
    return changed;
  }

  /** The sheet the last undo or redo changed, and its kind of edit. */
  lastSheet = 0;
  lastKind: EditOp['kind'] = 'input';

  /** Takes back the last edit for good (it was refused: a value a validation rule does not allow). */
  refuse(): void {
    this.undo();
    this.redoStack.pop();
  }

  undo(): Changed | null {
    const step = this.undoStack.pop();
    if (!step) return null;
    this.lastSheet = step.sheet;
    this.lastKind = step.op.kind;
    restore(this.book, step.before);
    this.edited = { ...step.edited, undone: step.spills };
    this.redoStack.push(step);
    return afterRestore(this.book, step);
  }

  redo(): Changed | null {
    const step = this.redoStack.pop();
    if (!step) return null;
    this.lastSheet = step.sheet;
    this.lastKind = step.op.kind;
    restore(this.book, step.after);
    this.edited = step.edited;
    this.undoStack.push(step);
    return afterRestore(this.book, step);
  }
}

function afterRestore(book: Workbook, step: Step): Changed {
  const sheet = book.sheets[step.sheet];
  if (sheet && isWorksheet(sheet)) markDirty(sheet, step.op, !!step.before.sheet?.sizes);
  book.dirty ||= !!step.before.sheets;
  if (step.before.cutFrom) markDirty(step.before.cutFrom.sheet, step.op);
  const select = rangeOf(step.op) ?? undefined;
  // An edit whose cells are known: all it wrote, which may be more than what is selected (other ranges cleared with the
  // first, the rest of a table's calculated column).
  const { ranges, cutFrom } = step.changed;
  return { ranges: select || step.op.kind === 'moveCells' ? ranges.slice() : [everything()], info: undefined, select, ...(cutFrom && { cutFrom }) };
}

function markDirty(sheet: Worksheet, op: EditOp, sizes = false): void {
  sheet.dirty.cells = true;
  if (sizes) sheet.dirty.layout = true;
  if (op.kind !== 'input' && op.kind !== 'paste' && op.kind !== 'clear') sheet.dirty.layout = true;
}

const everything = (): CellRange => ({ r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLUMNS - 1 });

function rangeOf(op: EditOp): CellRange | null {
  switch (op.kind) {
    case 'input':
      return op.range;
    case 'paste':
      // Not Math.max(...rows): a paste of a hundred thousand rows would overflow the stack.
      return { r0: op.at.row, c0: op.at.col, r1: op.at.row + Math.max(0, op.rows.length - 1), c1: op.at.col + op.rows.reduce((m, r) => Math.max(m, r.length - 1), 0) };
    case 'clear':
      return op.ranges[0] ?? null;
    default:
      return null;
  }
}

/**
 * The cells whose contents an edit writes (null when it writes none, or could write any: a Replace across the sheet is
 * checked cell by cell where it is made). The sheet worker keeps live ranges out of them (live/sheetRanges.ts). `grid`:
 * the sheet's before the edit, for the region a sort reorders.
 */
export function contentsWritten(op: EditOp, grid?: Grid): CellRange[] | null {
  const cell = (row: number, col: number): CellRange => ({ r0: row, c0: col, r1: row, c1: col });
  switch (op.kind) {
    case 'input':
    case 'paste':
      return [rangeOf(op)!];
    case 'clear':
      return op.what === 'formats' ? null : op.ranges;
    case 'replace':
      return op.cells ? op.cells.map((c) => cell(c.row, c.col)) : null;
    case 'sort':
      // What the sort reorders, which may be wider than what was selected (sortRegion): worked out before it.
      return [grid ? sortRegion(grid, op.range) : op.range];
    case 'fill':
      return [op.target];
    case 'pasteCells':
      return op.what === 'formats' ? null : [pasteTarget(op.source, op.at, op.transpose)];
    case 'moveCells':
      // The cells cut are another matter: they may be on another sheet (the worker checks them).
      return [pasteTarget(op.source, op.at, false)];
    case 'setCells':
      return op.cells.map(([r, c]) => cell(r, c));
    default:
      return null;
  }
}

/** Edits of how whole rows and columns may look: they can make cells in any column, where the two cross (`planEmpty`). */
const formats = (op: EditOp): boolean => op.kind === 'format' || op.kind === 'clear' || op.kind === 'link';

/** Such an edit of a few cells changes only their columns: no row's or column's style, and no cell elsewhere. */
const ofCells = (ranges: CellRange[]): boolean => ranges.every((r) => !isWhole(r) && cellsIn(r) <= FEW_CELLS);

/** Keeps of a step's snapshots the columns it changed or made (which undo takes away again). */
function onlyChanged(before?: SheetSnapshot, after?: SheetSnapshot): void {
  if (!before || !after) return;
  for (const [c, state] of after.columns) {
    const was = before.columns.get(c) ?? null;
    if (sameState(was, state)) {
      before.columns.delete(c);
      after.columns.delete(c);
    } else before.columns.set(c, was);
  }
}

/** Keeps of what reads cells throughout the workbook only what an edit rewrote: what it left is the same list before and after. */
function onlyMoved(before: BookSnapshot['formulas'], after: BookSnapshot['formulas']): void {
  if (!before || !after) return;
  const same = new Set<unknown>();
  const lists = new Map<Worksheet, Map<number, unknown>>();
  for (const [sheet, c, runs] of before.columns) lists.set(sheet, (lists.get(sheet) ?? new Map<number, unknown>()).set(c, runs));
  for (const [sheet, c, runs] of after.columns) if (lists.get(sheet)?.get(c) === runs) same.add(runs);
  const now = new Map(after.others);
  for (const [sheet, was] of before.others) {
    const is = now.get(sheet);
    if (!is) continue;
    for (const key of READERS) if (was[key] === is[key]) delete was[key], delete is[key];
    if (JSON.stringify(was.pivotSources) === JSON.stringify(is.pivotSources)) delete was.pivotSources, delete is.pivotSources;
  }
  for (const s of [before, after]) {
    s.columns = s.columns.filter(([, , runs]) => !same.has(runs));
    s.others = s.others.filter(([, readers]) => Object.keys(readers).length);
  }
}

/** The columns an edit's cells are in: 'all' for an edit that moves structure, 'cells' for one that may change any cell. */
function columnsOf(op: EditOp): number[] | 'all' | 'cells' | null {
  switch (op.kind) {
    case 'merge':
      // Only its first cell keeps what it held.
    case 'input':
      return range(op.range.c0, op.range.c1);
    case 'paste': {
      const r = rangeOf(op)!;
      return range(r.c0, Math.min(MAX_COLUMNS - 1, r.c1));
    }
    case 'format':
    case 'clear':
    case 'link': {
      const ranges = op.kind === 'link' ? [op.range] : op.ranges;
      return ofCells(ranges) ? [...new Set(ranges.flatMap((r) => range(r.c0, r.c1)))] : 'cells';
    }
    case 'replace':
      return op.cells ? [...new Set(op.cells.map((c) => c.col))] : 'cells';
    case 'sort':
      return 'cells';
    case 'fill':
      return range(op.target.c0, op.target.c1);
    case 'pasteCells': {
      const t = pasteTarget(op.source, op.at, op.transpose);
      return range(t.c0, t.c1);
    }
    case 'moveCells': {
      const t = pasteTarget(op.source, op.at, false);
      return [...new Set([...range(t.c0, t.c1), ...range(op.source.c0, op.source.c1)])];
    }
    case 'createTable':
    case 'refreshPivots':
    case 'pivotFields':
    case 'pivotField':
    case 'dataTable':
    case 'showScenario':
      return 'cells';
    case 'setCells':
      return [...new Set(op.cells.map((c) => c[1]))];
    case 'insertRows':
    case 'deleteRows':
    case 'insertColumns':
    case 'deleteColumns':
      return 'all';
    default:
      return null;
  }
}

/**
 * What an edit did to cells' contents, for whose they are (`EditedCells`). Every kind of edit is named, so that a new one has
 * to say: one that writes and is not known to can have a formula take what it wrote.
 */
function editedCells(op: EditOp, sheet: number, { ranges, cutFrom }: Changed): EditedCells {
  const none: EditedCells = { written: [] };
  const wrote = (cells: CellRange[]): EditedCells => ({ written: cells.map((r) => ({ sheet, ...r })) });
  switch (op.kind) {
    case 'input':
    case 'paste':
    case 'replace':
    case 'sort':
    case 'merge':
    case 'createTable':
    case 'refreshPivots':
    case 'pivotFields':
    case 'pivotField':
    case 'dataTable':
    case 'showScenario':
    case 'setCells':
      return wrote(ranges);
    case 'clear':
      return op.what === 'formats' ? none : wrote(ranges);
    case 'pasteCells':
      return op.what === 'formats' ? none : wrote(ranges);
    case 'moveCells':
      return { written: [...wrote(ranges).written, ...(cutFrom ? [{ sheet: cutFrom.sheet, ...cutFrom.range }] : [])] };
    case 'fill':
      // Those filled from are only read.
      return wrote(ranges.flatMap((r) => without(r, op.source)));
    case 'link':
      // Its text goes in the first cell.
      return op.link && op.text !== undefined ? wrote([{ r0: op.range.r0, c0: op.range.c0, r1: op.range.r0, c1: op.range.c0 }]) : none;
    case 'insertRows':
    case 'deleteRows':
      return { written: [], moved: { sheet, axis: 'row', at: op.at, n: op.kind === 'insertRows' ? op.count : -op.count } };
    case 'insertColumns':
    case 'deleteColumns':
      return { written: [], moved: { sheet, axis: 'col', at: op.at, n: op.kind === 'insertColumns' ? op.count : -op.count } };
    // Looks, sizes, and what lies over the cells or is about the sheet.
    case 'format':
    case 'unmerge':
    case 'autoFilter':
    case 'filter':
    case 'group':
    case 'collapse':
    case 'outlineLevel':
    case 'note':
    case 'drawings':
    case 'protect':
    case 'scenarios':
    case 'pageSetup':
    case 'printArea':
    case 'pageBreak':
    case 'solverModel':
    case 'addLive':
    case 'stopLive':
    case 'insertSparklines':
    case 'clearSparklines':
    case 'insertChart':
    case 'chart':
    case 'rowHeight':
    case 'columnWidth':
    case 'hideRows':
    case 'hideColumns':
    case 'freeze':
    // Whole sheets: those there are keep their cells (a pivot table and a scenario summary go on one of their own).
    case 'insertPivot':
    case 'scenarioSummary':
    case 'addSheet':
    case 'deleteSheet':
    case 'renameSheet':
    case 'moveSheet':
    case 'activeSheet':
      return none;
    default: {
      const unnamed: never = op;
      return unnamed;
    }
  }
}

/**
 * What an edit wrote, in the columns its step keeps. In any other it wrote nothing (what it cleared was empty), and undo puts
 * nothing back there: what an array has filled since stays the array's, to be emptied as it goes.
 */
function inColumns(edited: EditedCells, sheet: number, columns?: ReadonlyMap<number, unknown>): EditedCells {
  if (!columns) return edited;
  const last = Math.max(-1, ...columns.keys());
  const written = edited.written.flatMap((box) => {
    if (box.sheet !== sheet) return [box];
    const out: typeof edited.written = [];
    for (let c = box.c0; c <= Math.min(box.c1, last); c++) {
      if (!columns.has(c)) continue;
      const before = out[out.length - 1];
      if (before?.c1 === c - 1) before.c1 = c;
      else out.push({ ...box, c0: c, c1: c });
    }
    return out;
  });
  return { ...edited, written };
}

/** A range without the cells of another: what is left above, below and on either side. */
function without(r: CellRange, out: CellRange): CellRange[] {
  const [r0, r1, c0, c1] = [Math.max(r.r0, out.r0), Math.min(r.r1, out.r1), Math.max(r.c0, out.c0), Math.min(r.c1, out.c1)];
  if (r0 > r1 || c0 > c1) return [r];
  const left = [{ ...r, r1: r0 - 1 }, { ...r, r0: r1 + 1 }, { r0, r1, c0: r.c0, c1: c0 - 1 }, { r0, r1, c0: c1 + 1, c1: r.c1 }];
  return left.filter((x) => x.r0 <= x.r1 && x.c0 <= x.c1);
}

const range = (a: number, b: number): number[] => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Whether an edit can change formulas anywhere in the workbook (references to moved cells or renamed sheets). */
const movesReferences = (op: EditOp): boolean =>
  op.kind === 'insertRows' || op.kind === 'deleteRows' || op.kind === 'insertColumns' || op.kind === 'deleteColumns' || op.kind === 'renameSheet' || op.kind === 'deleteSheet' || op.kind === 'autoFilter' || op.kind === 'moveCells';

const readersOf = (s: Worksheet): Readers => ({
  ...Object.fromEntries(READERS.map((key) => [key, s[key]])),
  ...(s.pivots.length && { pivotSources: s.pivots.map((p) => ({ sheet: p.cache.sheet, ref: p.cache.ref })) }),
});

function snapshot(book: Workbook, index: number, op: EditOp): BookSnapshot {
  const out: BookSnapshot = {};
  if (movesReferences(op)) {
    const columns: [Worksheet, number, Column['formulas']][] = [];
    for (const sheet of book.sheets) if (isWorksheet(sheet)) sheet.grid.columns.forEach((column, c) => column?.formulas.length && columns.push([sheet, c, column.formulas]));
    out.formulas = { columns, names: book.names.map((n) => ({ ...n })), others: book.sheets.filter(isWorksheet).map((s) => [s, readersOf(s)]) };
  }
  if (op.kind === 'solverModel' || op.kind === 'pageSetup' || op.kind === 'printArea' || op.kind === 'addLive' || op.kind === 'stopLive') out.names = book.names.map((n) => ({ ...n }));
  if (op.kind === 'scenarioSummary') out.scenarios = book.sheets.filter(isWorksheet).map((s): [Worksheet, Worksheet['scenarios']] => [s, s.scenarios]);
  if (op.kind === 'addSheet' || op.kind === 'insertPivot' || op.kind === 'scenarioSummary' || op.kind === 'deleteSheet' || op.kind === 'renameSheet' || op.kind === 'moveSheet') {
    out.sheets = { list: book.sheets.slice(), titles: book.sheets.map((s) => s.name), parts: book.source?.parts.slice() ?? [], names: book.names.map((n) => ({ ...n })), active: book.activeSheet };
    return out;
  }
  if (op.kind === 'moveCells' && op.from !== index) out.cutFrom = snapshot(book, op.from, op).sheet;
  const sheet = book.sheets[index];
  if (!sheet || !isWorksheet(sheet)) return out;
  const columns = new Map<number, ColumnState | null>();
  const which = columnsOf(op);
  const grid = sheet.grid;
  if (which === 'all' || which === 'cells') grid.columns.forEach((c, i) => c && columns.set(i, c.snapshot()));
  else if (which) for (const c of which) columns.set(c, grid.columns[c]?.snapshot() ?? null);
  const snap: SheetSnapshot = { sheet, columns, extent: [grid.rows, grid.cols] };
  const structural = which === 'all';
  if (which === 'cells') snap.extent = [grid.rows, grid.cols];
  if (structural) snap.columnList = grid.columns.slice();
  if (structural || op.kind === 'group' || op.kind === 'collapse' || op.kind === 'outlineLevel' || op.kind === 'rowHeight' || op.kind === 'columnWidth' || op.kind === 'hideRows' || op.kind === 'hideColumns' || op.kind === 'autoFilter' || op.kind === 'filter') {
    snap.sizes = { rows: copySizes(sheet.rowSizes.state()), cols: copySizes(sheet.colSizes.state()) };
  }
  if (structural || op.kind === 'refreshPivots' || op.kind === 'pivotFields' || op.kind === 'pivotField' || op.kind === 'dataTable' || op.kind === 'scenarios' || op.kind === 'showScenario' || op.kind === 'pageSetup' || op.kind === 'printArea' || op.kind === 'pageBreak' || op.kind === 'insertSparklines' || op.kind === 'clearSparklines' || op.kind === 'insertChart' || op.kind === 'chart' || (op.kind === 'input' && op.text.startsWith('=') && inTable(sheet, op.range)) || op.kind === 'moveCells' || op.kind === 'protect' || op.kind === 'note' || op.kind === 'link' || op.kind === 'drawings' || op.kind === 'group' || op.kind === 'collapse' || op.kind === 'outlineLevel' || op.kind === 'freeze' || op.kind === 'merge' || op.kind === 'unmerge' || op.kind === 'clear' || op.kind === 'format' || op.kind === 'pasteCells' || op.kind === 'createTable' || op.kind === 'autoFilter' || op.kind === 'filter' || op.kind === 'sort') {
    snap.meta = {
      rowStyles: new Map(sheet.rowStyles),
      colStyles: new Map(sheet.colStyles),
      rowOutline: new Map(sheet.rowOutline),
      colOutline: new Map(sheet.colOutline),
      cellAttrs: new Map(sheet.cellAttrs),
      rowAttrs: new Map(sheet.rowAttrs),
      merges: sheet.merges.map((m) => ({ ...m })),
      pane: sheet.pane && { ...sheet.pane },
      conditional: sheet.conditional,
      autoFilter: sheet.autoFilter,
      tables: sheet.tables,
      validations: sheet.validations,
      links: sheet.links,
      drawings: sheet.drawings,
      notes: sheet.notes,
      protection: sheet.protection,
      scenarios: sheet.scenarios,
      pageSetup: sheet.pageSetup,
      charts: sheet.charts,
      sparklines: sheet.sparklines,
      pivots: sheet.pivots,
    };
  }
  out.sheet = snap;
  return out;
}

const copySizes = (s: SizesState): SizesState => ({ defaultSize: s.defaultSize, own: s.own && s.own.slice(), hidden: s.hidden && s.hidden.slice() });

function restore(book: Workbook, snap: BookSnapshot): void {
  // What is put back is written at the next save: the edit's own changes may have been saved already.
  if (snap.names || snap.formulas) book.dirty = true;
  if (snap.names) book.names = snap.names.map((n) => ({ ...n }));
  if (snap.formulas) {
    // The edited sheet's own columns may be elsewhere until its snapshot is restored below, which has their formulas too.
    for (const [sheet, c, runs] of snap.formulas.columns) {
      if (sheet === snap.sheet?.sheet && snap.sheet.columnList) continue;
      const column = sheet.grid.column(c);
      if (column.formulas !== runs) sheet.dirty.cells = true;
      column.formulas = runs;
    }
    book.names = snap.formulas.names.map((n) => ({ ...n }));
    for (const [sheet, { pivotSources, ...readers }] of snap.formulas.others) {
      sheet.dirty.layout = true;
      Object.assign(sheet, readers);
      if (pivotSources) setPivotSources(sheet, pivotSources);
    }
  }
  if (snap.sheets) {
    const parts = new Map(book.sheets.map((s, i) => [s, book.source?.parts[i]]));
    book.sheets = snap.sheets.list.slice();
    book.sheets.forEach((s, i) => (s.name = snap.sheets!.titles[i]));
    // (A workbook first saved after the edit had no parts then.)
    if (book.source) book.source.parts = book.sheets.map((s, i) => snap.sheets!.parts[i] ?? parts.get(s) ?? { part: '', rId: '', loaded: true });
    book.names = snap.sheets.names.map((n) => ({ ...n }));
    book.activeSheet = snap.sheets.active;
    book.dirty = true;
  }
  for (const [sheet, scenarios] of snap.scenarios ?? []) {
    if (sheet.scenarios !== scenarios) sheet.dirty.layout = true;
    sheet.scenarios = scenarios;
  }
  if (snap.cutFrom) restore(book, { sheet: snap.cutFrom });
  const s = snap.sheet;
  if (!s) return;
  const { sheet } = s;
  const grid = sheet.grid;
  if (s.columnList) grid.columns = s.columnList.slice();
  for (const [c, state] of s.columns) {
    if (state === null) grid.columns[c] = undefined;
    else (grid.columns[c] ??= new Column()).restore(state);
  }
  [grid.rows, grid.cols] = s.extent;
  if (s.sizes) {
    sheet.rowSizes = Sizes.from(MAX_ROWS, copySizes(s.sizes.rows));
    sheet.colSizes = Sizes.from(MAX_COLUMNS, copySizes(s.sizes.cols));
  }
  if (s.meta) {
    sheet.rowStyles = new Map(s.meta.rowStyles);
    sheet.colStyles = new Map(s.meta.colStyles);
    sheet.rowOutline = new Map(s.meta.rowOutline);
    sheet.colOutline = new Map(s.meta.colOutline);
    sheet.cellAttrs = new Map(s.meta.cellAttrs);
    sheet.rowAttrs = new Map(s.meta.rowAttrs);
    sheet.merges = s.meta.merges.map((m) => ({ ...m }));
    sheet.pane = s.meta.pane && { ...s.meta.pane };
    sheet.conditional = s.meta.conditional;
    sheet.autoFilter = s.meta.autoFilter;
    sheet.tables = s.meta.tables;
    sheet.validations = s.meta.validations;
    sheet.links = s.meta.links;
    if (sheet.drawings !== s.meta.drawings) sheet.drawingsChanged = true;
    sheet.drawings = s.meta.drawings;
    sheet.notes = s.meta.notes;
    sheet.protection = s.meta.protection;
    sheet.scenarios = s.meta.scenarios;
    sheet.pageSetup = s.meta.pageSetup;
    sheet.charts = s.meta.charts;
    sheet.sparklines = s.meta.sparklines;
    // One made and not yet saved then may have its parts by now: it is the same one (pivot tables keep their places in the list).
    sheet.pivots = s.meta.pivots.map((p, i) => {
      const now = sheet.pivots[i];
      return p.part || !now?.part ? p : { ...p, part: now.part, cache: { ...p.cache, part: now.cache.part, id: now.cache.id } };
    });
  }
}

/** Applies an edit (no undo: History.apply records it). */
export function applyEdit(book: Workbook, index: number, op: EditOp): Changed {
  const sheet = book.sheets[index];
  if (sheet && isWorksheet(sheet) && refuses(book, sheet, op)) return { ranges: [], message: 'sheetProtected' };
  switch (op.kind) {
    case 'addSheet':
      return addSheet(book, op.at, op.name);
    case 'deleteSheet':
      return deleteSheet(book, op.sheet);
    case 'renameSheet':
      return renameSheet(book, op.sheet, op.name);
    case 'moveSheet':
      return moveSheet(book, op.from, op.to);
    case 'activeSheet':
      book.activeSheet = Math.max(0, Math.min(book.sheets.length - 1, op.sheet));
      book.dirty = true;
      return { ranges: [] };
  }
  if (!sheet || !isWorksheet(sheet)) return { ranges: [], message: 'not a worksheet' };
  const grid = sheet.grid;
  switch (op.kind) {
    case 'input': {
      let parsed = parseInput(op.text, book.date1904);
      // A table's calculated column: a formula typed into a column of a table whose other data cells are empty fills them all.
      const calculated = parsed.kind === 'formula' ? calculatedColumn(sheet, op.range) : null;
      if (calculated && parsed.kind === 'formula') parsed = { ...parsed, text: shiftFormula(parsed.text, calculated.r0 - op.range.r0, 0) };
      const { r0, c0, r1, c1 } = calculated ?? op.range;
      if ((r1 - r0 + 1) * (c1 - c0 + 1) > MAX_FILL) return { ranges: [], message: 'too many cells' };
      for (let c = c0; c <= c1; c++) {
        const column = grid.column(c);
        if (parsed.kind === 'formula') {
          // One formula typed into a range is one run per column, relative to the range's first cell.
          const table = sheet.tables.find((t) => r0 >= t.range.r0 && r0 <= t.range.r1 && c >= t.range.c0 && c <= t.range.c1);
          const text = toFileFormula(expandStructured(parsed.text, table?.displayName ?? null));
          column.setFormulas(r0, r1, { text, originRow: r0, originCol: c0, kind: r1 > r0 || c1 > c0 ? 'shared' : 'normal', shared: -1, dynamic: true });
          // The table keeps a calculated column's formula, for rows inserted into it later (and for Excel).
          if (calculated && table) sheet.tables = sheet.tables.map((t) => (t === table ? withCalculated(t, c - t.range.c0, text) : t));
          const implied = formulaFormat(parsed.text);
          for (let r = r0; r <= r1; r++) grid.set(r, c, Kind.Blank, 0, implied ? impliedStyle(book, sheet.styleAt(r, c), implied) : sheet.styleAt(r, c));
          continue;
        }
        for (let r = r0; r <= r1; r++) setValue(book, sheet, r, c, parsed);
      }
      return { ranges: [{ r0, c0, r1, c1 }] };
    }
    case 'paste': {
      const { row, col } = op.at;
      // A column of dates is one style with one format: found once, not for each of a million cells.
      const formats = new Map<string, number>();
      op.rows.forEach((cells, dr) =>
        cells.forEach((text, dc) => {
          const r = row + dr;
          const c = col + dc;
          if (r >= MAX_ROWS || c >= MAX_COLUMNS) return;
          const parsed = parseInput(text, book.date1904);
          if (parsed.kind === 'formula') {
            grid.column(c).setFormula(r, { text: toFileFormula(parsed.text), originRow: r, originCol: c, kind: 'normal', shared: -1, dynamic: true });
            grid.set(r, c, Kind.Blank, 0, sheet.styleAt(r, c));
          } else setValue(book, sheet, r, c, parsed, formats);
        }),
      );
      const filled = rangeOf(op)!;
      return { ranges: [filled], select: filled };
    }
    case 'clear': {
      // Formats too many to clear one by one stay, all of them, and it says so; what the cells hold is cleared whatever it takes.
      const refused = op.what === 'contents' ? undefined : formatCells(book, sheet, op.ranges, { clear: true }).message;
      if (refused && op.what === 'formats') return { ranges: [], message: refused };
      for (const r of op.what === 'formats' ? [] : op.ranges) {
        for (let c = r.c0; c <= Math.min(r.c1, grid.cols - 1); c++) {
          const column = grid.columns[c];
          if (!column) continue;
          const cells: [number, number][] = [];
          column.forEach(r.r0, Math.min(r.r1 + 1, MAX_ROWS), (row, _kind, _value, style) => cells.push([row, style]));
          for (const [row, style] of cells) sheet.setEmpty(row, c, style);
          column.setFormulas(r.r0, Math.min(r.r1, MAX_ROWS - 1), null);
        }
        if (op.what === 'all') sheet.merges = sheet.merges.filter((m) => !(m.r0 >= r.r0 && m.r1 <= r.r1 && m.c0 >= r.c0 && m.c1 <= r.c1));
      }
      grid.measure();
      return { ranges: op.ranges, ...(refused && { message: refused }) };
    }
    case 'format':
      return formatCells(book, sheet, op.ranges, op.change);
    case 'replace':
      return replaceText(book, sheet, op);
    case 'sort':
      return sortRows(book, sheet, op);
    case 'autoFilter':
      return setAutoFilter(book, index, sheet, op.range);
    case 'filter': {
      const table = op.table ? sheet.tables.find((t) => t.displayName === op.table) : undefined;
      const filter = op.table ? table && tableFilter(table) : sheet.autoFilter;
      if (!filter) return { ranges: [] };
      const offset = op.col - filter.range.c0;
      const columns = filter.columns.filter((c) => c.col !== offset);
      if (op.values !== null) columns.push({ col: offset, values: op.values, blanks: op.blanks });
      columns.sort((a, b) => a.col - b.col);
      if (table) sheet.tables = sheet.tables.map((t) => (t === table ? { ...t, filterColumns: columns } : t));
      else sheet.autoFilter = { range: filter.range, columns };
      applyFilter(book, sheet, { range: filter.range, columns });
      return { ranges: [everything()] };
    }
    case 'createTable':
      return createTable(book, sheet, op.range);
    case 'insertPivot': {
      const r = op.range;
      const block = r.r0 === r.r1 && r.c0 === r.c1 ? currentRegion(sheet.grid, r.r0, r.c0) : r;
      if (block.r1 <= block.r0) return { ranges: [], message: 'pivotNoData' };
      const names = Array.from({ length: block.c1 - block.c0 + 1 }, (_, i) => {
        const v = gridValue(book, index, block.r0, block.c0 + i);
        return typeof v === 'string' || typeof v === 'number' ? String(v) : `Column${i + 1}`;
      });
      // A new sheet before this one, the pivot at A3 (a row for each filter above it, and a blank row).
      const at = book.sheets.indexOf(sheet);
      const added = addSheet(book, at, nextSheetName(book));
      if (added.message) return added;
      const target = book.sheets[at] as Worksheet;
      const top = Math.max(2, op.choice.filters.length + 1);
      const taken = new Set(book.sheets.flatMap((s) => (isWorksheet(s) ? s.pivots.map((p) => p.name.toLowerCase()) : [])));
      let n = 1;
      while (taken.has(`pivottable${n}`)) n++;
      const made = applyChoice(newPivot(sheet.name, block, names, `PivotTable${n}`, { r0: top, c0: 0, r1: top, c1: 0 }), op.choice);
      target.pivots = [made];
      const done = refreshPivot(book, target, 0);
      if (done.message) {
        // Not laid out: the sheet goes again.
        book.sheets.splice(at, 1);
        book.source?.parts.splice(at, 1);
        return { ranges: [], message: done.message };
      }
      return { ranges: [everything()] };
    }
    case 'pivotFields':
    case 'pivotField': {
      const before = sheet.pivots;
      const p = before[op.index];
      if (!p) return { ranges: [] };
      const next = op.kind === 'pivotFields' ? applyChoice(p, op.choice) : setPivotField(p, op.field, op);
      sheet.pivots = before.map((x, i) => (i === op.index ? next : x));
      const done = refreshPivot(book, sheet, op.index);
      if (done.message) {
        sheet.pivots = before;
        return { ranges: [], message: done.message };
      }
      return { ranges: done.range ? [done.range] : [], pivots: done.range ? [done.range] : [] };
    }
    case 'refreshPivots': {
      const ranges: CellRange[] = [];
      let message: string | undefined;
      for (let i = 0; i < sheet.pivots.length; i++) {
        const done = refreshPivot(book, sheet, i);
        if (done.range) ranges.push(done.range);
        message ??= done.message;
      }
      if (!sheet.pivots.length) message = 'noPivots';
      return { ranges, pivots: [...ranges], ...(message && { message }) };
    }
    case 'insertSparklines': {
      const r = op.range;
      if (r.c1 + 1 >= MAX_COLUMNS || r.r1 - r.r0 > 10000) return { ranges: [] };
      const sheetName = quoteSheet(sheet.name);
      // Cells that will hold one lose any they had (a cell has one sparkline).
      const at = r.c1 + 1;
      const sparklines = Array.from({ length: r.r1 - r.r0 + 1 }, (_, i) => ({ row: r.r0 + i, col: at, ref: `${sheetName}!${rangeName({ r0: r.r0 + i, c0: r.c0, r1: r.r0 + i, c1: r.c1 })}` }));
      const taken = new Set(sparklines.map((s) => `${s.row}:${s.col}`));
      sheet.sparklines = [...sheet.sparklines.map((g) => ({ ...g, sparklines: g.sparklines.filter((s) => !taken.has(`${s.row}:${s.col}`)) })).filter((g) => g.sparklines.length), newSparklineGroup(op.sparkline, sparklines)];
      return { ranges: [{ r0: r.r0, c0: at, r1: r.r1, c1: at }] };
    }
    case 'clearSparklines': {
      const r = op.range;
      const inside = (s: { row: number; col: number }) => s.row >= r.r0 && s.row <= r.r1 && s.col >= r.c0 && s.col <= r.c1;
      sheet.sparklines = sheet.sparklines.map((g) => ({ ...g, sparklines: g.sparklines.filter((s) => !inside(s)) })).filter((g) => g.sparklines.length);
      return { ranges: [r] };
    }
    case 'insertChart': {
      const r = op.range;
      const block = r.r0 === r.r1 && r.c0 === r.c1 ? currentRegion(sheet.grid, r.r0, r.c0) : r;
      const made = newChart(book, sheet, block, op.chart);
      if (!made) return { ranges: [], message: 'noChartData' };
      sheet.charts = [...sheet.charts, made];
      return { ranges: [] };
    }
    case 'chart': {
      const c = sheet.charts[op.index];
      if (!c) return { ranges: [] };
      const { change } = op;
      if (change.remove) {
        sheet.charts = sheet.charts.filter((_, i) => i !== op.index);
        return { ranges: [] };
      }
      let next = change.kind ? changeKind(c, change.kind) : c;
      const chart = { ...next.chart };
      if (change.title !== undefined) chart.title = change.title;
      if (change.legend !== undefined) chart.legend = change.legend;
      if (change.data) {
        const groups = withData(chart, change.data, sheet.name);
        if (!groups) return { ranges: [], message: 'badChartData' };
        chart.groups = groups;
      }
      next = { ...next, chart, anchor: change.anchor ?? next.anchor };
      sheet.charts = sheet.charts.map((x, i) => (i === op.index ? next : x));
      return { ranges: [] };
    }
    case 'pageSetup':
      sheet.pageSetup = op.setup;
      book.names = setPrintNames(book.names, index, quoteSheet(sheet.name), op.area, op.titleRows, op.titleCols);
      book.dirty = true;
      return { ranges: [] };
    case 'printArea': {
      const names = printNames(book.names, index);
      book.names = setPrintNames(book.names, index, quoteSheet(sheet.name), op.range, names.titleRows, names.titleCols);
      book.dirty = true;
      return { ranges: [] };
    }
    case 'pageBreak': {
      const s = sheet.pageSetup;
      const rows = new Set(s.rowBreaks);
      const cols = new Set(s.colBreaks);
      if (op.action === 'reset') {
        rows.clear();
        cols.clear();
      } else if (op.action === 'insert') {
        // Excel's: above the row and left of the column; at the top row or first column, only the other.
        if (op.row > 0) rows.add(op.row);
        if (op.col > 0) cols.add(op.col);
      } else {
        rows.delete(op.row);
        cols.delete(op.col);
      }
      sheet.pageSetup = { ...s, rowBreaks: [...rows].sort((a, b) => a - b), colBreaks: [...cols].sort((a, b) => a - b) };
      return { ranges: [] };
    }
    case 'addLive':
      if (!addSheetLive(book, index, op.row, op.col, op.source, op.by)) return { ranges: [], message: 'liveInside' };
      return { ranges: [{ r0: op.row, c0: op.col, r1: op.row, c1: op.col }] };
    case 'stopLive':
      removeSheetLive(book, index, op.row, op.col);
      return { ranges: [] };
    case 'solverModel':
      book.names = writeSolverModel(book.names, index, quoteSheet(sheet.name), op.model);
      book.dirty = true;
      return { ranges: [] };
    case 'setCells':
      for (const [row, col, value] of op.cells) {
        grid.column(col).setFormula(row, null);
        const parsed = parseInput(String(value), book.date1904);
        if (parsed.kind !== 'formula') setValue(book, sheet, row, col, parsed);
      }
      return { ranges: op.cells.map(([r, c]) => ({ r0: r, c0: c, r1: r, c1: c })) };
    case 'scenarios':
      sheet.scenarios = op.scenarios && op.scenarios.list.length ? op.scenarios : null;
      return { ranges: [] };
    case 'showScenario': {
      const s = sheet.scenarios;
      const scenario = s?.list[op.index];
      if (!s || !scenario) return { ranges: [] };
      // Each value as if typed into its cell (a number keeps the cell's format; a formula there gives way to it).
      for (const i of scenario.inputs) {
        grid.column(i.col).setFormula(i.row, null);
        const parsed = parseInput(i.value, book.date1904);
        if (parsed.kind === 'formula') continue;
        setValue(book, sheet, i.row, i.col, parsed);
      }
      sheet.scenarios = { ...s, current: op.index, show: op.index };
      return { ranges: scenario.inputs.map((i) => ({ r0: i.row, c0: i.col, r1: i.row, c1: i.col })) };
    }
    case 'scenarioSummary': {
      sheet.scenarios = sheet.scenarios && { ...sheet.scenarios, results: op.results };
      let name = op.name;
      for (let n = 2; sheetNameProblem(book, name); n++) name = `${op.name} ${n}`;
      const at = book.sheets.indexOf(sheet);
      const added = addSheet(book, at, name);
      if (added.message) return added;
      const summary = book.sheets[at] as Worksheet;
      op.rows.forEach((cells, r) =>
        cells.forEach((v, c) => {
          if (v === null || v === undefined) return;
          if (typeof v === 'number') summary.grid.set(r, c, Kind.Number, v, 0);
          else if (typeof v === 'boolean') summary.grid.set(r, c, Kind.Boolean, v ? 1 : 0, 0);
          else summary.grid.set(r, c, Kind.String, book.strings.add(v), 0);
        }),
      );
      return added;
    }
    case 'dataTable': {
      const r = op.range;
      const results = { r0: r.r0 + 1, c0: r.c0 + 1, r1: r.r1, c1: r.c1 };
      const inside = (c: { row: number; col: number } | null) => !!c && c.row >= r.r0 && c.row <= r.r1 && c.col >= r.c0 && c.col <= r.c1;
      if (r.r1 <= r.r0 || r.c1 <= r.c0 || (!op.rowInput && !op.colInput)) return { ranges: [], message: 'dataTableShape' };
      if (inside(op.rowInput) || inside(op.colInput)) return { ranges: [], message: 'dataTableInput' };
      // The results lose what they held (their values are worked out after the edit); the first holds the table.
      for (let col = results.c0; col <= results.c1; col++) {
        const column = sheet.grid.column(col);
        column.setFormulas(results.r0, results.r1, null);
        for (let row = results.r0; row <= results.r1; row++) sheet.grid.set(row, col, Kind.Number, 0, sheet.styleAt(row, col));
      }
      sheet.grid.column(results.c0).setFormula(results.r0, dataTableRun({ range: results, rowInput: op.rowInput, colInput: op.colInput }));
      return { ranges: [results] };
    }
    case 'protect':
      if (op.on) sheet.protection = protect(op.password);
      else if (sheet.protection && !passwordOpens(sheet.protection, op.password)) return { ranges: [], message: 'wrongPassword' };
      else sheet.protection = null;
      return { ranges: [] };
    case 'note':
      return noteEdit(sheet, op);
    case 'drawings':
      for (const m of op.media ?? []) book.media.set(m.name, new Uint8Array(m.bytes));
      sheet.drawings = applyDrawingEdits(sheet.rowSizes, sheet.colSizes, sheet.drawings, op.edits);
      sheet.drawingsChanged = true;
      return { ranges: [] };
    case 'link': {
      // A link looks like one (Excel's Hyperlink style: blue, underlined). First, as it may be refused.
      if (op.link) {
        const { message } = formatCells(book, sheet, [op.range], { color: 0x0563c1, underline: true });
        if (message) return { ranges: [], message };
      }
      sheet.links = setLink(sheet.links, op.range, op.link);
      if (op.link && op.text !== undefined) {
        const parsed = parseInput(op.text, book.date1904);
        setValue(book, sheet, op.range.r0, op.range.c0, parsed.kind === 'formula' ? { kind: Kind.String, text: op.text } : parsed);
      }
      // Taken away, the cells that still look like a link lose that look, and those given a look of their own since keep it.
      if (!op.link) {
        const linkLike: CellRange[] = [];
        for (let r = op.range.r0; r <= Math.min(op.range.r1, op.range.r0 + 4096); r++)
          for (let c = op.range.c0; c <= Math.min(op.range.c1, op.range.c0 + 256); c++) {
            const seen = look(book.styles, book.theme, grid.columns[c]?.style(r) ?? 0);
            if (seen.color === 0x0563c1 && seen.underline) linkLike.push({ r0: r, c0: c, r1: r, c1: c });
          }
        if (linkLike.length) formatCells(book, sheet, linkLike, { color: null, underline: false });
      }
      grid.measure();
      return { ranges: [op.range] };
    }
    case 'group':
    case 'collapse':
    case 'outlineLevel':
      outlineEdit(sheet, op);
      return { ranges: [everything()] };
    case 'pasteCells': {
      const t = pasteTarget(op.source, op.at, op.transpose);
      if ((t.r1 - t.r0 + 1) * (t.c1 - t.c0 + 1) > MAX_FILL) return { ranges: [], message: 'too many cells' };
      const filled = pasteCells(book, op.from, op.source, sheet, op.at, op.what, op.transpose);
      grid.measure();
      return filled ? { ranges: [filled], select: filled } : { ranges: [] };
    }
    case 'moveCells': {
      if ((op.source.r1 - op.source.r0 + 1) * (op.source.c1 - op.source.c0 + 1) > MAX_FILL) return { ranges: [], message: 'too many cells' };
      const moved = moveCells(book, op.from, op.source, index, op.at);
      if (!moved || 'message' in moved) return { ranges: [], ...(moved && { message: moved.message }) };
      const { filled, source } = moved;
      if (op.from !== index) return { ranges: [filled], select: { ...filled }, cutFrom: { sheet: op.from, range: source } };
      return { ranges: [filled, source], select: { ...filled } };
    }
    case 'fill': {
      const t = op.target;
      if ((t.r1 - t.r0 + 1) * (t.c1 - t.c0 + 1) > MAX_FILL) return { ranges: [], message: 'too many cells' };
      fillRange(book, sheet, op.source, t);
      return { ranges: [{ ...t }], select: { ...t } };
    }
    case 'insertRows':
      moveReferences(book, { sheet: index, axis: 'row', at: op.at, n: op.count }, () => insertRows(book, sheet, op.at, op.count));
      fillCalculated(sheet, op.at, op.count);
      return { ranges: [{ r0: op.at, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLUMNS - 1 }], info: undefined };
    case 'deleteRows':
      moveReferences(book, { sheet: index, axis: 'row', at: op.at, n: -op.count }, () => deleteRows(sheet, op.at, op.count));
      return { ranges: [{ r0: op.at, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLUMNS - 1 }] };
    case 'insertColumns':
      moveReferences(book, { sheet: index, axis: 'col', at: op.at, n: op.count }, () => insertColumns(sheet, op.at, op.count));
      return { ranges: [{ r0: 0, c0: op.at, r1: MAX_ROWS - 1, c1: MAX_COLUMNS - 1 }] };
    case 'deleteColumns':
      moveReferences(book, { sheet: index, axis: 'col', at: op.at, n: -op.count }, () => deleteColumns(sheet, op.at, op.count));
      return { ranges: [{ r0: 0, c0: op.at, r1: MAX_ROWS - 1, c1: MAX_COLUMNS - 1 }] };
    case 'rowHeight':
      for (const r of op.rows) sheet.rowSizes.set(r, op.size);
      return { ranges: [everything()] };
    case 'columnWidth':
      for (const c of op.cols) sheet.colSizes.set(c, op.size, op.fit);
      return { ranges: [everything()] };
    case 'hideRows':
      for (const r of op.rows) sheet.rowSizes.setHidden(r, op.hidden);
      return { ranges: [everything()] };
    case 'hideColumns':
      for (const c of op.cols) sheet.colSizes.setHidden(c, op.hidden);
      return { ranges: [everything()] };
    case 'freeze':
      sheet.pane = op.pane && (op.pane.rows || op.pane.cols) ? op.pane : null;
      return { ranges: [] };
    case 'merge': {
      const m = op.range;
      sheet.merges = sheet.merges.filter((x) => x.r1 < m.r0 || x.r0 > m.r1 || x.c1 < m.c0 || x.c0 > m.c1);
      if (m.r0 !== m.r1 || m.c0 !== m.c1) sheet.merges.push({ ...m });
      // Only the top-left cell keeps its value, as in Excel.
      for (let c = m.c0; c <= m.c1; c++) {
        const column = grid.columns[c];
        if (!column) continue;
        for (let r = m.r0; r <= m.r1; r++) {
          if (r === m.r0 && c === m.c0) continue;
          if (column.kind(r) !== Kind.Empty) sheet.setEmpty(r, c, column.style(r));
          if (column.formulaAt(r)) column.setFormula(r, null);
        }
      }
      return { ranges: [m] };
    }
    case 'unmerge':
      sheet.merges = sheet.merges.filter((x) => x.r1 < op.range.r0 || x.r0 > op.range.r1 || x.c1 < op.range.c0 || x.c0 > op.range.c1);
      return { ranges: [op.range] };
  }
}

/** Excel's sort order: numbers, then text (any case), then logicals, then errors; empty cells always last. */
function sortKey(book: Workbook, kind: Kind, value: number): [number, number | string] {
  switch (kind) {
    case Kind.Number:
      return [0, value];
    case Kind.String:
      return [1, book.strings.get(value).toLowerCase()];
    case Kind.Boolean:
      return [2, value];
    case Kind.Error:
      return [3, 0];
    default:
      return [4, 0];
  }
}

/** Sort: the rows of a range reordered by key columns; formulas move with their rows, their relative references as if copied. */
function sortRows(book: Workbook, sheet: Worksheet, op: Extract<EditOp, { kind: 'sort' }>): Changed {
  const grid = sheet.grid;
  const r = sortRegion(grid, op.range);
  if ((r.r1 - r.r0 + 1) * (r.c1 - r.c0 + 1) > MAX_FILL) return { ranges: [], message: 'too many cells' };
  // A header: the first row is all text where the row under it is not, or its look differs (bold) from the row under it.
  const header =
    op.header ??
    (r.r1 > r.r0 &&
      Array.from({ length: r.c1 - r.c0 + 1 }, (_, i) => r.c0 + i).every((c) => {
        const column = grid.columns[c];
        const k = column?.kind(r.r0) ?? Kind.Empty;
        return k === Kind.String || k === Kind.Empty;
      }) &&
      Array.from({ length: r.c1 - r.c0 + 1 }, (_, i) => r.c0 + i).some((c) => {
        const column = grid.columns[c];
        return (column?.kind(r.r0 + 1) ?? Kind.Empty) !== Kind.String || column?.style(r.r0) !== column?.style(r.r0 + 1);
      }));
  const first = header ? r.r0 + 1 : r.r0;
  if (first >= r.r1) return { ranges: [], select: r };
  const rows = Array.from({ length: r.r1 - first + 1 }, (_, i) => first + i);
  const keyCols = op.keys.filter((k) => k.col >= r.c0 && k.col <= r.c1);
  const keys = new Map(rows.map((row) => [row, keyCols.map((k) => sortKey(book, grid.columns[k.col]?.kind(row) ?? Kind.Empty, grid.columns[k.col]?.value(row) ?? 0))]));
  const order = rows.slice().sort((a, b) => {
    const ka = keys.get(a)!;
    const kb = keys.get(b)!;
    for (let i = 0; i < keyCols.length; i++) {
      const [ra, va] = ka[i];
      const [rb, vb] = kb[i];
      // Empty cells stay last either way.
      if (ra === 4 || rb === 4) {
        if (ra !== rb) return ra === 4 ? 1 : -1;
        continue;
      }
      const c = ra !== rb ? ra - rb : va < vb ? -1 : va > vb ? 1 : 0;
      if (c) return keyCols[i].descending ? -c : c;
    }
    return a - b;
  });
  // What arrays fill goes with none of the rows: each fills its cells again from where its formula comes to be.
  const filled = new Set<number>();
  for (const f of spillsIn(sheet, everything())) {
    for (let row = Math.max(f.r0, first); row <= Math.min(f.r1, r.r1); row++) for (let c = Math.max(f.c0, r.c0); c <= Math.min(f.c1, r.c1); c++) if (row !== f.r0 || c !== f.c0) filled.add(cellKey(row, c));
  }
  for (let c = r.c0; c <= r.c1; c++) {
    const column = grid.columns[c];
    if (!column) continue;
    const cells = rows.map((row) => {
      if (filled.has(cellKey(row, c))) return { kind: Kind.Empty, value: 0, style: sheet.styleAt(row, c), formula: null };
      const run = column.formulaAt(row);
      return { kind: column.kind(row), value: column.value(row), style: sheet.styleAt(row, c), formula: run ? { run, text: row === run.originRow && c === run.originCol ? run.text : shiftFormula(run.text, row - run.originRow, c - run.originCol) } : null };
    });
    const byRow = new Map(rows.map((row, i) => [row, cells[i]]));
    const kept = column.formulas.filter((f) => f.last < first || f.first > r.r1);
    const cut = column.formulas.filter((f) => !(f.last < first || f.first > r.r1));
    // Runs that reach outside the range keep their cells outside it.
    for (const f of cut) {
      if (f.first < first) kept.push({ ...f, last: first - 1 });
      if (f.last > r.r1) kept.push({ ...f, first: r.r1 + 1 });
    }
    order.forEach((source, i) => {
      const target = rows[i];
      const cell = byRow.get(source)!;
      if (cell.kind === Kind.Empty) sheet.setEmpty(target, c, cell.style);
      else column.set(target, cell.kind, cell.value, cell.style);
      if (cell.formula) {
        const { run, text } = cell.formula;
        kept.push({ ...run, text: shiftFormula(text, target - source, 0), first: target, last: target, originRow: target, originCol: c, kind: run.kind === 'shared' || run.dynamic ? 'normal' : run.kind, shared: -1, ...(run.dynamic && { ref: undefined }) });
      }
    });
    column.formulas = kept.sort((a, b) => a.first - b.first);
  }
  return { ranges: [r], select: r };
}

/** Rows inserted into tables' data get their calculated columns' formulas (rebased from the first data row). */
function fillCalculated(sheet: Worksheet, at: number, count: number): void {
  for (const table of sheet.tables) {
    const [d0, d1] = dataRows(table);
    if (at <= d0 || at + count - 1 > d1) continue;
    for (let i = 0; i < table.columns.length; i++) {
      const formula = calculatedFormula(table, i);
      if (!formula) continue;
      const c = table.range.c0 + i;
      const column = sheet.grid.column(c);
      column.setFormulas(at, at + count - 1, { text: shiftFormula(formula, at - d0, 0), originRow: at, originCol: c, kind: count > 1 ? 'shared' : 'normal', shared: -1, dynamic: true });
      for (let r = at; r < at + count; r++) sheet.grid.set(r, c, Kind.Blank, 0, sheet.styleAt(r, c));
    }
  }
}

/** Whether a cell is in a table (a formula typed there may become its column's: `calculatedColumn`, which the edit itself changes). */
const inTable = (sheet: Worksheet, at: CellRange): boolean => sheet.tables.some((t) => at.r0 >= t.range.r0 && at.r0 <= t.range.r1 && at.c0 >= t.range.c0 && at.c0 <= t.range.c1);

/**
 * A table's calculated column: the data rows of a formula typed into one cell of a table column that holds nothing else
 * (Excel then fills the column with it), or null.
 */
function calculatedColumn(sheet: Worksheet, at: CellRange): CellRange | null {
  if (at.r0 !== at.r1 || at.c0 !== at.c1) return null;
  const table = sheet.tables.find((t) => at.r0 >= t.range.r0 && at.r0 <= t.range.r1 && at.c0 >= t.range.c0 && at.c0 <= t.range.c1);
  if (!table) return null;
  const [d0, d1] = dataRows(table);
  if (at.r0 < d0 || at.r0 > d1 || d1 <= d0) return null;
  const column = sheet.grid.columns[at.c0];
  for (let r = d0; r <= d1; r++) {
    if (r === at.r0 || !column) continue;
    const kind = column.kind(r);
    if ((kind !== Kind.Empty && kind !== Kind.Blank) || column.formulaAt(r)) return null;
  }
  return { r0: d0, c0: at.c0, r1: d1, c1: at.c0 };
}

/** A cell's note made, given new text, or taken away. */
function noteEdit(sheet: Worksheet, op: Extract<EditOp, { kind: 'note' }>): Changed {
  const at = sheet.notes.findIndex((n) => n.row === op.row && n.col === op.col);
  const cell = { r0: op.row, c0: op.col, r1: op.row, c1: op.col };
  if (op.text === null) {
    if (at < 0) return { ranges: [] };
    sheet.notes = sheet.notes.filter((_, i) => i !== at);
  } else if (at < 0) {
    sheet.notes = [...sheet.notes, newNote(op.row, op.col, op.author, op.text)];
  } else {
    const text = op.text;
    sheet.notes = sheet.notes.map((n, i) => (i === at ? withText(n, text) : n));
  }
  return { ranges: [cell] };
}

/** Outline groups: levels changed, a group collapsed or expanded (its rows hidden or shown), or a level shown. */
function outlineEdit(sheet: Worksheet, op: Extract<EditOp, { kind: 'group' | 'collapse' | 'outlineLevel' }>): void {
  const rows = op.axis === 'row';
  const map = new Map(rows ? sheet.rowOutline : sheet.colOutline);
  const sizes = rows ? sheet.rowSizes : sheet.colSizes;
  const level = (i: number) => map.get(i)?.level ?? 0;
  const set = (i: number, value: { level: number; collapsed: boolean }) => (value.level || value.collapsed ? map.set(i, value) : map.delete(i));
  if (op.kind === 'group') {
    // Excel's outlines go seven deep.
    for (let i = op.from; i <= op.to; i++) set(i, { level: Math.max(0, Math.min(7, level(i) + op.by)), collapsed: map.get(i)?.collapsed ?? false });
    if (op.by < 0) for (let i = op.from; i <= op.to; i++) if (level(i) === 0) sizes.setHidden(i, false);
  } else if (op.kind === 'collapse') {
    let first = op.summary - 1;
    while (first > 0 && level(first - 1) >= op.level) first--;
    for (let i = first; i < op.summary; i++) {
      // Expanding shows the group's own rows; deeper groups that are collapsed stay so.
      if (op.collapse) sizes.setHidden(i, true);
      else if (level(i) === op.level || !hiddenByDeeper(map, i, op.level)) sizes.setHidden(i, false);
    }
    set(op.summary, { level: level(op.summary), collapsed: op.collapse });
  } else {
    // Level n shows what is above level n: deeper rows are hidden, and each summary whose group is hidden is collapsed.
    const all = [...map.keys()];
    for (const i of all) sizes.setHidden(i, level(i) >= op.level);
    const summaries = new Set(all.map((i) => i + 1).filter((s) => level(s) < level(s - 1)));
    for (const s of summaries) set(s, { level: level(s), collapsed: level(s) + 1 >= op.level });
  }
  // A collapsed mark belongs to a summary, after a deeper group: one left by an ungroup goes.
  for (const [i, o] of [...map]) if (o.collapsed && level(i - 1) <= o.level) set(i, { level: o.level, collapsed: false });
  if (rows) sheet.rowOutline = map;
  else sheet.colOutline = map;
}

/** Whether an index sits in a deeper group that is collapsed (it stays hidden when an outer group opens). */
function hiddenByDeeper(map: Map<number, { level: number; collapsed: boolean }>, i: number, outer: number): boolean {
  const own = map.get(i)?.level ?? 0;
  if (own <= outer) return false;
  // The summary after i's run at each deeper level.
  for (let l = outer + 1; l <= own; l++) {
    let s = i + 1;
    while ((map.get(s)?.level ?? 0) >= l) s++;
    if (map.get(s)?.collapsed) return true;
  }
  return false;
}

/** Sheet › Insert Table: a new table over a range; its header names are the first row's text (empty ones become Column1...). */
function createTable(book: Workbook, sheet: Worksheet, range: CellRange): Changed {
  const r = range.r0 === range.r1 && range.c0 === range.c1 ? currentRegion(sheet.grid, range.r0, range.c0) : range;
  if (sheet.tables.some((t) => t.range.r0 <= r.r1 && t.range.r1 >= r.r0 && t.range.c0 <= r.c1 && t.range.c1 >= r.c0)) return { ranges: [], message: 'tableOverlap' };
  if (sheet.autoFilter && sheet.autoFilter.range.r0 <= r.r1 && sheet.autoFilter.range.r1 >= r.r0 && sheet.autoFilter.range.c0 <= r.c1 && sheet.autoFilter.range.c1 >= r.c0) return { ranges: [], message: 'tableOverlap' };
  const all = book.sheets.flatMap((s) => (isWorksheet(s) ? s.tables : []));
  const taken = new Set([...all.map((t) => t.displayName.toLowerCase()), ...book.names.map((n) => n.name.toLowerCase())]);
  let n = 1;
  while (taken.has(`table${n}`)) n++;
  const id = Math.max(0, ...all.map((t) => +(t.xml.attrs.id ?? 0))) + 1;
  // Header names: as shown, unique; an empty header cell gets Column1, Column2... written in it.
  const names: string[] = [];
  for (let c = r.c0; c <= r.c1; c++) {
    const column = sheet.grid.columns[c];
    const kind = column?.kind(r.r0) ?? Kind.Empty;
    let name = kind === Kind.Empty || kind === Kind.Blank ? '' : displayText(book, kind, column!.value(r.r0), column!.style(r.r0)).text.trim();
    if (!name) {
      name = `Column${c - r.c0 + 1}`;
      sheet.grid.set(r.r0, c, Kind.String, book.strings.add(name), sheet.styleAt(r.r0, c));
    }
    let unique = name;
    for (let k = 2; names.some((x) => x.toLowerCase() === unique.toLowerCase()); k++) unique = `${name}${k}`;
    if (unique !== name) sheet.grid.set(r.r0, c, Kind.String, book.strings.add(unique), sheet.styleAt(r.r0, c));
    names.push(unique);
  }
  sheet.tables = [...sheet.tables, newTable(id, `Table${n}`, r, names)];
  return { ranges: [r], select: r };
}

/** Sheet › Filter on (over a range, or the block around a cell) or off (every row it hid is shown again). */
function setAutoFilter(book: Workbook, index: number, sheet: Worksheet, range: CellRange | null): Changed {
  const old = sheet.autoFilter;
  if (old) for (let row = old.range.r0 + 1; row <= old.range.r1; row++) sheet.rowSizes.setHidden(row, false);
  book.names = book.names.filter((n) => !(n.name === '_xlnm._FilterDatabase' && n.sheet === index));
  sheet.autoFilter = null;
  if (range) {
    const r = range.r0 === range.r1 && range.c0 === range.c1 ? currentRegion(sheet.grid, range.r0, range.c0) : range;
    sheet.autoFilter = { range: r, columns: [] };
    // Excel keeps a filter's range in a hidden name of the sheet.
    book.names.push({ name: '_xlnm._FilterDatabase', formula: `${quoteSheet(sheet.name)}!${absolute(r)}`, sheet: index, hidden: true });
  }
  book.dirty = true;
  return { ranges: [everything()] };
}

const absolute = (r: CellRange): string => `$${columnName(r.c0)}$${r.r0 + 1}:$${columnName(r.c1)}$${r.r1 + 1}`;

/** Edit › Replace: the text in each cell's contents as typed, replaced and entered again as if typed. */
function replaceText(book: Workbook, sheet: Worksheet, op: Extract<EditOp, { kind: 'replace' }>): Changed {
  if (!op.text) return { ranges: [], count: 0 };
  const grid = sheet.grid;
  const flags = op.matchCase ? 'g' : 'gi';
  const pattern = new RegExp(op.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
  const changes: { row: number; col: number; text: string }[] = [];
  const consider = (row: number, col: number) => {
    const column = grid.columns[col];
    if (!column) return;
    const kind = column.kind(row);
    if (kind === Kind.Empty || kind === Kind.Blank) return;
    const run = column.formulaAt(row);
    const text = run ? '=' + fromFileFormula(row === run.originRow && col === run.originCol ? run.text : shiftFormula(run.text, row - run.originRow, col - run.originCol)) : editText(book, kind, column.value(row), column.style(row));
    const same = op.matchCase ? text === op.text : text.toLowerCase() === op.text.toLowerCase();
    if (op.wholeCell ? !same : !pattern.test(text)) return;
    pattern.lastIndex = 0;
    changes.push({ row, col, text: op.wholeCell ? op.with : text.replace(pattern, () => op.with) });
  };
  if (op.cells) for (const { row, col } of op.cells) consider(row, col);
  else grid.columns.forEach((column, col) => column?.forEach(0, grid.rows, (row) => consider(row, col)));
  for (const { row, col, text } of changes) {
    const parsed = parseInput(text, book.date1904);
    if (parsed.kind === 'formula') {
      const column = grid.column(col);
      column.setFormula(row, { text: toFileFormula(parsed.text), originRow: row, originCol: col, kind: 'normal', shared: -1, dynamic: true });
      grid.set(row, col, Kind.Blank, 0, column.style(row));
    } else setValue(book, sheet, row, col, parsed);
  }
  return { ranges: changes.map(({ row, col }) => ({ r0: row, c0: col, r1: row, c1: col })), count: changes.length };
}

const cellsIn = (r: CellRange): number => (r.r1 - r.r0 + 1) * (r.c1 - r.c0 + 1);

const isWhole = (r: CellRange): boolean => (r.r0 === 0 && r.r1 >= MAX_ROWS - 1) || (r.c0 === 0 && r.c1 >= MAX_COLUMNS - 1);

/** Whether a format would go on too many cells one by one (whole rows and columns do not). */
const tooMany = (ranges: CellRange[]): boolean => ranges.some((r) => !isWhole(r) && cellsIn(r) > MAX_FILL);

/**
 * Applies a style change to ranges of cells. A range of whole columns (or rows) changes the columns' (rows') own style and
 * the cells in them that hold something, as Excel does, rather than a million empty cells (`planEmpty`).
 */
function formatCells(book: Workbook, sheet: Worksheet, ranges: CellRange[], change: StyleChange): Changed {
  const grid = sheet.grid;
  const styles = book.styles;
  const cache = new Map<string, number>();
  const restyled: Restyled = (style, edges, value = null) => {
    // Most cells share a few styles: each (style, edges) pair is worked out once.
    const key = `${style}:${+edges.top}${+edges.bottom}${+edges.left}${+edges.right}:${change.decimals ? value : ''}`;
    let out = cache.get(key);
    if (out === undefined) cache.set(key, (out = restyle(styles, style, change, edges, value)));
    return out;
  };
  const refused: Changed = { ranges: [], message: 'too many cells' };
  if (!change.clear && tooMany(ranges)) return refused;
  // Refused at a later range, the earlier ones are taken back: all of a format is made, or none.
  const kept = ranges.length > 1 && !ofCells(ranges) ? { columns: Array.from(grid.columns, (c) => c?.snapshot()), extent: [grid.rows, grid.cols], rowStyles: sheet.rowStyles, colStyles: sheet.colStyles } : null;
  for (const r of ranges) {
    const edgesOf = (row: number, col: number): Edges => ({ top: row === r.r0, bottom: row === r.r1, left: col === r.c0, right: col === r.c1 });
    if (isWhole(r) || change.clear) {
      // Only the cells that hold something, and the empty ones their row's or column's style would leave wrong.
      const formatEmpty = planEmpty(sheet, r, !!change.border, restyled);
      if (!formatEmpty) {
        if (kept) {
          grid.columns.length = kept.columns.length;
          kept.columns.forEach((state, c) => (state ? grid.columns[c]!.restore(state) : (grid.columns[c] = undefined)));
          [grid.rows, grid.cols] = kept.extent;
          sheet.rowStyles = kept.rowStyles;
          sheet.colStyles = kept.colStyles;
        }
        return refused;
      }
      // The first and last columns may get an edge of an outline that the others don't.
      const inner: ChangedChunks = new Map();
      for (let c = r.c0; c <= Math.min(r.c1, grid.cols - 1); c++) {
        const done = c === r.c0 || c === r.c1 ? new Map() : inner;
        grid.columns[c]?.restyle(r.r0, Math.min(r.r1 + 1, MAX_ROWS), done, (row, kind, value, style) => restyled(style, edgesOf(row, c), kind === Kind.Number ? value : null));
      }
      formatEmpty();
      continue;
    }
    for (let c = r.c0; c <= r.c1; c++) {
      const column = grid.column(c);
      for (let row = r.r0; row <= r.r1; row++) {
        const kind = column.kind(row);
        const value = column.value(row);
        // An empty cell takes its row's or column's style before the change, as Excel does.
        const next = restyled(sheet.styleAt(row, c), edgesOf(row, c), kind === Kind.Number ? value : null);
        if (kind === Kind.Empty) sheet.setEmpty(row, c, next);
        else grid.set(row, c, kind, value, next);
      }
    }
  }
  return { ranges: ranges.map((r) => ({ ...r })) };
}

/** What a style becomes with the change being made, at these edges of the range. */
type Restyled = (style: number, edges: Edges, value?: number | null) => number;

/** Columns that look alike in every row before and after a format: the same style, and the same place in its range. */
interface ColumnClass extends Pick<Edges, 'left' | 'right'> {
  style: number;
  inside: boolean;
  cols: number[];
}

/** Rows that look alike, likewise. `rows` is null for the rows with no style of their own, too many to list. */
interface RowClass extends Pick<Edges, 'top' | 'bottom'> {
  own: number | undefined;
  inside: boolean;
  count: number;
  rows: number[] | null;
}

/** How a class of rows gets its look: a style of the row's own (or none), and the columns whose cells are held as they differ. */
interface RowPlan {
  style: number | undefined;
  held: [cols: number[], style: number][];
  cells: number;
}

/** Cells and row styles a format may take without looking for a way with fewer. */
const FEW = 100_000;

/** Cells cleared one by one, without looking for a better way. */
const FEW_CELLS = 10_000;

/**
 * The most cells a format may hold for their look. In memory they cost little (columns alike share them); a saved workbook
 * says each of them, and takes about 13 bytes for each once it is opened again.
 */
const MAX_HELD = 16_000_000;

/**
 * Changes the look of a range's empty cells: whole columns, whole rows, or (to clear them) any range. An empty cell looks like
 * its row, then its column, and a file has no way to say which was formatted last; so where that would show the wrong one,
 * the cell is held with its look, as Excel does. After it, every empty cell looks like the change made to what it looked
 * like before.
 *
 * The same look can be said in several ways: rows 2 to the last filled are a million rows with a style, or every column
 * with one and row 1 without. So the looks wanted are worked out first, for the few kinds of rows and columns there are, and
 * then said in a way that takes few cells. Returns what makes the change, having changed nothing yet; or null where even
 * the cheapest way holds more than `MAX_HELD` (half a million rows across a hundred columns, each with a format of its own).
 */
function planEmpty(sheet: Worksheet, r: CellRange, border: boolean, restyled: Restyled): (() => void) | null {
  const oldRows = sheet.rowStyles;
  const oldCols = sheet.colStyles;
  const wholeRows = r.c0 === 0 && r.c1 >= MAX_COLUMNS - 1;
  const wholeColumns = r.r0 === 0 && r.r1 >= MAX_ROWS - 1;
  const clearing = !wholeRows && !wholeColumns;
  // Nothing shows on empty cells, so there is nothing to clear; a few cells are simply cleared.
  if (clearing && !oldRows.size && !oldCols.size) return () => {};
  if (clearing && cellsIn(r) <= FEW_CELLS) {
    return () => {
      for (let c = r.c0; c <= r.c1; c++) for (let row = r.r0; row <= r.r1; row++) if ((sheet.grid.columns[c]?.kind(row) ?? Kind.Empty) === Kind.Empty) sheet.setEmpty(row, c, 0);
    };
  }

  // The kinds of columns and rows. An outline's edge along the sheet's own last row or column is left out: a cell there
  // would only make the sheet a million rows long.
  const columnClasses = new Map<string, ColumnClass>();
  for (let c = 0; c < MAX_COLUMNS; c++) {
    const inside = c >= r.c0 && c <= r.c1;
    const at = { style: oldCols.get(c) ?? 0, inside, left: border && c === r.c0, right: border && c === r.c1 && c < MAX_COLUMNS - 1 };
    const key = `${at.style},${+at.inside},${+at.left},${+at.right}`;
    const known = columnClasses.get(key);
    if (known) known.cols.push(c);
    else columnClasses.set(key, { ...at, cols: [c] });
  }
  const columns = [...columnClasses.values()];
  const rowClasses = new Map<string, RowClass>();
  const addRow = (row: number, own: number | undefined) => {
    const at = { own, inside: row >= r.r0 && row <= r.r1, top: border && row === r.r0, bottom: border && row === r.r1 && row < MAX_ROWS - 1 };
    const key = `${own},${+at.inside},${+at.top},${+at.bottom}`;
    const known = rowClasses.get(key);
    if (known) (known.rows!.push(row), known.count++);
    else rowClasses.set(key, { ...at, count: 1, rows: [row] });
  };
  for (const [row, own] of oldRows) addRow(row, own);
  const edgeRows = new Set(border ? [r.r0, r.r1].filter((row) => !oldRows.has(row)) : []);
  for (const row of edgeRows) addRow(row, undefined);
  let inside = r.r1 - r.r0 + 1;
  for (const k of rowClasses.values()) if (k.inside) inside -= k.count;
  const listed = [...rowClasses.values()].reduce((n, k) => n + k.count, 0);
  const plain = { own: undefined, top: false, bottom: false, rows: null };
  const unstyled: RowClass[] = [
    { ...plain, inside: true, count: inside },
    { ...plain, inside: false, count: MAX_ROWS - listed - inside },
  ];
  const rows = [...rowClasses.values(), ...unstyled.filter((k) => k.count > 0)];

  /** How a kind of row looks in each kind of column, after the change. */
  const looks = (k: RowClass): number[] =>
    columns.map((c) => {
      const before = k.own ?? c.style;
      return k.inside && c.inside ? restyled(before, { top: k.top, bottom: k.bottom, left: c.left, right: c.right }) : before;
    });
  const wanted = new Map(rows.map((k) => [k, looks(k)]));

  /** The cheapest way to give a kind of row its look over these column styles. `weight`: how many cells a row's own style is worth. */
  const planRow = (k: RowClass, over: number[], weight: number): RowPlan => {
    const want = wanted.get(k)!;
    const counts = new Map<number, number>();
    want.forEach((style, i) => counts.set(style, (counts.get(style) ?? 0) + columns[i].cols.length));
    // A row keeps the style it has when no other is shared by more of its cells.
    let most = k.own !== undefined && counts.has(k.own) ? k.own : want[0];
    for (const [style, n] of counts) if (n > counts.get(most)!) most = style;
    const plan = (style: number | undefined): RowPlan => {
      const held = want.flatMap((look, i): RowPlan['held'] => (look === (style ?? over[i]) ? [] : [[columns[i].cols, look]]));
      return { style, held, cells: held.reduce((n, [cols]) => n + cols.length, 0) };
    };
    const [none, own] = [plan(undefined), plan(most)];
    // A row formatted as a row says so, even where its columns say the same (a column inserted later is then in it too).
    if (own.cells === none.cells && !clearing && (k.own !== undefined || (k.inside && wholeRows && !wholeColumns))) return own;
    return own.cells + weight < none.cells ? own : none;
  };
  const planAll = (over: number[], weight: number) => {
    const plans = new Map(rows.map((k) => [k, planRow(k, over, weight)]));
    let cost = 0;
    for (const [k, p] of plans) cost += k.count * (p.cells + (p.style === undefined ? 0 : 1));
    return { over, plans, cost };
  };
  // The columns' styles: the columns formatted, or else what the most rows look like, the other rows then being the exceptions.
  const usual = looks({ ...plain, inside: wholeColumns, count: 0 });
  const largest = wanted.get(rows.reduce((a, b) => (b.count > a.count ? b : a)))!;
  let best = planAll(usual, 64);
  for (const weight of [64, 1]) {
    if (best.cost <= (weight === 64 ? FEW : MAX_FILL)) break;
    for (const over of [usual, largest]) {
      const other = planAll(over, weight);
      if (other.cost < best.cost) best = other;
    }
  }
  let held = 0;
  for (const [k, p] of best.plans) held += k.count * p.cells;
  if (held > MAX_HELD) return null;

  return () => {
    sheet.colStyles = new Map();
    best.over.forEach((style, i) => style && columns[i].cols.forEach((c) => sheet.colStyles.set(c, style)));
    sheet.rowStyles = new Map(oldRows);
    for (const [k, plan] of best.plans) {
      if (!k.rows && plan.style === undefined && !plan.held.length) continue;
      const list = k.rows ? Int32Array.from(k.rows).sort() : new Int32Array(k.count);
      if (!k.rows) {
        const [first, last] = k.inside ? [r.r0, r.r1] : [0, MAX_ROWS - 1];
        for (let row = first, i = 0; row <= last; row++) if ((k.inside || row < r.r0 || row > r.r1) && !oldRows.has(row) && !edgeRows.has(row)) list[i++] = row;
      }
      for (const row of list) {
        // A row's default style is kept only where it hides a column's.
        if (plan.style || (plan.style === 0 && sheet.colStyles.size)) sheet.rowStyles.set(row, plan.style);
        else sheet.rowStyles.delete(row);
      }
      for (const [cols, style] of plan.held) sheet.grid.hold(list, cols, style);
    }
  };
}

/** The style the most of a sheet's columns have. */
function commonStyle(colStyles: Map<number, number>): number {
  const counts = new Map<number, number>([[0, MAX_COLUMNS - colStyles.size]]);
  for (const style of colStyles.values()) counts.set(style, (counts.get(style) ?? 0) + 1);
  let common = 0;
  for (const [style, n] of counts) if (n > counts.get(common)!) common = style;
  return common;
}

/** Moves cells (`move`) and every reference to them, in formulas anywhere in the workbook and in defined names. */
function moveReferences(book: Workbook, change: Move, moveCells: () => void): void {
  const lists = moveFormulas(book, change);
  moveCells();
  for (const [column, runs] of lists) column.formulas = runs;
  moveNames(book, change);
  moveConditional(book, change);
  moveFilter(book, change);
  moveTables(book, change);
  moveValidations(book, change);
  moveNotes(book, change);
  moveLinks(book, change);
  const moved = book.sheets[change.sheet];
  if (isWorksheet(moved) && moved.drawings.length) {
    moved.drawings = moveDrawingAnchors(moved.drawings, change.axis, change.at, change.n);
    moved.drawingsChanged = true;
  }
  moveScenarioCells(book, change);
  moveCharts(book, change);
  moveSparklines(book, change);
}

/** The number format a formula gives a General cell, as Excel does: a date for TODAY and DATE, a date and time for NOW. */
export function formulaFormat(text: string): string | null {
  // Only the functions Excel formats itself: DATEVALUE, EDATE, EOMONTH and WORKDAY stay General there, showing the serial.
  const m = /^\s*(TODAY|NOW|DATE|TIME)\s*\(/i.exec(text.replace(/^=/, ''));
  if (!m) return null;
  const name = m[1].toUpperCase();
  return name === 'NOW' ? 'm/d/yyyy h:mm' : name === 'TIME' ? 'h:mm AM/PM' : 'm/d/yyyy';
}

/** A General style given a number format (any other format is kept). */
function impliedStyle(book: Workbook, style: number, format: string): number {
  return book.styles.format(style)?.numFmt === 0 ? book.styles.internFormat({ ...book.styles.format(style), numFmt: book.styles.formatId(format) }) : style;
}

/** Puts a value typed or pasted into a cell, giving a General cell the format the typing implied. */
/** `formats`: styles with a typed value's number format, by the style and format, kept across the cells of one edit. */
function setValue(book: Workbook, sheet: Worksheet, r: number, c: number, parsed: Exclude<ReturnType<typeof parseInput>, { kind: 'formula' }>, formats?: Map<string, number>): void {
  const grid = sheet.grid;
  const column = grid.column(c);
  if (column.formulaAt(r)) column.setFormula(r, null);
  let style = sheet.styleAt(r, c);
  switch (parsed.kind) {
    case Kind.Empty:
      sheet.setEmpty(r, c, style);
      return;
    case Kind.Number:
      if (parsed.format) {
        const key = `${style}\u0000${parsed.format}`;
        const known = formats?.get(key);
        if (known !== undefined) style = known;
        else {
          if (book.styles.format(style)?.numFmt === 0) style = book.styles.internFormat({ ...book.styles.format(style), numFmt: book.styles.formatId(parsed.format) });
          formats?.set(key, style);
        }
      }
      grid.set(r, c, Kind.Number, parsed.value, style);
      return;
    case Kind.String:
      grid.set(r, c, Kind.String, book.strings.add(parsed.text), style);
      return;
    case Kind.Boolean:
    case Kind.Error:
      grid.set(r, c, parsed.kind, parsed.value, style);
  }
}

/**
 * A per-row (or per-column) map after an insert (`n` > 0) or delete (`n` < 0) at `at`: entries after it move, deleted ones go.
 * `index` gives an entry's row or column from its key, `move` the key moved by `d`.
 */
function shiftKeys<T>(map: Map<number, T>, at: number, n: number, limit: number, index: (k: number) => number = (k) => k, move: (k: number, d: number) => number = (k, d) => k + d): Map<number, T> {
  const out = new Map<number, T>();
  for (const [k, v] of map) {
    const i = index(k);
    if (i < at) out.set(k, v);
    else if (n < 0 && i < at - n) continue;
    else if (i + n < limit) out.set(move(k, n), v);
  }
  return out;
}

/** Column styles after an insert or delete. When every column has one (the whole sheet formatted, or rows down to its end), the
 * new columns have what most have. */
function shiftColumnStyles(colStyles: Map<number, number>, at: number, n: number): Map<number, number> {
  const out = shiftKeys(colStyles, at, n, MAX_COLUMNS);
  if (colStyles.size === MAX_COLUMNS) {
    const common = commonStyle(colStyles);
    for (let c = 0; c < MAX_COLUMNS; c++) if (!out.has(c)) out.set(c, common);
  }
  return out;
}

/**
 * New rows next to one that has less of a look than every column has (the header above rows filled to the sheet's end, whose
 * fill the columns then hold: `planEmpty`) look like that row, not like the rows below it.
 */
function plainRows(book: Workbook, sheet: Worksheet, at: number, n: number): void {
  const beside = at > 0 ? at - 1 : at + n;
  const own = sheet.rowStyles.get(beside);
  if (own === undefined || sheet.colStyles.size < MAX_COLUMNS) return;
  const less = (style: number, than: number): boolean => {
    const [a, b] = [book.styles.format(style), book.styles.format(than)];
    const part = (x: unknown, y: unknown) => !x || JSON.stringify(x) === JSON.stringify(y);
    return style !== than && part(a.numFmt, b.numFmt) && part(a.font, b.font) && part(a.fill, b.fill) && part(a.border, b.border) && part(a.alignment, b.alignment) && part(a.protection, b.protection);
  };
  if (!less(own, commonStyle(sheet.colStyles))) return;
  for (let row = at; row < at + n; row++) sheet.rowStyles.set(row, own);
  for (let c = 0; c < sheet.grid.cols; c++) {
    const style = sheet.styleAt(beside, c);
    if (style !== own && less(style, sheet.colStyles.get(c) ?? 0)) for (let row = at; row < at + n; row++) sheet.setEmpty(row, c, style);
  }
}

function insertRows(book: Workbook, sheet: Worksheet, at: number, n: number): void {
  sheet.grid.insertRows(at, n);
  sheet.rowSizes.insert(at, n);
  sheet.rowStyles = shiftKeys(sheet.rowStyles, at, n, MAX_ROWS);
  plainRows(book, sheet, at, n);
  sheet.rowOutline = shiftKeys(sheet.rowOutline, at, n, MAX_ROWS);
  sheet.rowAttrs = shiftKeys(sheet.rowAttrs, at, n, MAX_ROWS);
  sheet.cellAttrs = shiftKeys(sheet.cellAttrs, at, n, MAX_ROWS, keyRow, (k, d) => cellKey(keyRow(k) + d, keyCol(k)));
  sheet.merges = sheet.merges.flatMap((m) => (m.r1 < at ? [m] : m.r0 >= at ? [{ ...m, r0: m.r0 + n, r1: m.r1 + n }] : [{ ...m, r1: m.r1 + n }])).filter((m) => m.r1 < MAX_ROWS);
}

function deleteRows(sheet: Worksheet, at: number, n: number): void {
  sheet.grid.deleteRows(at, n);
  sheet.rowSizes.remove(at, n);
  sheet.rowStyles = shiftKeys(sheet.rowStyles, at, -n, MAX_ROWS);
  sheet.rowOutline = shiftKeys(sheet.rowOutline, at, -n, MAX_ROWS);
  sheet.rowAttrs = shiftKeys(sheet.rowAttrs, at, -n, MAX_ROWS);
  sheet.cellAttrs = shiftKeys(sheet.cellAttrs, at, -n, MAX_ROWS, keyRow, (k, d) => cellKey(keyRow(k) + d, keyCol(k)));
  sheet.merges = sheet.merges.flatMap((m) => {
    const r0 = m.r0 < at ? m.r0 : Math.max(at, m.r0 - n);
    const r1 = m.r1 < at ? m.r1 : m.r1 < at + n ? at - 1 : m.r1 - n;
    return r1 < r0 || (r0 === r1 && m.c0 === m.c1) ? [] : [{ ...m, r0, r1 }];
  });
}

function insertColumns(sheet: Worksheet, at: number, n: number): void {
  sheet.grid.insertColumns(at, n);
  moveFormulaOrigins(sheet.grid, at, n);
  sheet.colSizes.insert(at, n);
  sheet.colStyles = shiftColumnStyles(sheet.colStyles, at, n);
  sheet.colOutline = shiftKeys(sheet.colOutline, at, n, MAX_COLUMNS);
  sheet.cellAttrs = shiftKeys(sheet.cellAttrs, at, n, MAX_COLUMNS, keyCol, (k, d) => cellKey(keyRow(k), keyCol(k) + d));
  sheet.merges = sheet.merges.flatMap((m) => (m.c1 < at ? [m] : m.c0 >= at ? [{ ...m, c0: m.c0 + n, c1: m.c1 + n }] : [{ ...m, c1: m.c1 + n }])).filter((m) => m.c1 < MAX_COLUMNS);
}

function deleteColumns(sheet: Worksheet, at: number, n: number): void {
  sheet.grid.deleteColumns(at, n);
  moveFormulaOrigins(sheet.grid, at + n, -n);
  sheet.colSizes.remove(at, n);
  sheet.colStyles = shiftColumnStyles(sheet.colStyles, at, -n);
  sheet.colOutline = shiftKeys(sheet.colOutline, at, -n, MAX_COLUMNS);
  sheet.cellAttrs = shiftKeys(sheet.cellAttrs, at, -n, MAX_COLUMNS, keyCol, (k, d) => cellKey(keyRow(k), keyCol(k) + d));
  sheet.merges = sheet.merges.flatMap((m) => {
    const c0 = m.c0 < at ? m.c0 : Math.max(at, m.c0 - n);
    const c1 = m.c1 < at ? m.c1 : m.c1 < at + n ? at - 1 : m.c1 - n;
    return c1 < c0 || (c0 === c1 && m.r0 === m.r1) ? [] : [{ ...m, c0, c1 }];
  });
}

/** Formula runs whose first cell's column moved keep pointing at it. */
function moveFormulaOrigins(grid: Grid, from: number, n: number): void {
  for (const column of grid.columns) if (column?.formulas.some((run) => run.originCol >= from)) column.formulas = column.formulas.map((run) => (run.originCol >= from ? { ...run, originCol: run.originCol + n } : run));
}

// --- Sheets ---

/** Excel's rules for a sheet name: 1 to 31 characters, none of : \ / ? * [ ], not starting or ending with ', and unique. */
export function sheetNameProblem(book: Workbook, name: string, except = -1): string | null {
  if (!name.trim()) return 'empty';
  if (name.length > 31) return 'tooLong';
  if (/[:\\/?*[\]]/.test(name) || name.startsWith("'") || name.endsWith("'")) return 'characters';
  if (book.sheets.some((s, i) => i !== except && s.name.toLowerCase() === name.toLowerCase())) return 'taken';
  return null;
}

/** "Sheet4": the first SheetN not in use. */
export function nextSheetName(book: Workbook): string {
  for (let n = book.sheets.length + 1; ; n++) if (!sheetNameProblem(book, `Sheet${n}`)) return `Sheet${n}`;
}

function addSheet(book: Workbook, at: number, name: string): Changed {
  const problem = sheetNameProblem(book, name);
  if (problem) return { ranges: [], message: problem };
  const sheetId = Math.max(0, ...book.sheets.map((s) => s.sheetId)) + 1;
  const sheet = new Worksheet(name, sheetId);
  sheet.dirty.cells = true;
  book.sheets.splice(at, 0, sheet);
  book.source?.parts.splice(at, 0, { part: '', rId: '', loaded: true });
  for (const n of book.names) if (n.sheet !== undefined && n.sheet >= at) n.sheet++;
  book.activeSheet = at;
  book.dirty = true;
  return { ranges: [everything()] };
}

function deleteSheet(book: Workbook, index: number): Changed {
  if (book.sheets.filter((s) => s.state === 'visible').length <= 1 && book.sheets[index]?.state === 'visible') return { ranges: [], message: 'lastSheet' };
  const part = book.source?.parts[index].part;
  if (part === '' && !isWorksheet(book.sheets[index])) book.source!.lostDeleted = true;
  if (book.source) (book.source.deleted ??= new Set()).add(book.sheets[index].name.toLowerCase());
  if (part && !book.source!.had?.has(part)) (book.source!.had ??= new Map()).set(part, '');
  rewriteAll(book, (text) => deleteSheetText(text, book.sheets[index].name));
  book.sheets.splice(index, 1);
  book.source?.parts.splice(index, 1);
  book.names = book.names.filter((n) => n.sheet !== index).map((n) => (n.sheet !== undefined && n.sheet > index ? { ...n, sheet: n.sheet - 1 } : n));
  book.activeSheet = Math.min(book.activeSheet >= index && book.activeSheet > 0 ? book.activeSheet - 1 : book.activeSheet, book.sheets.length - 1);
  book.dirty = true;
  return { ranges: [everything()] };
}

function renameSheet(book: Workbook, index: number, name: string): Changed {
  const problem = sheetNameProblem(book, name, index);
  if (problem) return { ranges: [], message: problem };
  const old = book.sheets[index].name;
  rewriteAll(book, (text) => renameText(text, old, name));
  book.sheets[index].name = name;
  book.dirty = true;
  return { ranges: [] };
}

function moveSheet(book: Workbook, from: number, to: number): Changed {
  if (from === to) return { ranges: [] };
  const [sheet] = book.sheets.splice(from, 1);
  book.sheets.splice(to, 0, sheet);
  if (book.source) {
    const [part] = book.source.parts.splice(from, 1);
    book.source.parts.splice(to, 0, part);
  }
  const map = (i: number) => (i === from ? to : from < to ? (i > from && i <= to ? i - 1 : i) : i >= to && i < from ? i + 1 : i);
  book.names = book.names.map((n) => (n.sheet === undefined ? n : { ...n, sheet: map(n.sheet) }));
  book.activeSheet = map(book.activeSheet);
  book.dirty = true;
  return { ranges: [] };
}

