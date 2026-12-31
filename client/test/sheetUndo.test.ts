// Every kind of edit undone and done again: the whole workbook (cells, formulas and what they calculate to, looks, merges,
// links, notes, tables, sizes, names...) is compared before and after, through the engine as the sheet worker runs it. A new
// kind of edit fails here until it has a case.

import assert from 'node:assert/strict';
import { OpcPackage } from '@golemdocs/docx';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { History } from '../src/sheet/edit.ts';
import { Engine } from '../src/sheet/formula/engine.ts';
import { shiftFormula } from '../src/sheet/formula/shift.ts';
import { DEFAULT_PAGE_SETUP } from '../src/sheet/print.ts';
import { calculateDataTables } from '../src/sheet/whatIf.ts';
import { emptyModel } from '../src/sheet/solver.ts';
import { Kind, MAX_ROWS } from '../src/sheet/model/column.ts';
import { Workbook, isWorksheet } from '../src/sheet/model/workbook.ts';
import { Worksheet } from '../src/sheet/model/worksheet.ts';
import type { CellRange } from '../src/sheet/model/worksheet.ts';
import type { Changed, EditOp } from '../src/sheet/protocol.ts';
import { parseRange } from '../src/sheet/refs.ts';
import { readWorkbook } from '../src/sheet/xlsx/read.ts';
import { writeWorkbook } from '../src/sheet/xlsx/write.ts';

const at = (name: string): CellRange => parseRange(name)!;
const cellAt = (name: string) => ({ row: at(name).r0, col: at(name).c0 });

/** Everything a workbook holds, in a form that can be compared. */
function digest(book: Workbook): unknown {
  return {
    names: book.names.map((n) => ({ ...n })),
    active: book.activeSheet,
    sheets: book.sheets.filter(isWorksheet).map((s) => {
      const cells: Record<string, unknown> = {};
      s.grid.columns.forEach((column, c) => {
        column?.forEach(0, 1000, (r, kind, value) => {
          cells[`${r}:${c}`] = [kind, kind === Kind.String ? book.strings.get(value) : value, s.styleAt(r, c)];
        });
        for (const run of column?.formulas ?? []) {
          for (let r = run.first; r <= Math.min(run.last, 1000); r++) {
            cells[`${r}:${c} formula`] = [shiftFormula(run.text, r - run.originRow, c - run.originCol), run.kind === 'shared' ? 'normal' : run.kind, run.kind === 'shared' || run.kind === 'normal' ? undefined : run.ref, run.attrs];
          }
        }
      });
      s.grid.columns.forEach((column, c) => column?.forEach(0, MAX_ROWS, (r) => assert.ok(r < s.grid.rows && c < s.grid.cols, 'the grid knows how far its cells reach')));
      return structuredClone({
        name: s.name,
        cells,
        rowStyles: [...s.rowStyles].sort(),
        colStyles: [...s.colStyles].sort(),
        rowSizes: Array.from({ length: 60 }, (_, i) => s.rowSizes.size(i)),
        colSizes: Array.from({ length: 60 }, (_, i) => s.colSizes.size(i)),
        rowOutline: [...s.rowOutline].sort(),
        colOutline: [...s.colOutline].sort(),
        cellAttrs: [...s.cellAttrs].sort(),
        rowAttrs: [...s.rowAttrs].sort(),
        merges: s.merges.map((m) => JSON.stringify(m)).sort(),
        pane: s.pane,
        conditional: s.conditional,
        filter: s.autoFilter,
        tables: s.tables,
        validations: s.validations,
        links: s.links,
        drawings: s.drawings,
        notes: s.notes,
        protection: s.protection,
        scenarios: s.scenarios,
        pageSetup: s.pageSetup,
        charts: s.charts,
        sparklines: s.sparklines,
        pivots: s.pivots,
      });
    }),
  };
}

/** A workbook edited as the sheet worker edits it: every edit, undo and redo followed by the recalculation it asks for. */
class Editor {
  book = new Workbook();
  history = new History(this.book);
  engine: Engine;

  constructor(...names: string[]) {
    names.forEach((name, i) => this.book.sheets.push(new Worksheet(name, i + 1)));
    this.engine = new Engine(this.book);
  }

  sheet(i = 0): Worksheet {
    return this.book.sheets[i] as Worksheet;
  }

  edit(sheet: number, op: EditOp): Changed {
    const changed = this.history.apply(sheet, op, this.engine.filled());
    this.settle(op.kind, sheet, changed);
    return changed;
  }

  type(sheet: number, cells: Record<string, string>): void {
    for (const [name, text] of Object.entries(cells)) this.edit(sheet, { kind: 'input', range: at(name), text });
  }

  undo(): void {
    this.step(this.history.undo());
  }

  redo(): void {
    this.step(this.history.redo());
  }

  private step(changed: Changed | null): void {
    assert.ok(changed, 'there is a step to undo or redo');
    this.settle(this.history.lastKind, this.history.lastSheet, changed);
  }

  private settle(kind: EditOp['kind'], sheet: number, { ranges, cutFrom }: Changed): void {
    if (kind === 'deleteSheet') {
      this.engine = new Engine(this.book);
      this.engine.recalculateAll();
      calculateDataTables(this.book, this.engine);
      return;
    }
    if (this.engine.sheetsChanged) this.engine = this.engine.afterSheets().engine;
    if (!ranges.length) return;
    this.engine.formulasChanged();
    this.engine.recalculate([...ranges.map((r) => ({ sheet, ...r })), ...(cutFrom ? [{ sheet: cutFrom.sheet, ...cutFrom.range }] : [])], this.history.edited);
    calculateDataTables(this.book, this.engine);
  }

  /** What a cell shows: its value, or '' when it is empty. */
  shows(sheet: number, name: string): string | number {
    const { row, col } = cellAt(name);
    const column = this.sheet(sheet).grid.columns[col];
    const kind = column?.kind(row) ?? Kind.Empty;
    if (kind === Kind.Empty || kind === Kind.Blank) return '';
    return kind === Kind.String ? this.book.strings.get(column!.value(row)) : column!.value(row);
  }

  formula(sheet: number, name: string): string | null {
    const { row, col } = cellAt(name);
    const run = this.sheet(sheet).grid.columns[col]?.formulaAt(row);
    return run ? shiftFormula(run.text, row - run.originRow, col - run.originCol) : null;
  }
}

/** A workbook with some of everything: a sheet of data, and one whose formulas read it. */
function everything(): Editor {
  const e = new Editor('Data', 'Other', 'Far');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: [['Region', 'Product', 'Amount'], ['East', 'Pens', '30'], ['West', 'Ink', '10'], ['East', 'Ink', '20'], ['North', 'Pens', '5']] });
  e.type(0, { D1: 'Double', D2: '=C2*2', D3: '=C3*2', D4: '=C4*2', D5: '=C5*2', F1: '7', G1: '9', F2: '=G1+1', G2: 'two', H1: '=SUM(F1:G2)' });
  e.edit(0, { kind: 'format', ranges: [at('G1:G2')], change: { bold: true } });
  e.edit(0, { kind: 'format', ranges: [at('J1:J1048576')], change: { italic: true } });
  e.edit(0, { kind: 'merge', range: at('J5:K6') });
  e.edit(0, { kind: 'note', row: 0, col: 6, text: 'nine', author: 'Ada' });
  e.edit(0, { kind: 'link', range: at('G2'), link: { target: 'https://example.com/' } });
  e.edit(0, { kind: 'insertSparklines', sparkline: 'line', range: at('L1:M2') });
  e.edit(0, { kind: 'insertChart', chart: 'column', range: at('B1:C5') });
  e.edit(0, { kind: 'group', axis: 'row', from: 2, to: 3, by: 1 });
  e.edit(0, { kind: 'rowHeight', rows: [2], size: 40 });
  e.edit(0, { kind: 'autoFilter', range: at('A1:D5') });
  e.edit(0, { kind: 'printArea', range: at('A1:H9') });
  e.edit(0, { kind: 'scenarios', scenarios: { list: [{ name: 'High', comment: '', user: '', locked: false, hidden: false, inputs: [{ ...cellAt('G1'), value: '90' }, { ...cellAt('F1'), value: '70' }] }], current: null, show: null, results: '' } });
  e.type(1, { A1: '=Data!G1', A2: '=SUM(Data!C2:C5)', A3: '=Data!D3+Data!H1', B1: 'x', B2: 'y', C1: 'n', C2: '1', C3: '2' });
  e.edit(1, { kind: 'createTable', range: at('C1:D3') });
  const s = e.sheet();
  s.validations = [{ ranges: [at('C2:C5')], type: 'whole', operator: 'between', formula1: '0', formula2: '100', allowBlank: true, dropDown: true, errorStyle: 'stop', showError: true }];
  s.conditional = [{ ranges: [at('C2:C5')], rules: [{ type: 'cellIs', priority: 1, operator: 'greaterThan', formulas: ['15'] }] }];
  s.cellAttrs.set(cellAt('A1').row, ' ph="1"');
  e.book.names.push({ name: 'Nine', formula: 'Data!$G$1' });
  // A sheet no edit is made on: it reads the others, by their cells, by a name, a table and another sheet's formulas.
  e.type(2, { A1: '=Other!A2*2', A2: '=Nine+1', A3: '=SUM(Table1[n])', A4: '=Other!A3&"!"', A5: '=OFFSET(Data!F1,0,1)' });
  // What an edit changes without writing a cell that is read: ranges that lose their last rows or columns (named or not),
  // a cell deleted, the sheets between two, one not there yet, how many there are; and formulas that read such ones.
  e.book.names.push({ name: 'Amounts', formula: 'Data!$C$2:$C$5' }, { name: 'Twice', formula: 'SUM(Amounts)*2' });
  e.type(2, { B1: '=SUM(Data!C1:C3)', B2: '=SUM(Data!D2:G2)', B3: '=Data!C3', B4: '=SUM(Amounts)', B5: '=Twice', B6: '=SUM(Data:Other!C3)', B7: '=New!A1', B8: '=SHEETS()', B9: '=SHEET("Other")', C1: '=B1+1', C2: '=B2+1', C4: '=B4+B5', C6: '=B6+1', C7: '=IFERROR(B7,"none")', C8: '=B8+B9', D1: '=INDIRECT("Data!C3")', D2: '=D1+1' });
  e.type(0, { S1: '=SUM(C2:C3)', S2: '=S1*2', S3: '=SUBTOTAL(109,C2:C5)' });
  // An array that fills cells, which are its own whatever is done around them.
  e.type(0, { U1: '=SORT(C2:D5)', W1: '=SUM(U1:V4)' });
  return e;
}

const drawing = { shape: '<xdr:sp xmlns:xdr="x"/>', box: { x: 10, y: 10, width: 50, height: 40 }, rels: {} };
const choice = { rows: [0], cols: [], values: [{ field: 2, fn: 'sum' as const }], filters: [] };

/** Every value is what calculating the whole workbook again makes it. */
function isCalculated(e: Editor, when: string): void {
  const values = () => (digest(e.book) as { sheets: { cells: unknown }[] }).sheets.map((s) => s.cells);
  const had = values();
  new Engine(e.book).recalculateAll();
  assert.deepEqual(had, values(), `${when}: every formula is up to date`);
}

/** Each kind of edit, on the sheet it is made on, after `first` (each on its sheet, made before the workbook is compared). */
const CASES: Record<EditOp['kind'], { op: EditOp; sheet?: number; first?: [number, EditOp][] }[]> = {
  input: [
    { op: { kind: 'input', range: at('G1'), text: '12.5%' } },
    { op: { kind: 'input', range: at('F1:G2'), text: '=C2' } },
    // A table's calculated column: typed in one cell, filled in all.
    { op: { kind: 'input', range: at('D3'), text: '=C3*3' }, sheet: 1, first: [[0, { kind: 'input', range: at('F1'), text: '=SUM(Other!D2:D3)' }]] },
  ],
  paste: [{ op: { kind: 'paste', at: cellAt('F1'), rows: [['1', '=C2'], ['', '4/5/2024']] } }],
  clear: [
    { op: { kind: 'clear', ranges: [at('G1:G2')], what: 'contents' } },
    { op: { kind: 'clear', ranges: [at('F1:G2')], what: 'formats' } },
    { op: { kind: 'clear', ranges: [at('F1'), at('J1:K9'), at('C2:C5')], what: 'all' } },
  ],
  replace: [
    { op: { kind: 'replace', text: 'East', with: '=G1', matchCase: false, wholeCell: true } },
    { op: { kind: 'replace', text: '0', with: '7', matchCase: false, wholeCell: false, cells: [cellAt('C2'), cellAt('C3')] } },
  ],
  sort: [{ op: { kind: 'sort', range: at('A1'), keys: [{ col: 2, descending: false }], header: true } }],
  autoFilter: [{ op: { kind: 'autoFilter', range: null } }, { op: { kind: 'autoFilter', range: at('F1:G2') } }],
  filter: [{ op: { kind: 'filter', col: 0, values: ['East'], blanks: false } }, { op: { kind: 'filter', col: 2, values: ['1'], blanks: false, table: 'Table1' }, sheet: 1 }],
  pasteCells: [
    { op: { kind: 'pasteCells', from: 0, source: at('F1:G2'), at: cellAt('C2'), what: 'all', transpose: false } },
    { op: { kind: 'pasteCells', from: 0, source: at('F1:G2'), at: cellAt('A1'), what: 'all', transpose: true }, sheet: 1 },
    { op: { kind: 'pasteCells', from: 0, source: at('G1:G2'), at: cellAt('C2'), what: 'formats', transpose: false } },
    { op: { kind: 'pasteCells', from: 0, source: at('J1:J1048576'), at: cellAt('G1'), what: 'all', transpose: false } },
  ],
  moveCells: [
    { op: { kind: 'moveCells', from: 0, source: at('F1:H2'), at: cellAt('G2') } },
    { op: { kind: 'moveCells', from: 0, source: at('A1:G6'), at: cellAt('B4') }, sheet: 1 },
    { op: { kind: 'moveCells', from: 0, source: at('J1:K1048576'), at: cellAt('C1') } },
    { op: { kind: 'moveCells', from: 1, source: at('C1:D3'), at: cellAt('F9') } },
  ],
  createTable: [{ op: { kind: 'createTable', range: at('F1:H2') } }],
  group: [{ op: { kind: 'group', axis: 'col', from: 1, to: 2, by: 1 } }, { op: { kind: 'group', axis: 'row', from: 2, to: 3, by: -1 } }],
  collapse: [{ op: { kind: 'collapse', axis: 'row', summary: 4, level: 1, collapse: true } }],
  outlineLevel: [{ op: { kind: 'outlineLevel', axis: 'row', level: 1 } }],
  note: [{ op: { kind: 'note', row: 0, col: 6, text: 'ten', author: 'Bo' } }, { op: { kind: 'note', row: 0, col: 6, text: null, author: '' } }, { op: { kind: 'note', row: 3, col: 3, text: 'new', author: 'Bo' } }],
  drawings: [{ op: { kind: 'drawings', edits: [drawing] } }],
  link: [{ op: { kind: 'link', range: at('G2'), link: null } }, { op: { kind: 'link', range: at('H4'), link: { location: 'Other!A1' }, text: 'there' } }],
  protect: [{ op: { kind: 'protect', on: true, password: '' } }, { op: { kind: 'protect', on: false, password: '' }, first: [[0, { kind: 'protect', on: true, password: '' }]] }],
  insertPivot: [{ op: { kind: 'insertPivot', range: at('A1:C5'), choice } }],
  pivotFields: [{ op: { kind: 'pivotFields', index: 0, choice: { ...choice, rows: [0, 1], filters: [] } }, first: [[0, { kind: 'insertPivot', range: at('A1:C5'), choice }]] }],
  pivotField: [{ op: { kind: 'pivotField', index: 0, field: 0, sort: 'descending', shown: ['East', 'West'] }, first: [[0, { kind: 'insertPivot', range: at('A1:C5'), choice }]] }],
  refreshPivots: [{ op: { kind: 'refreshPivots' }, first: [[0, { kind: 'insertPivot', range: at('A1:C5'), choice }], [1, { kind: 'input', range: at('C2'), text: '99' }]] }],
  dataTable: [{ op: { kind: 'dataTable', range: at('F1:H4'), rowInput: cellAt('C2'), colInput: cellAt('C3') } }],
  scenarios: [{ op: { kind: 'scenarios', scenarios: null } }],
  showScenario: [{ op: { kind: 'showScenario', index: 0 } }],
  scenarioSummary: [{ op: { kind: 'scenarioSummary', rows: [['a', 1], [true, null]], results: 'H1', name: 'Summary' } }],
  pageSetup: [{ op: { kind: 'pageSetup', setup: { ...DEFAULT_PAGE_SETUP, orientation: 'landscape' }, area: null, titleRows: [0, 1], titleCols: null } }],
  printArea: [{ op: { kind: 'printArea', range: null } }],
  pageBreak: [{ op: { kind: 'pageBreak', action: 'insert', row: 3, col: 2 } }],
  solverModel: [{ op: { kind: 'solverModel', model: { ...emptyModel(), objective: '$H$1', changing: '$F$1' } } }],
  addLive: [{ op: { kind: 'addLive', row: 9, col: 9, source: 'Notes#Total' } }],
  stopLive: [{ op: { kind: 'stopLive', row: 9, col: 9 }, first: [[0, { kind: 'addLive', row: 9, col: 9, source: 'Notes#Total' }]] }],
  setCells: [{ op: { kind: 'setCells', cells: [[0, 5, 70], [1, 5, 3], [4, 2, 11]] } }],
  insertSparklines: [{ op: { kind: 'insertSparklines', sparkline: 'column', range: at('L1:M4') } }],
  clearSparklines: [{ op: { kind: 'clearSparklines', range: at('N1') } }],
  insertChart: [{ op: { kind: 'insertChart', chart: 'line', range: at('A1:C5') } }],
  chart: [{ op: { kind: 'chart', index: 0, change: { title: 'Sales' } } }, { op: { kind: 'chart', index: 0, change: { remove: true } } }],
  fill: [{ op: { kind: 'fill', source: at('F1:G2'), target: at('F1:G6') } }, { op: { kind: 'fill', source: at('G1:G2'), target: at('G1:K2') } }],
  format: [{ op: { kind: 'format', ranges: [at('F1:G2'), at('P3:Q4')], change: { fill: 0xffff00, border: 'outside' } } as unknown as EditOp }, { op: { kind: 'format', ranges: [at('A2:XFD2')], change: { italic: true } } }],
  insertRows: [{ op: { kind: 'insertRows', at: 1, count: 2 } }, { op: { kind: 'insertRows', at: 2, count: 1 }, sheet: 1 }],
  deleteRows: [{ op: { kind: 'deleteRows', at: 0, count: 3 } }, { op: { kind: 'deleteRows', at: 2, count: 1 } }, { op: { kind: 'deleteRows', at: 4, count: 1 } }, { op: { kind: 'deleteRows', at: 2, count: 1 }, sheet: 1 }],
  insertColumns: [{ op: { kind: 'insertColumns', at: 2, count: 1 } }],
  deleteColumns: [{ op: { kind: 'deleteColumns', at: 5, count: 1 } }, { op: { kind: 'deleteColumns', at: 6, count: 1 } }],
  rowHeight: [{ op: { kind: 'rowHeight', rows: [0, 2], size: 33 } }],
  columnWidth: [{ op: { kind: 'columnWidth', cols: [0, 2], size: 99 } }],
  hideRows: [{ op: { kind: 'hideRows', rows: [1, 2], hidden: true } }],
  hideColumns: [{ op: { kind: 'hideColumns', cols: [1, 2], hidden: true } }],
  freeze: [{ op: { kind: 'freeze', pane: { rows: 1, cols: 1 } } }],
  merge: [{ op: { kind: 'merge', range: at('F1:G2') } }, { op: { kind: 'merge', range: at('A1:C5') } }, { op: { kind: 'merge', range: at('J4:K5') } }, { op: { kind: 'merge', range: at('A2:XFD3') } }],
  unmerge: [{ op: { kind: 'unmerge', range: at('J5') } }],
  addSheet: [{ op: { kind: 'addSheet', at: 0, name: 'New' } }],
  deleteSheet: [{ op: { kind: 'deleteSheet', sheet: 0 } }, { op: { kind: 'deleteSheet', sheet: 1 } }],
  renameSheet: [{ op: { kind: 'renameSheet', sheet: 0, name: 'My data' } }, { op: { kind: 'renameSheet', sheet: 1, name: 'New' }, sheet: 1 }],
  moveSheet: [{ op: { kind: 'moveSheet', from: 0, to: 1 } }, { op: { kind: 'moveSheet', from: 2, to: 1 } }],
  activeSheet: [],
};

test('every kind of edit has a case here', () => {
  const protocol = readFileSync(new URL('../src/sheet/protocol.ts', import.meta.url), 'utf8');
  const ops = protocol.slice(protocol.indexOf('export type EditOp ='), protocol.indexOf('export interface Changed'));
  assert.deepEqual(Object.keys(CASES).sort(), [...new Set([...ops.matchAll(/^  \| \{ kind: '(\w+)'/gm)].map((m) => m[1]))].sort());
});

for (const [kind, cases] of Object.entries(CASES)) {
  cases.forEach(({ op, sheet = 0, first = [] }, i) => {
    test(`undo and redo of ${kind}${cases.length > 1 ? ` (${i + 1})` : ''} put the whole workbook back`, () => {
      const e = everything();
      for (const [i, o] of first) e.edit(i, o);
      const before = digest(e.book);
      const changed = e.edit(sheet, op);
      assert.equal(changed.message, undefined);
      const after = digest(e.book);
      assert.notDeepEqual(after, before, 'the edit changes something');
      e.undo();
      assert.deepEqual(digest(e.book), before, 'undone');
      e.redo();
      assert.deepEqual(digest(e.book), after, 'done again');
      e.undo();
      assert.deepEqual(digest(e.book), before, 'undone again');
    });

    test(`${kind}${cases.length > 1 ? ` (${i + 1})` : ''}, done, undone and done again, leaves every formula up to date`, () => {
      const steps: [string, (e: Editor) => void][] = [['done', (e) => void e.edit(sheet, op)], ['undone', (e) => e.undo()], ['done again', (e) => e.redo()]];
      // Each on a workbook of its own: comparing calculates everything, which would hide what a later step misses.
      steps.forEach(([when], n) => {
        const e = everything();
        for (const [on, o] of first) e.edit(on, o);
        for (const [, step] of steps.slice(0, n + 1)) step(e);
        isCalculated(e, when);
      });
    });
  });
}

/** Cuts a range and pastes it at a cell. */
/** What a digest compares of a file read again: not where things are kept in it, nor what only the memory has. */
const inFile = (book: Workbook): unknown => {
  const only = new Set(['rId', 'part', 'drawingPart', 'element', 'xml', 'drawn', 'refreshed', 'generate', 'look', 'id', 'summary', 'active', 'holeSize', 'gapWidth', 'vals', 'cats', 'xs', 'size', 'shared']);
  return JSON.parse(
    JSON.stringify(digest(book), (k, v) => {
      if (only.has(k)) return undefined;
      // A group of sparklines with none left is not written.
      if (k === 'sparklines') return (v as { sparklines?: unknown[] }[]).filter((g) => !g.sparklines || g.sparklines.length);
      // A chart's name for a series is its cell's, where it has one (as its values are, checked below).
      return v && typeof v === 'object' && v.nameRef ? { ...v, name: undefined } : v;
    }),
  );
};

/** Saves as the worker does, and gives the file. */
async function save(e: Editor): Promise<Uint8Array> {
  const bytes = await writeWorkbook(e.book, { recalculate: false });
  for (const s of e.book.sheets) if (isWorksheet(s)) s.dirty = { cells: false, layout: false };
  e.book.dirty = e.book.styles.dirty = false;
  return bytes;
}

for (const [kind, cases] of Object.entries(CASES)) {
  test(`${kind}, saved, undone and saved, done again and saved: each file holds what is in memory`, async () => {
    for (const { op, sheet = 0, first = [] } of cases) {
      const e = everything();
      for (const [on, before] of first) e.edit(on, before);
      await save(e);
      const same = async (when: string) => assert.deepEqual(inFile(await readWorkbook(await save(e))), inFile(e.book), `${JSON.stringify(op).slice(0, 80)}, ${when}`);
      e.edit(sheet, op);
      await same('done');
      e.undo();
      await same('undone');
      e.redo();
      await same('done again');
    }
  });
}

const move = (e: Editor, from: number, range: string, to: number, cell: string) => e.edit(to, { kind: 'moveCells', from, source: at(range), at: cellAt(cell) });

test('Merge Cells undone brings back what it removed, and the formulas that read it', () => {
  const e = new Editor('Sheet1');
  e.type(0, { B1: '9', C1: '=B1*2', D1: '=B1+C1' });
  e.edit(0, { kind: 'format', ranges: [at('B1')], change: { bold: true } });
  const style = e.sheet().styleAt(0, 1);
  e.edit(0, { kind: 'merge', range: at('A1:C1') });
  assert.deepEqual(['B1', 'C1', 'D1'].map((c) => e.shows(0, c)), ['', '', 0]);
  e.undo();
  assert.deepEqual(['B1', 'C1', 'D1'].map((c) => e.shows(0, c)), [9, 18, 27]);
  assert.equal(e.formula(0, 'C1'), 'B1*2');
  assert.equal(e.sheet().styleAt(0, 1), style);
  assert.equal(e.sheet().merges.length, 0);
  e.redo();
  assert.deepEqual(['B1', 'C1', 'D1'].map((c) => e.shows(0, c)), ['', '', 0]);
  assert.equal(e.sheet().merges.length, 1);
});

test('cut cells move with their values, formulas, looks, merges, notes and links; one Undo puts them back', () => {
  const e = new Editor('Sheet1');
  e.type(0, { A1: '5', B1: '=A1*2', B2: '=$A$1+C1', C1: '3', D1: '=B1+1', D2: '=SUM(A1:B2)', E5: 'was here' });
  e.edit(0, { kind: 'format', ranges: [at('B1')], change: { bold: true } });
  e.edit(0, { kind: 'merge', range: at('A3:B3') });
  e.edit(0, { kind: 'note', row: 0, col: 1, text: 'a note', author: 'Ada' });
  e.edit(0, { kind: 'link', range: at('A1'), link: { target: 'https://example.com/' } });
  const bold = e.sheet().styleAt(0, 1);
  const before = digest(e.book);
  move(e, 0, 'A1:B3', 0, 'E5');
  assert.deepEqual(['A1', 'B1', 'B2'].map((c) => e.shows(0, c)), ['', '', '']);
  assert.deepEqual(['E5', 'F5', 'F6', 'D1', 'D2'].map((c) => e.shows(0, c)), [5, 10, 8, 11, 23]);
  // The formulas cut read the same cells as before (the cut ones where they are now), and so do those that read them.
  assert.deepEqual(['F5', 'F6', 'D1', 'D2'].map((c) => e.formula(0, c)), ['E5*2', '$E$5+C1', 'F5+1', 'SUM(E5:F6)']);
  assert.equal(e.sheet().styleAt(4, 5), bold);
  assert.equal(e.sheet().styleAt(0, 1), 0);
  assert.deepEqual(e.sheet().merges, [at('E7:F7')]);
  assert.deepEqual(e.sheet().notes.map((n) => [n.row, n.col, n.text]), [[4, 5, 'a note']]);
  assert.deepEqual(e.sheet().links.map((l) => l.ref), [at('E5')]);
  e.undo();
  assert.deepEqual(digest(e.book), before);
});

test('cells cut and pasted over some of themselves all arrive', () => {
  const e = new Editor('Sheet1');
  e.type(0, { A1: '1', A2: '2', A3: '=A1+A2', B1: '=A3' });
  move(e, 0, 'A1:A3', 0, 'A2');
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'B1'].map((c) => e.shows(0, c)), ['', 1, 2, 3, 3]);
  assert.equal(e.formula(0, 'A4'), 'A2+A3');
  move(e, 0, 'A2:A4', 0, 'A1');
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'B1'].map((c) => e.shows(0, c)), [1, 2, 3, '', 3]);
});

test('cells cut to another sheet keep reading the sheet they came from, and are followed there', () => {
  const e = new Editor('Sheet1', 'My sheet');
  e.type(0, { A1: '5', A2: '=A1+C1', A3: '=C1:C1', C1: '3', D1: '=A1*10', D2: "=SUM('My sheet'!B1:B2)" });
  e.book.names.push({ name: 'Five', formula: 'Sheet1!$A$1' }, { name: 'Three', formula: 'Sheet1!$C$1' });
  e.type(1, { F1: '=Sheet1!A2', F2: '=Five' });
  const before = digest(e.book);
  move(e, 0, 'A1:A3', 1, 'B1');
  assert.deepEqual(['B1', 'B2', 'B3', 'F1', 'F2'].map((c) => e.shows(1, c)), [5, 8, 3, 8, 5]);
  assert.deepEqual(['B2', 'B3', 'F1'].map((c) => e.formula(1, c)), ['B1+Sheet1!C1', 'Sheet1!C1:C1', "'My sheet'!B2"]);
  assert.equal(e.formula(0, 'D1'), "'My sheet'!B1*10");
  assert.deepEqual(['A1', 'D1', 'D2'].map((c) => e.shows(0, c)), ['', 50, 13]);
  assert.deepEqual(e.book.names.map((n) => n.formula), ["'My sheet'!$B$1", 'Sheet1!$C$1']);
  assert.ok(e.sheet(0).dirty.cells && e.sheet(1).dirty.cells);
  e.undo();
  assert.deepEqual(digest(e.book), before);
  e.redo();
  assert.deepEqual(['B1', 'B2', 'F1'].map((c) => e.shows(1, c)), [5, 8, 8]);
});

test('a formula filled down is followed only where it reads cut cells', () => {
  const e = new Editor('Sheet1');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: [['1'], ['2'], ['3'], ['4']] });
  e.edit(0, { kind: 'input', range: at('B1:B4'), text: '=A1*$A$2' });
  move(e, 0, 'A2:A3', 0, 'D7');
  assert.deepEqual(['B1', 'B2', 'B3', 'B4'].map((c) => e.formula(0, c)), ['A1*$D$7', 'D7*$D$7', 'D8*$D$7', 'A4*$D$7']);
  assert.deepEqual(['B1', 'B2', 'B3', 'B4'].map((c) => e.shows(0, c)), [2, 4, 6, 8]);
});

test('a formula that spills is cut with its cells and fills them again where it goes', () => {
  const e = new Editor('Sheet1');
  e.type(0, { A1: '=SEQUENCE(3)', B1: '=SUM(A1:A3)' });
  move(e, 0, 'A1:A3', 0, 'A2');
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'B1'].map((c) => e.shows(0, c)), ['', 1, 2, 3, 6]);
  e.undo();
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'B1'].map((c) => e.shows(0, c)), [1, 2, 3, '', 6]);
  e.redo();
  assert.deepEqual(['A1', 'A2', 'A3', 'A4', 'B1'].map((c) => e.shows(0, c)), ['', 1, 2, 3, 6]);
  // Something else pasted where it was is not taken away with it.
  e.type(0, { D1: '7', D2: '8', D3: '9' });
  move(e, 0, 'D1:D3', 0, 'A2');
  assert.deepEqual(['A2', 'A3', 'A4', 'D1'].map((c) => e.shows(0, c)), [7, 8, 9, '']);
  e.undo();
  assert.deepEqual(['A2', 'A3', 'A4', 'D1', 'D3'].map((c) => e.shows(0, c)), [1, 2, 3, 7, 9]);
  e.redo();
  assert.deepEqual(['A2', 'A3', 'A4', 'D1'].map((c) => e.shows(0, c)), [7, 8, 9, '']);
});

test('a data table cut with its input cell goes on working; cut without its sheet, its values are kept', () => {
  const make = () => {
    const e = new Editor('Sheet1', 'Sheet2');
    e.type(0, { F1: '2', B1: '=F1*10', A2: '1', A3: '5' });
    e.edit(0, { kind: 'dataTable', range: at('A1:B3'), rowInput: null, colInput: cellAt('F1') });
    assert.deepEqual([e.shows(0, 'B2'), e.shows(0, 'B3')], [10, 50]);
    return e;
  };
  const e = make();
  move(e, 0, 'F1', 0, 'H9');
  move(e, 0, 'A1:B3', 0, 'C1');
  e.type(0, { C3: '6' });
  assert.deepEqual([e.shows(0, 'D2'), e.shows(0, 'D3')], [10, 60]);
  const other = make();
  move(other, 0, 'A1:B3', 1, 'A1');
  assert.deepEqual([other.shows(1, 'B2'), other.shows(1, 'B3')], [10, 50]);
});

test('a table cut whole goes with its cells, on to another sheet too, but never onto another table', () => {
  const e = new Editor('Sheet1', 'Sheet2');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: [['n', 'm'], ['1', '2']] });
  e.edit(0, { kind: 'createTable', range: at('A1:B2') });
  move(e, 0, 'A1:B2', 1, 'C3');
  assert.deepEqual([e.sheet(0).tables.length, e.sheet(1).tables.map((t) => t.range)], [0, [at('C3:D4')]]);
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: [['x'], ['1']] });
  e.edit(0, { kind: 'createTable', range: at('A1:A2') });
  const before = digest(e.book);
  assert.equal(move(e, 0, 'A1:A2', 1, 'D4').message, 'tableOverlap');
  assert.deepEqual(digest(e.book), before);
});

test('cells cut that do not all fit where they are pasted are not moved; a protected sheet lets none go or come', () => {
  const e = new Editor('Sheet1', 'Sheet2');
  e.type(0, { A1: '1', A2: '2', D1: '=SUM(A:A)' });
  const before = digest(e.book);
  assert.equal(move(e, 0, 'A1:A2', 0, 'C1048576').message, 'doesNotFit');
  assert.equal(move(e, 0, 'A1:A1048576', 0, 'B2').message, 'doesNotFit');
  assert.equal(move(e, 0, 'A1:B1', 0, 'XFD1').message, 'doesNotFit');
  assert.deepEqual(digest(e.book), before);
  move(e, 0, 'A1:A1048576', 0, 'B1');
  assert.deepEqual([e.formula(0, 'D1'), e.shows(0, 'D1')], ['SUM(B:B)', 3]);
  e.edit(0, { kind: 'protect', on: true, password: '' });
  assert.equal(move(e, 0, 'B2', 1, 'A1').message, 'sheetProtected');
  e.type(1, { A1: '4' });
  assert.equal(move(e, 1, 'A1', 0, 'A9').message, 'sheetProtected');
  assert.deepEqual([e.shows(0, 'B2'), e.shows(1, 'A1')], [2, 4]);
});

/** A sheet with 1, 10, 100... down A1:A5 and the total in C1 of a range, after a cut and paste: the total's formula and value. */
const total = (range: string, from: string, to: string): unknown[] => {
  const e = new Editor('Sheet1');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: ['1', '10', '100', '1000', '10000'].map((x) => [x]) });
  e.type(0, { C1: `=SUM(${range})` });
  const before = digest(e.book);
  move(e, 0, from, 0, to);
  const out = [e.formula(0, 'C1'), e.shows(0, 'C1')];
  e.undo();
  assert.deepEqual(digest(e.book), before);
  return out;
};

test('a range whose whole edge is cut and moved along it follows, and never loses a value', () => {
  // Its end moved away, and its start.
  assert.deepEqual(total('A1:A5', 'A5', 'A8'), ['SUM(A1:A8)', 11111]);
  assert.deepEqual(total('$A$1:$A$5', 'A4:B9', 'A7'), ['SUM($A$1:$A$8)', 11111]);
  assert.deepEqual(total('A2:A5', 'A2', 'A1'), ['SUM(A1:A5)', 11110]);
  // Moved into the range or past its other end: what stayed is still in it.
  assert.deepEqual(total('A1:A5', 'A5', 'A3'), ['SUM(A1:A4)', 11011]);
  assert.deepEqual(total('A1:A5', 'A4:A5', 'A2'), ['SUM(A1:A3)', 11001]);
  assert.deepEqual(total('A3:A5', 'A5', 'A1'), ['SUM(A1:A4)', 11110]);
  // Not a whole edge, not along it, or from the middle: it stays.
  assert.deepEqual(total('A1:B5', 'A5', 'A8'), ['SUM(A1:B5)', 1111]);
  assert.deepEqual(total('A1:A5', 'A5', 'D5'), ['SUM(A1:A5)', 1111]);
  assert.deepEqual(total('A1:A5', 'A3', 'A8'), ['SUM(A1:A5)', 11011]);
  // Room made above a total, which is cut with the end of its range.
  const e = new Editor('Sheet1');
  e.type(0, { A1: '1', A2: '2', A3: '3', A4: '4', A5: '5', A6: '=SUM(A1:A5)' });
  move(e, 0, 'A3:A6', 0, 'A4');
  assert.deepEqual([e.formula(0, 'A7'), e.shows(0, 'A7')], ['SUM(A1:A6)', 15]);
  // Across, and whole columns.
  e.type(0, { A10: '1', B10: '2', C10: '3', F10: '=SUM(A10:C10)', G10: '=SUM(A:C)-SUM(A1:A7)' });
  move(e, 0, 'C10', 0, 'D10');
  assert.deepEqual([e.formula(0, 'F10'), e.shows(0, 'F10')], ['SUM(A10:D10)', 6]);
  move(e, 0, 'C1:C1048576', 0, 'E1');
  assert.equal(e.formula(0, 'G10'), 'SUM(A:E)-SUM(A1:A7)');
});

test('running totals filled down follow a cut end each in its own way', () => {
  for (const to of ['A2', 'A5', 'A7', 'A20']) {
    const e = new Editor('Sheet1');
    e.edit(0, { kind: 'input', range: at('A3:A12'), text: '1' });
    e.edit(0, { kind: 'input', range: at('C3:C12'), text: '=SUM(A$3:A3)' });
    // One formula at a time, as a check of the runs: each cell alone must read the same.
    const alone = new Editor('Sheet1');
    alone.edit(0, { kind: 'input', range: at('A3:A12'), text: '1' });
    for (let r = 3; r <= 12; r++) alone.type(0, { [`C${r}`]: `=SUM(A$3:A${r})` });
    move(e, 0, 'A9:A11', 0, to);
    move(alone, 0, 'A9:A11', 0, to);
    const rows = Array.from({ length: 10 }, (_, i) => `C${i + 3}`);
    assert.deepEqual(rows.map((c) => e.formula(0, c)), rows.map((c) => alone.formula(0, c)));
    assert.deepEqual(rows.map((c) => e.shows(0, c)), rows.map((c) => alone.shows(0, c)));
  }
});

test('what reads cut cells without being a formula in a cell follows them, and is put back by Undo', () => {
  const e = new Editor('Sheet1', 'Lists');
  const list = (formula1: string, ranges: string): Worksheet['validations'][number] => ({ ranges: [at(ranges)], type: 'list', operator: 'between', formula1, allowBlank: true, dropDown: true, errorStyle: 'stop', showError: true });
  const rule = (formula: string, ranges: string): Worksheet['conditional'][number] => ({ ranges: [at(ranges)], rules: [{ type: 'expression', priority: 1, formulas: [formula] }] });
  const s = e.sheet();
  s.validations = [list('$H$1:$H$3', 'B1:B5'), list('"a,b"', 'C1'), list('Lists!$A$1:$A$3', 'D1')];
  // The second reads the cell beside it, row by row; the third is on cells that are cut.
  s.conditional = [rule('A1>$F$1', 'A1:A5'), rule('F1>1', 'G1:G5'), rule('F1>$F$1', 'F1:F2')];
  e.edit(0, { kind: 'paste', at: cellAt('A10'), rows: [['n', 'm'], ['1', ''], ['2', '']] });
  e.edit(0, { kind: 'createTable', range: at('A10:B12') });
  e.type(0, { F1: '10', B11: '=A11*$F$1' });
  s.scenarios = { list: [{ name: 'x', comment: '', user: '', locked: false, hidden: false, inputs: [{ row: 0, col: 5, value: '9' }, { row: 5, col: 5, value: '1' }] }], current: null, show: null, results: 'F1 B11' };
  const texts = () => [e.sheet().validations.map((v) => v.formula1), e.sheet().conditional.map((c) => c.rules[0].formulas[0]), e.sheet().scenarios!.list[0].inputs.map((i) => [i.row, i.col]), e.sheet().scenarios!.results];
  const before = digest(e.book);
  move(e, 0, 'F1', 0, 'J1');
  assert.deepEqual(texts(), [['$H$1:$H$3', '"a,b"', 'Lists!$A$1:$A$3'], ['A1>$J$1', 'F1>1', 'F1>$J$1'], [[0, 9], [5, 5]], 'J1 B11']);
  // A row put into the table gets the formula that follows.
  e.edit(0, { kind: 'insertRows', at: 11, count: 1 });
  assert.equal(e.formula(0, 'B12'), 'A12*$J$1');
  e.undo();
  move(e, 0, 'H1:H3', 1, 'C1');
  assert.equal(e.sheet().validations[0].formula1, 'Lists!$C$1:$C$3');
  // Cut on the other sheet, the rule here follows; so does one that reads all the cells beside it.
  move(e, 1, 'A1:A3', 1, 'E2');
  assert.equal(e.sheet().validations[2].formula1, 'Lists!$E$2:$E$4');
  move(e, 0, 'F1:F5', 0, 'K1');
  assert.equal(e.sheet().conditional[1].rules[0].formulas[0], 'K1>1');
  for (let i = 0; i < 4; i++) e.undo();
  assert.deepEqual(digest(e.book), before);
});

test('a pivot table reads its cells where they were cut to, in the file too, and after an undo', async () => {
  const e = new Editor('Data', 'My sheet');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: [['k', 'v'], ['a', '1'], ['b', '2']] });
  e.edit(0, { kind: 'insertPivot', range: at('A1:B3'), choice: { rows: [0], cols: [], values: [{ field: 1, fn: 'sum' }], filters: [] } });
  const source = async () => {
    const back = await readWorkbook(await writeWorkbook(e.book, { recalculate: false }));
    for (const s of e.book.sheets as Worksheet[]) s.dirty = { cells: false, layout: false };
    e.book.dirty = false;
    const caches = [e.book, back].map((b) => (b.sheets[0] as Worksheet).pivots[0].cache);
    return caches.map((c) => `${c.sheet}!${c.ref}`);
  };
  assert.deepEqual(await source(), ['Data!A1:B3', 'Data!A1:B3']);
  move(e, 1, 'A1:B3', 2, 'F2');
  assert.deepEqual(await source(), ['My sheet!F2:G4', 'My sheet!F2:G4']);
  assert.equal(e.edit(0, { kind: 'refreshPivots' }).message, undefined);
  e.undo();
  e.undo();
  assert.deepEqual(await source(), ['Data!A1:B3', 'Data!A1:B3']);
});

test('references to another workbook stay as they are, whatever its sheets are called', () => {
  const e = new Editor('S', 'Q1');
  e.type(0, { C5: '=1' });
  const column = e.sheet().grid.column(2);
  const external = "[1]S!A1+'[1]S'!A1+'[1]Q1 x'!A1+[1]S:Q1!A1+'[1]S'!Name";
  column.formulas = [{ ...column.formulas[0], text: `${external}+S!A1` }];
  move(e, 0, 'A1', 1, 'B2');
  assert.equal(e.formula(0, 'C5'), `${external}+'Q1'!B2`);
  e.undo();
  e.edit(0, { kind: 'insertRows', at: 0, count: 1 });
  assert.equal(e.formula(0, 'C6'), `${external}+S!A2`);
  e.edit(0, { kind: 'renameSheet', sheet: 0, name: 'New' });
  assert.equal(e.formula(0, 'C6'), `${external}+New!A2`);
  e.edit(1, { kind: 'deleteSheet', sheet: 1 });
  assert.equal(e.formula(0, 'C6'), `${external}+New!A2`);
});

test('a sheet’s name with letters beyond English, as Excel writes it, is known in a reference', () => {
  const e = new Editor('Übersicht', '売上');
  e.type(0, { A1: '5' });
  e.type(1, { A1: '6', C1: '=Übersicht!A1', C2: '=売上!A1' });
  const c = e.sheet(1).grid.column(2);
  c.formulas = c.formulas.map((f) => ({ ...f, text: f.text.replaceAll("'", '') }));
  move(e, 0, 'A1', 0, 'D4');
  move(e, 1, 'A1', 1, 'D4');
  assert.deepEqual([e.formula(1, 'C1'), e.formula(1, 'C2')], ['Übersicht!D4', '売上!D4']);
  assert.deepEqual([e.shows(1, 'C1'), e.shows(1, 'C2')], [5, 6]);
  e.edit(0, { kind: 'insertRows', at: 0, count: 1 });
  assert.equal(e.formula(1, 'C1'), 'Übersicht!D5');
  e.edit(0, { kind: 'renameSheet', sheet: 0, name: 'Data' });
  assert.equal(e.formula(1, 'C1'), 'Data!D5');
});

test('moving a cell nothing reads keeps none of the workbook’s formulas for undo', () => {
  const e = new Editor('Sheet1', 'Sheet2');
  e.type(0, { A1: '1', B1: '=A1', C1: '=A1+1', H1: '5' });
  e.type(1, { A1: '=Sheet1!A1', A2: '=Sheet1!H1' });
  type Kept = { formulas: { columns: unknown[]; others: unknown[] } };
  const last = () => (e.history as unknown as { undoStack: { before: Kept; after: Kept }[] }).undoStack.at(-1)!;
  move(e, 0, 'F1', 0, 'F2');
  for (const s of [last().before, last().after]) assert.deepEqual([s.formulas.columns.length, s.formulas.others.length], [0, 0]);
  // Only the column that reads it.
  move(e, 0, 'H1', 0, 'H2');
  for (const s of [last().before, last().after]) assert.deepEqual([s.formulas.columns.length, s.formulas.others.length], [1, 0]);
  e.undo();
  assert.equal(e.formula(1, 'A2'), 'Sheet1!H1');
});

test('two tables made or moved before one save each get a part of their own', async () => {
  const e = new Editor('Sheet1', 'Sheet2');
  const saved = async () => {
    const back = await readWorkbook(await writeWorkbook(e.book, { recalculate: false }));
    for (const s of [e.sheet(0), e.sheet(1)]) s.dirty = { cells: false, layout: false };
    return (back.sheets as Worksheet[]).map((s) => s.tables.map((t) => [t.displayName, t.range]));
  };
  e.type(0, { A1: 'a', D1: 'b' });
  e.edit(0, { kind: 'createTable', range: at('A1:B3') });
  e.edit(0, { kind: 'createTable', range: at('D1:E3') });
  assert.deepEqual(await saved(), [[['Table1', at('A1:B3')], ['Table2', at('D1:E3')]], []]);
  move(e, 0, 'A1:E3', 1, 'B2');
  assert.deepEqual(await saved(), [[], [['Table1', at('B2:C4')], ['Table2', at('E2:F4')]]]);
});

test('what Undo puts back on other sheets is written at the next save', () => {
  const e = new Editor('Sheet1', 'Sheet2');
  e.type(1, { A1: '=Sheet1!A5' });
  e.edit(0, { kind: 'insertRows', at: 0, count: 1 });
  assert.equal(e.formula(1, 'A1'), 'Sheet1!A6');
  // Saved in between.
  for (const s of [e.sheet(0), e.sheet(1)]) s.dirty = { cells: false, layout: false };
  e.book.dirty = false;
  e.undo();
  assert.equal(e.formula(1, 'A1'), 'Sheet1!A5');
  assert.ok(e.sheet(1).dirty.cells && e.book.dirty);
});

test('a note and a table cut to another sheet are in the file, and back in it when that is undone after a save', async () => {
  const e = new Editor('Sheet1', 'Sheet2');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: [['n', 'm'], ['1', '2']] });
  e.edit(0, { kind: 'createTable', range: at('A1:B2') });
  e.edit(0, { kind: 'note', row: 0, col: 0, text: 'a note', author: 'Ada' });
  /** The file saved now: each sheet's tables and notes, and how many notes have the shape Excel shows them with. */
  const saved = async () => {
    const bytes = await writeWorkbook(e.book, { recalculate: false });
    for (const s of [e.sheet(0), e.sheet(1)]) s.dirty = { cells: false, layout: false };
    e.book.dirty = false;
    const pkg = await OpcPackage.read(bytes);
    let shapes = 0;
    for (const name of pkg.partNames) if (name.endsWith('.vml')) shapes += (await pkg.text(name)).match(/<v:shape /g)?.length ?? 0;
    const sheets = (await readWorkbook(bytes)).sheets as Worksheet[];
    return { shapes, tables: sheets.map((s) => s.tables.map((t) => t.range)), notes: sheets.map((s) => s.notes.map((n) => [n.row, n.col])) };
  };
  const before = { shapes: 1, tables: [[at('A1:B2')], []], notes: [[[0, 0]], []] };
  assert.deepEqual(await saved(), before);
  move(e, 0, 'A1:B2', 1, 'C3');
  assert.deepEqual(await saved(), { shapes: 1, tables: [[], [at('C3:D4')]], notes: [[], [[2, 2]]] });
  e.undo();
  assert.deepEqual(await saved(), before);
  move(e, 0, 'A1:B2', 0, 'A5');
  assert.deepEqual(await saved(), { shapes: 1, tables: [[at('A5:B6')], []], notes: [[[4, 0]], []] });
  e.undo();
  assert.deepEqual(await saved(), before);
});

/** A saved file's part, as text ('' when it has none). */
const partOf = async (bytes: Uint8Array, name: string): Promise<string> => {
  const pkg = await OpcPackage.read(bytes);
  return pkg.has(name) ? pkg.text(name) : '';
};

test('a sheet whose results change is saved with them, through any number of sheets; one whose results stay is not written again', async () => {
  const e = new Editor('A', 'B', 'C', 'D', 'Same');
  e.type(0, { A1: '5', A2: '1' });
  e.type(1, { A1: '=A!A1*2' });
  e.type(2, { A1: '=B!A1+1', A2: '=Five', A3: '=SEQUENCE(A!A2)' });
  e.type(3, { A1: '=C!A1&"!"', A2: '=OFFSET(A!A2,-1,0)' });
  e.type(4, { A1: '=A!A1>1', A2: '=ROUND(A!A1/100,0)', A3: '7' });
  e.book.names.push({ name: 'Five', formula: 'A!$A$1' });
  e.edit(0, { kind: 'input', range: at('A2'), text: '1' });
  await save(e);
  e.type(0, { A1: '7' });
  assert.deepEqual(e.book.sheets.map((s) => (s as Worksheet).dirty.cells), [true, true, true, true, false]);
  let back = await readWorkbook(await save(e));
  assert.deepEqual(inFile(back), inFile(e.book));
  assert.equal((back.sheets[1] as Worksheet).grid.columns[0]!.value(0), 14);
  // An array that grows, and shrinks, on a sheet of its own.
  for (const n of ['3', '2']) {
    e.type(0, { A2: n });
    back = await readWorkbook(await save(e));
    assert.deepEqual(inFile(back), inFile(e.book), n);
  }
  e.undo();
  assert.deepEqual(inFile(await readWorkbook(await save(e))), inFile(e.book));
});

test('trying out a data table’s inputs leaves the other sheets that read them as saved', async () => {
  const e = new Editor('Sheet1', 'Reads');
  e.type(0, { F1: '2', B1: '=F1*10', A2: '1', A3: '5' });
  e.type(1, { A1: '=Sheet1!F1' });
  e.edit(0, { kind: 'dataTable', range: at('A1:B3'), rowInput: null, colInput: cellAt('F1') });
  await save(e);
  e.type(0, { H1: 'elsewhere' });
  assert.equal(e.sheet(1).dirty.cells, false);
  e.type(0, { F1: '3' });
  assert.equal(e.sheet(1).dirty.cells, true);
});

test('the values a chart keeps in the file are its cells’, on whatever sheet they and it are', async () => {
  const e = new Editor('Data', 'Sums', 'Chart');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: [['5'], ['6'], ['7']] });
  e.type(1, { A1: 'k', B1: 'v', A2: 'x', A3: 'y', A4: 'z', B2: '=Data!A1*2', B3: '=Data!A2*2', B4: '=Data!A3*2' });
  e.edit(1, { kind: 'insertChart', chart: 'line', range: at('A1:B4') });
  // Drawn on a sheet of its own.
  e.sheet(2).charts = e.sheet(1).charts;
  e.sheet(1).charts = [];
  const values = async () => [...(await partOf(await save(e), 'xl/charts/chart1.xml')).matchAll(/<c:v>([^<]*)<\/c:v>/g)].map((m) => m[1]).join(' ');
  e.sheet(2).dirty.layout = true;
  assert.equal(await values(), 'v x y z 10 12 14');
  e.type(0, { A2: '10' });
  e.type(1, { A4: 'last', B1: 'total' });
  assert.equal(await values(), 'total x y last 10 20 14');
  // A cell with no number has no point.
  e.type(1, { B3: 'none' });
  assert.equal(await values(), 'total x y last 10 14');
  e.undo();
  e.edit(1, { kind: 'hideRows', rows: [2], hidden: true });
  assert.equal(await values(), 'total x last 10 14');
  // A chart no cell of which changed is as it was, byte for byte.
  const before = await partOf(await save(e), 'xl/charts/chart1.xml');
  e.type(0, { F9: '1' });
  assert.equal(await partOf(await save(e), 'xl/charts/chart1.xml'), before);
  // Its references changed, on a sheet with no result that did: the values stay with it, its numbers' format too.
  e.book.source!.pkg.set('xl/charts/chart1.xml', before.replaceAll('<c:formatCode>General</c:formatCode>', '<c:formatCode>0.00</c:formatCode>'));
  e.book = await readWorkbook(await e.book.source!.pkg.write());
  e.history = new History(e.book);
  e.engine = new Engine(e.book);
  e.edit(1, { kind: 'renameSheet', sheet: 1, name: 'Totals' });
  assert.equal(await values(), 'total x last 10 14');
  e.edit(1, { kind: 'insertRows', at: 1, count: 1 });
  e.type(1, { A2: 'w', B2: '1' });
  assert.equal(await values(), 'total x last 10 14');
  e.edit(1, { kind: 'deleteRows', at: 4, count: 1 });
  assert.equal(await values(), 'total x 10');
  assert.match(await partOf(await save(e), 'xl/charts/chart1.xml'), /<c:formatCode>0.00<\/c:formatCode>/);
  // One without its values (versions before 0.71.3 dropped them so) is given them.
  const now = await partOf(await save(e), 'xl/charts/chart1.xml');
  e.book.source!.pkg.set('xl/charts/chart1.xml', now.replace(/<c:(num|str)Cache>.*?<\/c:\1Cache>/gs, ''));
  e.type(1, { A3: 'xx' });
  assert.equal(await values(), 'total xx 10');
});

test('names moved by inserted and deleted rows and columns, and a renamed sheet’s, are in the file', async () => {
  const e = new Editor('Data', 'Other');
  e.type(0, { A5: '5' });
  e.edit(0, { kind: 'pageSetup', setup: { ...DEFAULT_PAGE_SETUP }, area: at('A2:C9'), titleRows: [1, 2], titleCols: [0, 1] } as unknown as EditOp);
  e.edit(0, { kind: 'autoFilter', range: at('A5:B9') });
  e.book.names.push({ name: 'Cell', formula: 'Data!$A$5' }, { name: 'Here', formula: 'Data!$B$7', sheet: 1 });
  await save(e);
  const names = async () => {
    const back = await readWorkbook(await save(e));
    assert.deepEqual(back.names, e.book.names);
    return back.names.find((n) => n.name === 'Cell')!.formula;
  };
  assert.ok(e.book.names.length >= 5, 'the print area, the titles and the filter are names too');
  e.edit(0, { kind: 'insertRows', at: 0, count: 1 });
  assert.equal(await names(), 'Data!$A$6');
  e.edit(0, { kind: 'insertColumns', at: 0, count: 2 });
  assert.equal(await names(), 'Data!$C$6');
  e.edit(0, { kind: 'deleteRows', at: 0, count: 2 });
  assert.equal(await names(), 'Data!$C$4');
  e.edit(0, { kind: 'deleteColumns', at: 0, count: 1 });
  assert.equal(await names(), 'Data!$B$4');
  e.edit(0, { kind: 'renameSheet', sheet: 0, name: 'My data' });
  assert.equal(await names(), "'My data'!$B$4");
  for (const was of ['Data!$B$4', 'Data!$C$4', 'Data!$C$6', 'Data!$A$6', 'Data!$A$5']) {
    e.undo();
    assert.equal(await names(), was);
  }
});

test('rows or columns deleted under formulas filled down leave each formula as it would be on its own', () => {
  const e = new Editor('Sheet1');
  e.edit(0, { kind: 'paste', at: cellAt('A1'), rows: ['1', '2', '4', '8', '16', '32', '64'].map((x) => [x]) });
  e.edit(0, { kind: 'input', range: at('B1:B3'), text: '=SUM(A3:A6)' });
  e.edit(0, { kind: 'deleteRows', at: 3, count: 2 });
  assert.deepEqual(['B1', 'B2', 'B3'].map((c) => e.formula(0, c)), ['SUM(A3:A4)', 'SUM(A4:A5)', 'SUM(A4:A6)']);

  // Filled down in one, typed cell by cell in the other: any inserts and deletes leave the same formulas.
  let seed = 20261230;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const ref = () => {
    const end = (row: number, col: number) => `${random(4) ? '' : '$'}${'ABCDEFGH'[col]}${random(4) ? '' : '$'}${row + 1}`;
    const [r, c] = [random(14), random(6)];
    const text = random(5) === 0 ? `${r + 1}:${r + 1 + random(6)}` : random(3) ? `${end(r, c)}:${end(r + random(8), c + random(3))}` : end(r, c);
    return (random(2) ? '' : random(2) ? 'Sheet1!' : "'My sheet'!") + text;
  };
  for (let round = 0; round < 400; round++) {
    const [filled, typed] = [new Editor('Sheet1', 'My sheet'), new Editor('Sheet1', 'My sheet')];
    const said: string[] = [];
    for (const [sheet, first, count, col] of [[0, random(8), 2 + random(14), 9], [1, random(8), 2 + random(14), 10]]) {
      const text = `SUM(${ref()})+SUM(${ref()})`;
      said.push(`${sheet} ${first}+${count} ${text}`);
      filled.sheet(sheet).grid.column(col).setFormulas(first, first + count - 1, { text, originRow: first, originCol: col, kind: 'shared', shared: -1 });
      for (let i = 0; i < count; i++) typed.sheet(sheet).grid.column(col).setFormulas(first + i, first + i, { text: shiftFormula(text, i, 0), originRow: first + i, originCol: col, kind: 'normal', shared: -1 });
    }
    for (let i = 0; i < 3; i++) {
      const kind = (['deleteRows', 'deleteRows', 'deleteColumns', 'insertRows', 'insertColumns'] as const)[random(5)];
      const op = { kind, at: random(kind.endsWith('Rows') ? 18 : 8), count: 1 + random(kind.endsWith('Rows') ? 7 : 3) } as EditOp;
      const sheet = random(2);
      said.push(`${sheet} ${JSON.stringify(op)}`);
      const texts = [filled, typed].map((x) => {
        x.history.apply(sheet, op);
        return x.book.sheets.map((s) => (s as Worksheet).grid.columns.flatMap((column, c) => (column?.formulas ?? []).flatMap((run) => Array.from({ length: run.last - run.first + 1 }, (_, k) => `${run.first + k}:${c} ${shiftFormula(run.text, run.first + k - run.originRow, c - run.originCol)}`))));
      });
      assert.deepEqual(texts[0], texts[1], said.join('\n'));
    }
  }
});
