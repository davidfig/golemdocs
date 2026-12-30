// Formats on whole columns and rows (docs/spreadsheets.md, "Formatting"): kept on the column or row, taken by cells filled
// later; where a formatted row and column cross, the one applied last wins.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ZipArchive } from '@golemdocs/docx';
import { History, sortRegion } from '../src/sheet/edit.ts';
import { copyRange } from '../src/sheet/clipboard.ts';
import { writeDelimitedSheet } from '../src/sheet/delimited.ts';
import type { DelimitedFormat } from '../src/sheet/delimited.ts';
import { sheetResult } from '../src/live/sheetSource.ts';
import { Column, Kind, MAX_COLUMNS, MAX_ROWS } from '../src/sheet/model/column.ts';
import { Workbook } from '../src/sheet/model/workbook.ts';
import { Worksheet } from '../src/sheet/model/worksheet.ts';
import type { CellRange } from '../src/sheet/model/worksheet.ts';
import { look, restyle } from '../src/sheet/format/styleChange.ts';
import type { StyleChange } from '../src/sheet/format/styleChange.ts';
import type { EditOp } from '../src/sheet/protocol.ts';
import { TileCache, cellTile } from '../src/sheet/tiles.ts';
import { displayText } from '../src/sheet/format/display.ts';
import { Engine } from '../src/sheet/formula/engine.ts';
import { readWorkbook } from '../src/sheet/xlsx/read.ts';
import { SheetScanner } from '../src/sheet/xlsx/sheetScanner.ts';
import { parseAround, readAround } from '../src/sheet/xlsx/worksheetXml.ts';
import { writeWorkbook } from '../src/sheet/xlsx/write.ts';
import { goalSeek } from '../src/sheet/whatIf.ts';
import { DEFAULT_PAGE_SETUP, printLayout } from '../src/sheet/print.ts';

const CURRENCY = '"$"#,##0.00';
const cols = (c0: number, c1 = c0): CellRange => ({ r0: 0, c0, r1: MAX_ROWS - 1, c1 });
const rows = (r0: number, r1 = r0): CellRange => ({ r0, c0: 0, r1, c1: MAX_COLUMNS - 1 });
const box = (r0: number, c0: number, r1 = r0, c1 = c0): CellRange => ({ r0, c0, r1, c1 });
const ALL: CellRange = { r0: 0, c0: 0, r1: MAX_ROWS - 1, c1: MAX_COLUMNS - 1 };

function made() {
  const book = new Workbook();
  const sheet = new Worksheet('Sheet1', 1);
  book.sheets.push(sheet);
  const history = new History(book);
  const edit = (op: EditOp) => history.apply(0, op);
  return {
    book,
    sheet,
    history,
    edit,
    format: (range: CellRange | CellRange[], change: StyleChange) => edit({ kind: 'format', ranges: Array.isArray(range) ? range : [range], change }),
    type: (row: number, col: number, text: string) => edit({ kind: 'input', range: box(row, col), text }),
    look: (row: number, col: number) => lookAt(book, sheet, row, col),
    shown: (row: number, col: number) => {
      const c = sheet.grid.columns[col]!;
      return displayText(book, c.kind(row), c.value(row), c.style(row)).text;
    },
  };
}

/** How a cell looks: its own style, or its row's or column's when it is empty. What the toolbar shows. */
function lookAt(book: Workbook, sheet: Worksheet, row: number, col: number) {
  const column = sheet.grid.columns[col];
  const empty = (column?.kind(row) ?? Kind.Empty) === Kind.Empty;
  const style = empty ? (sheet.rowStyles.get(row) ?? sheet.colStyles.get(col) ?? 0) : column!.style(row);
  return { ...look(book.styles, book.theme, style), border: Object.keys(book.styles.borders[book.styles.format(style)?.border ?? 0] ?? {}).sort().join() };
}

const cellsHeld = (sheet: Worksheet): number => {
  let n = 0;
  for (const column of sheet.grid.columns) column?.forEach(0, MAX_ROWS, () => n++);
  return n;
};

const CHANGES: [StyleChange, Partial<ReturnType<typeof lookAt>>][] = [
  [{ numFmt: CURRENCY }, { numFmt: CURRENCY }],
  [{ bold: true }, { bold: true }],
  [{ italic: true, underline: true }, { italic: true, underline: true }],
  [{ font: 'Arial', size: 14 }, { font: 'Arial', size: 14 }],
  [{ color: 0xff0000 }, { color: 0xff0000 }],
  [{ fill: 0xffff00 }, { fill: 0xffff00 }],
  [{ border: 'all' }, { border: 'bottom,left,right,top' }],
  [{ horizontal: 'center', vertical: 'top' }, { horizontal: 'center', vertical: 'top' }],
  [{ wrap: true }, { wrap: true }],
];

const has = (actual: object, expected: object, message: string) => {
  for (const [k, v] of Object.entries(expected)) assert.deepEqual((actual as Record<string, unknown>)[k], v, `${message}: ${k}`);
};

test('a value typed later into a formatted column, row or sheet has its format, whichever format it is', () => {
  for (const [change, expected] of CHANGES) {
    for (const [name, range] of [['column', cols(1)], ['columns', cols(0, 3)], ['row', rows(20)], ['rows', rows(18, 22)], ['sheet', ALL]] as const) {
      const m = made();
      m.type(0, 1, '1');
      m.format(range, change);
      const label = `${name} ${JSON.stringify(change)}`;
      has(m.look(20, 1), expected, `${label}, empty`);
      m.type(20, 1, '1234.5');
      has(m.look(20, 1), expected, `${label}, filled`);
      if (change.numFmt) assert.equal(m.shown(20, 1), '$1,234.50');
      assert.ok(cellsHeld(m.sheet) <= 2, `${label}: no cells made for empty ones`);
    }
  }
});

test('a cell filled any way takes its column’s format', () => {
  const m = made();
  m.format(cols(1), { numFmt: CURRENCY, bold: true });
  const check = (row: number, text: string, how: string) => {
    assert.equal(m.shown(row, 1), text, how);
    assert.equal(m.look(row, 1).bold, true, how);
  };
  m.type(0, 1, '5');
  check(0, '$5.00', 'typed');
  m.edit({ kind: 'paste', at: { row: 1, col: 0 }, rows: [['x', '6'], ['y', '7'], ['z', '=B2*2']] });
  check(1, '$6.00', 'pasted text');
  check(2, '$7.00', 'pasted text');
  m.type(5, 1, '=B1*2');
  new Engine(m.book).recalculateAll();
  check(3, '$12.00', 'a pasted formula');
  check(5, '$10.00', 'a formula');
  m.type(0, 4, '8');
  m.edit({ kind: 'pasteCells', from: 0, source: box(0, 4), at: { row: 6, col: 1 }, what: 'values', transpose: false });
  check(6, '$8.00', 'paste values');
  m.edit({ kind: 'pasteCells', from: 0, source: box(0, 4), at: { row: 7, col: 1 }, what: 'formulas', transpose: false });
  check(7, '$8.00', 'paste formulas');
  m.edit({ kind: 'fill', source: box(6, 1, 7, 1), target: box(6, 1, 10, 1) });
  check(10, '$8.00', 'fill down');
  m.edit({ kind: 'setCells', cells: [[12, 1, 9]] });
  check(12, '$9.00', 'a solver’s value');
  m.edit({ kind: 'input', range: box(13, 1, 15, 1), text: '3' });
  check(15, '$3.00', 'typed over a range');
  // A spill's cells, and after it is gone nothing is left of it.
  m.type(20, 1, '=SEQUENCE(3)');
  const engine = new Engine(m.book);
  engine.recalculateAll();
  check(22, '$3.00', 'a spill');
  // A date keeps the look and brings its own format only to General.
  m.type(30, 1, '2/29/2024');
  assert.equal(m.look(30, 1).numFmt, CURRENCY);
  m.format(cols(2), { bold: true });
  m.type(30, 2, '2/29/2024');
  has(m.look(30, 2), { bold: true, numFmt: 'm/d/yyyy' }, 'a date in a bold column');
  m.type(31, 2, '=TODAY()');
  has(m.look(31, 2), { bold: true, numFmt: 'm/d/yyyy' }, 'TODAY() in a bold column');
});

test('undo and redo of a value and of the format', () => {
  const m = made();
  m.type(0, 1, '1');
  m.format(cols(1), { numFmt: CURRENCY });
  m.type(9, 1, '2');
  m.history.undo();
  assert.equal(m.sheet.grid.columns[1]!.kind(9), Kind.Empty);
  assert.equal(m.look(9, 1).numFmt, CURRENCY);
  m.history.redo();
  assert.equal(m.shown(9, 1), '$2.00');
  m.history.undo();
  m.history.undo();
  assert.equal(m.sheet.colStyles.size, 0);
  assert.equal(m.shown(0, 1), '1');
  m.history.redo();
  m.history.redo();
  assert.equal(m.shown(9, 1), '$2.00');
  // Crossing cells come and go with the format, far to the right too.
  const n = made();
  n.format(cols(9000), { fill: 0xff0000 });
  n.format(rows(3), { bold: true });
  assert.equal(cellsHeld(n.sheet), 1);
  n.history.undo();
  assert.equal(cellsHeld(n.sheet), 0);
  assert.equal(n.sheet.grid.cols, 0);
  n.history.redo();
  has(n.look(3, 9000), { bold: true, fill: 0xff0000 }, 'redone');
});

test('a change on top keeps the rest; a cell’s own format wins until the column is formatted again', () => {
  const m = made();
  m.format(cols(1), { numFmt: CURRENCY });
  m.format(cols(1), { bold: true });
  has(m.look(50, 1), { numFmt: CURRENCY, bold: true }, 'both');
  m.format(box(4, 1), { bold: false, fill: 0x00ff00 });
  has(m.look(4, 1), { numFmt: CURRENCY, bold: false, fill: 0x00ff00 }, 'its own');
  m.type(4, 1, '3');
  has(m.look(4, 1), { numFmt: CURRENCY, bold: false, fill: 0x00ff00 }, 'its own, filled');
  // Emptied, it still looks as it did.
  m.edit({ kind: 'clear', ranges: [box(4, 1)], what: 'contents' });
  has(m.look(4, 1), { numFmt: CURRENCY, bold: false, fill: 0x00ff00 }, 'its own, emptied');
  m.format(cols(1), { fill: 0x0000ff });
  has(m.look(4, 1), { numFmt: CURRENCY, bold: false, fill: 0x0000ff }, 'the new part wins');
});

test('where a formatted row and column cross, the later one wins, and what only one of them sets stays', () => {
  const m = made();
  m.format(cols(1), { fill: 0xff0000, numFmt: CURRENCY });
  m.format(rows(3), { fill: 0x00ff00, bold: true });
  has(m.look(3, 1), { fill: 0x00ff00, bold: true, numFmt: CURRENCY }, 'row last');
  has(m.look(3, 2), { fill: 0x00ff00, bold: true, numFmt: 'General' }, 'the row elsewhere');
  has(m.look(4, 1), { fill: 0xff0000, bold: false }, 'the column elsewhere');
  m.format(cols(1), { fill: 0x0000ff });
  has(m.look(3, 1), { fill: 0x0000ff, bold: true, numFmt: CURRENCY }, 'column last');
  m.type(3, 1, '2');
  has(m.look(3, 1), { fill: 0x0000ff, bold: true, numFmt: CURRENCY }, 'filled');
  // Both in one selection: either way they cross once.
  const n = made();
  n.format([cols(1), rows(3)], { bold: true });
  assert.equal(n.look(3, 1).bold, true);
  assert.equal(cellsHeld(n.sheet), 0);
});

test('every empty cell looks as the changes made to it in turn, whatever order rows, columns and the sheet are formatted in', () => {
  // Compared with a model of a small corner: a cell's look is each change applied to what it looked like.
  let seed = 7;
  const random = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  for (let round = 0; round < 60; round++) {
    const m = made();
    const expected = new Map<string, Record<string, unknown>>();
    const steps: string[] = [];
    for (let step = 0; step < 7; step++) {
      const a = random(4);
      const range = [cols(a, a + random(2)), rows(a, a + random(2)), ALL, box(a, random(4), a + 1, 3)][[0, 0, 0, 1, 1, 1, 2, 3][random(8)]];
      const clear = random(6) === 0;
      const change: StyleChange = [{ bold: random(2) === 0 }, { fill: random(3) + 1 }, { numFmt: ['0.00', '0%'][random(2)] }][random(3)];
      if (clear) m.edit({ kind: 'clear', ranges: [range], what: random(2) ? 'formats' : 'all' });
      else m.format(range, change);
      steps.push(`${JSON.stringify(range)} ${clear ? 'clear' : JSON.stringify(change)}`);
      for (let r = 0; r < 6; r++)
        for (let c = 0; c < 6; c++) {
          if (r < range.r0 || r > range.r1 || c < range.c0 || c > range.c1) continue;
          expected.set(`${r},${c}`, clear ? {} : { ...expected.get(`${r},${c}`), ...change });
        }
      for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) has(m.look(r, c), { bold: false, fill: null, numFmt: 'General', ...expected.get(`${r},${c}`) }, `round ${round}, cell ${r},${c} after ${steps.join('; ')}`);
      assert.ok(cellsHeld(m.sheet) < 200, 'only the crossings are cells');
    }
  }
});

test('clearing formats clears the column’s, and one cell cleared in a formatted column is plain', () => {
  for (const op of [{ kind: 'clear', ranges: [cols(1)], what: 'formats' }, { kind: 'format', ranges: [cols(1)], change: { clear: true } }, { kind: 'clear', ranges: [cols(1)], what: 'all' }] as EditOp[]) {
    const m = made();
    m.type(2, 1, '5');
    m.format(cols(1), { bold: true });
    m.edit(op);
    assert.equal(m.look(2, 1).bold, false);
    assert.equal(m.look(9, 1).bold, false);
    assert.equal(m.sheet.colStyles.size, 0);
    m.type(9, 1, '5');
    assert.equal(m.look(9, 1).bold, false);
  }
  for (const op of [{ kind: 'clear', ranges: [box(4, 1, 5, 1)], what: 'formats' }, { kind: 'format', ranges: [box(4, 1, 5, 1)], change: { clear: true } }, { kind: 'clear', ranges: [box(4, 1, 5, 1)], what: 'all' }] as EditOp[]) {
    const m = made();
    m.format(cols(1), { bold: true });
    m.type(4, 1, '5');
    m.edit(op);
    for (const row of [4, 5]) {
      assert.equal(m.look(row, 1).bold, false, `${op.kind} ${row}`);
      m.type(row, 1, '6');
      assert.equal(m.look(row, 1).bold, false);
      // Emptied again, it is still plain rather than the column's.
      m.edit({ kind: 'clear', ranges: [box(row, 1)], what: 'contents' });
      assert.equal(m.look(row, 1).bold, false);
    }
    assert.equal(m.look(6, 1).bold, true);
  }
  // Contents cleared: the formats stay.
  const m = made();
  m.format(cols(1), { bold: true });
  m.type(4, 1, '5');
  m.edit({ kind: 'clear', ranges: [cols(1)], what: 'contents' });
  assert.equal(m.look(4, 1).bold, true);
});

test('columns and rows inserted and deleted carry the formats along', () => {
  const m = made();
  m.format(cols(2), { numFmt: CURRENCY });
  m.format(rows(5), { bold: true });
  m.edit({ kind: 'insertColumns', at: 1, count: 1 });
  m.edit({ kind: 'insertRows', at: 1, count: 2 });
  has(m.look(7, 3), { numFmt: CURRENCY, bold: true }, 'the crossing');
  has(m.look(7, 2), { numFmt: 'General', bold: true }, 'the row');
  m.type(2, 3, '4');
  assert.equal(m.shown(2, 3), '$4.00', 'in an inserted row');
  assert.equal(m.look(40, 2).numFmt, 'General');
  m.edit({ kind: 'deleteColumns', at: 0, count: 1 });
  m.edit({ kind: 'deleteRows', at: 0, count: 1 });
  has(m.look(6, 2), { numFmt: CURRENCY, bold: true }, 'the crossing, after');
  m.edit({ kind: 'deleteColumns', at: 2, count: 1 });
  has(m.look(6, 2), { numFmt: 'General', bold: true }, 'the column is gone');
  has(m.look(9, 2), { numFmt: 'General' }, 'the column is gone');
});

test('a sort keeps each cell’s look, and a formatted empty column does not join two blocks', () => {
  const m = made();
  m.format(cols(0, 1), { numFmt: CURRENCY });
  [['b', '2'], ['c', '3'], ['a', '']].forEach((cells, r) => cells.forEach((text, c) => text && m.type(r, c, text)));
  m.edit({ kind: 'sort', range: box(0, 0, 2, 1), keys: [{ col: 0, descending: false }], header: false });
  assert.deepEqual([m.shown(1, 1), m.shown(2, 1)], ['$2.00', '$3.00']);
  has(m.look(0, 1), { numFmt: CURRENCY }, 'the empty one');
  // A | (formatted, empty) | C, with a formatted first row: the crossing holds a look, not data.
  const n = made();
  for (let r = 0; r < 3; r++) (n.type(r, 0, String(3 - r)), n.type(r, 2, String(r)));
  n.format(cols(1), { fill: 0xffff00 });
  n.format(rows(0), { bold: true });
  assert.deepEqual(sortRegion(n.sheet.grid, cols(0)), box(0, 0, 2, 0));
});

test('a formatted column copied and pasted whole, or cut, brings its format without a million cells', () => {
  const m = made();
  m.type(0, 1, '5');
  m.format(cols(1), { numFmt: CURRENCY });
  m.edit({ kind: 'pasteCells', from: 0, source: cols(1), at: { row: 0, col: 4 }, what: 'all', transpose: false });
  assert.equal(m.shown(0, 4), '$5.00');
  m.type(70, 4, '6');
  assert.equal(m.shown(70, 4), '$6.00');
  assert.ok(cellsHeld(m.sheet) <= 3);
  m.edit({ kind: 'clear', ranges: [cols(4)], what: 'all' });
  assert.equal(m.look(9, 4).numFmt, 'General');
  // An empty cell of the column copied elsewhere brings the look; a plain one pasted in is plain.
  m.edit({ kind: 'pasteCells', from: 0, source: box(9, 1), at: { row: 9, col: 7 }, what: 'formats', transpose: false });
  assert.equal(m.look(9, 7).numFmt, CURRENCY);
  m.edit({ kind: 'pasteCells', from: 0, source: box(9, 9), at: { row: 9, col: 1 }, what: 'all', transpose: false });
  assert.equal(m.look(9, 1).numFmt, 'General');
  m.format(rows(3), { bold: true });
  m.edit({ kind: 'pasteCells', from: 0, source: rows(3), at: { row: 12, col: 0 }, what: 'all', transpose: false });
  has(m.look(12, 500), { bold: true }, 'a row pasted');
  has(m.look(12, 1), { bold: true, numFmt: CURRENCY }, 'a row pasted, at the column');
  assert.ok(cellsHeld(m.sheet) < 10);
});

test('an outline round a column is on its sides and its first cell’s top, round rows on the first and last, not on every cell', () => {
  const m = made();
  m.format(cols(1, 2), { border: 'outside' });
  assert.deepEqual([m.look(0, 1).border, m.look(5, 1).border, m.look(0, 2).border, m.look(5, 2).border], ['left,top', 'left', 'right,top', 'right']);
  const n = made();
  n.format(rows(2, 4), { border: 'outside' });
  assert.deepEqual([n.look(2, 0).border, n.look(2, 5).border, n.look(3, 5).border, n.look(3, 0).border, n.look(4, 5).border], ['left,top', 'top', '', 'left', 'bottom']);
  const s = made();
  s.format(ALL, { border: 'top' });
  assert.deepEqual([s.look(0, 700).border, s.look(1, 700).border], ['top', '']);
  assert.equal(cellsHeld(s.sheet), 0);
});

test('empty formatted cells are drawn, and text runs over a crossing cell as over any empty one', () => {
  const m = made();
  m.format(cols(1), { fill: 0xffff00 });
  m.format(rows(2), { border: 'all' });
  m.type(2, 0, 'a long title that runs on');
  const cache = new TileCache(m.book);
  const tile = cellTile(m.book, 0, m.sheet, { level: 0, tx: 0, ty: 0 }, cache);
  const at = (row: number, col: number) => tile.cells.find((c) => c.row === row && c.col === col);
  assert.equal(cache.style(at(9, 1)!.style).fill, 0xffff00);
  assert.ok(cache.style(at(2, 5)!.style).borders.every((b) => b !== null));
  const crossing = cache.style(at(2, 1)!.style);
  assert.equal(crossing.fill, 0xffff00);
  assert.ok(crossing.borders.every((b) => b !== null));
  assert.ok(at(2, 0)!.spillRight >= 2);
});

test('the whole sheet, then rows and columns: fast, and only a few cells', () => {
  const m = made();
  for (let r = 0; r < 2000; r++) m.sheet.grid.set(r, 0, Kind.Number, r, 0);
  const start = performance.now();
  m.format(ALL, { font: 'Arial' });
  m.format(rows(0), { bold: true });
  m.format(cols(3), { fill: 0xff0000 });
  m.format(rows(5, 200_000), { italic: true });
  m.format(ALL, { size: 12 });
  has(m.look(900, 9000), { font: 'Arial', italic: true, size: 12, fill: null }, 'a row');
  has(m.look(900, 3), { font: 'Arial', italic: true, size: 12, fill: 0xff0000 }, 'a crossing');
  assert.ok(cellsHeld(m.sheet) < 2000 + 200_010, String(cellsHeld(m.sheet)));
  assert.ok(performance.now() - start < 5000, `${performance.now() - start} ms`);
});

test('a format on whole rows or columns is never refused, and takes few cells however many cross', () => {
  // Columns A to E filled, then every row but the header.
  const m = made();
  m.format(cols(0, 4), { fill: 0xffff00 });
  assert.equal(m.format(rows(1, MAX_ROWS - 1), { fill: 0xff0000 }).message, undefined);
  for (const [r, c, fill] of [[0, 0, 0xffff00], [0, 9, null], [1, 0, 0xff0000], [900_000, 4, 0xff0000], [900_000, 900, 0xff0000]] as const) assert.equal(m.look(r, c).fill, fill, `${r}, ${c}`);
  // Every row first, then five columns at once, then the rows again.
  const n = made();
  n.format(rows(0, MAX_ROWS - 2), { bold: true });
  assert.equal(n.format(cols(0, 4), { fill: 0xffff00 }).message, undefined);
  assert.equal(n.format(rows(3, MAX_ROWS - 1), { italic: true }).message, undefined);
  has(n.look(2, 0), { bold: true, italic: false, fill: 0xffff00 }, 'above');
  has(n.look(800_000, 4), { bold: true, italic: true, fill: 0xffff00 }, 'a crossing');
  has(n.look(800_000, 5), { bold: true, italic: true, fill: null }, 'beside it');
  // Half the rows, then more columns than cells could be held for.
  const half = made();
  half.format(rows(0, 499_999), { bold: true });
  assert.equal(half.format([cols(30), cols(0, 20)], { fill: 0xff0000 }).message, undefined);
  has(half.look(600_000, 30), { bold: false, fill: 0xff0000 }, 'below the rows');
  has(half.look(5, 30), { bold: true, fill: 0xff0000 }, 'a crossing in the rows');
  for (const x of [m, n]) assert.ok(cellsHeld(x.sheet) < 100_000, String(cellsHeld(x.sheet)));
  // A box too large for a cell each is refused as before, before anything has changed.
  const box1 = made();
  assert.equal(box1.format([cols(1), box(1, 0, MAX_ROWS - 1, 9)], { bold: true }).message, 'too many cells');
  assert.equal(box1.look(0, 1).bold, false);
});

test('a cell never takes a look nobody gave it, however many cells must be held', () => {
  // A to AD plain, the rest grey, then 150,000 rows bold.
  const m = made();
  m.format(cols(30, MAX_COLUMNS - 1), { fill: 0x808080 });
  assert.equal(m.format(rows(1, 150_000), { bold: true }).message, undefined);
  for (const row of [1, 5, 70_000, 150_000]) {
    has(m.look(row, 2), { bold: true, fill: null }, `plain, row ${row}`);
    has(m.look(row, 30), { bold: true, fill: 0x808080 }, `grey, row ${row}`);
  }
  has(m.look(0, 2), { bold: false, fill: null }, 'above');
  // Columns alike share what they hold, and one typed in is its own.
  const chunk = (col: number) => [...m.sheet.grid.columns[col]!.chunks(8192, 8193)][0].chunk;
  assert.equal(chunk(2), chunk(29));
  m.type(8200, 2, 'x');
  assert.equal(m.sheet.grid.filled(8200, 3), false);
  m.format(rows(1, 150_000), { italic: true });
  assert.equal(chunk(3), chunk(29), 'still, after another format');
  // Formats cleared from half a million rows of ten formatted columns.
  const n = made();
  n.format(ALL, { bold: true });
  n.format(cols(0, 9), { numFmt: CURRENCY });
  assert.equal(n.edit({ kind: 'clear', ranges: [box(0, 0, 499_999, 9)], what: 'formats' }).message, undefined);
  has(n.look(400_000, 3), { bold: false, numFmt: 'General' }, 'cleared');
  has(n.look(500_000, 3), { bold: true, numFmt: CURRENCY }, 'below');
  has(n.look(5, 20), { bold: true, numFmt: 'General' }, 'beside');
  // Twenty columns over 300,000 banded rows, as a file has them.
  const banded = made();
  banded.format(rows(0), { fill: 0xffff00 });
  const band = banded.sheet.rowStyles.get(0)!;
  for (let r = 0; r < 600_000; r += 2) banded.sheet.rowStyles.set(r, band);
  assert.equal(banded.format(cols(10, 29), { bold: true }).message, undefined);
  has(banded.look(400_000, 12), { bold: true, fill: 0xffff00 }, 'on a band');
  has(banded.look(400_001, 12), { bold: true, fill: null }, 'between bands');
});

test('a format that would hold too many cells is refused whole, and contents are cleared all the same', () => {
  const m = made();
  m.type(5, 60, 'x');
  for (let c = 0; c < 100; c++) m.format(cols(c), { fill: 0x100000 + c });
  const before = { held: cellsHeld(m.sheet), rows: [...m.sheet.rowStyles], cols: [...m.sheet.colStyles], extent: [m.sheet.grid.rows, m.sheet.grid.cols] };
  const same = () => assert.deepEqual({ held: cellsHeld(m.sheet), rows: [...m.sheet.rowStyles], cols: [...m.sheet.colStyles], extent: [m.sheet.grid.rows, m.sheet.grid.cols] }, before);
  // The first range could be made: it is taken back with the second.
  assert.equal(m.format([rows(700_000), box(5, 60), rows(0, 499_999)], { bold: true }).message, 'too many cells');
  same();
  assert.equal(m.look(5, 60).bold, false);
  assert.equal(m.edit({ kind: 'link', range: rows(0, 499_999), link: { target: 'https://example.com' }, text: 'no' }).message, 'too many cells');
  same();
  assert.equal(m.sheet.links.length, 0);
  // 25 million cells made plain, in half of the formatted columns.
  for (const [row, col] of [[5, 1], [9, 1]]) m.type(row, col, 'text');
  const box1 = box(1, 0, 500_000, 49);
  const formats = m.edit({ kind: 'clear', ranges: [box1], what: 'formats' });
  assert.deepEqual([formats.message, formats.ranges.length], ['too many cells', 0]);
  assert.equal(m.edit({ kind: 'clear', ranges: [box1], what: 'all' }).message, 'too many cells');
  assert.equal(m.sheet.grid.filled(5, 1), false);
  assert.equal(m.look(5, 1).fill, 0x100001, 'its format stays');
  m.history.undo();
  assert.equal(m.shown(5, 1), 'text');
  assert.equal(m.edit({ kind: 'clear', ranges: [box1], what: 'contents' }).message, undefined);
  assert.equal(m.sheet.grid.filled(9, 1), false);
});

test('undo of a format, a Delete or a link holds only the columns it changed, and no copy of the formulas', () => {
  const m = made();
  for (let c = 1; c <= 20; c++) {
    const column = m.sheet.grid.column(c);
    for (let r = 0; r < 50; r++) {
      column.addFormula(r, { text: `A${r + 1}*${r % 7}+${c}`, originRow: r, originCol: c, kind: 'normal', shared: -1 });
      m.sheet.grid.set(r, c, Kind.Number, 1, 0);
    }
  }
  m.type(60, 0, 'x');
  const formulas = m.sheet.grid.columns.map((c) => c!.formulas);
  type Held = { sheet: { columns: Map<number, { formulas: unknown } | null> } };
  const last = () => (m.history as unknown as { undoStack: { before: Held; after: Held }[] }).undoStack.at(-1)!;
  const holds = (expected: number[], message: string) => {
    const { before, after } = last();
    for (const side of [before, after]) {
      assert.deepEqual([...side.sheet.columns.keys()], expected, message);
      for (const [c, state] of side.sheet.columns) assert.equal(state!.formulas, formulas[c], message);
    }
  };
  m.edit({ kind: 'clear', ranges: [box(60, 0)], what: 'contents' });
  holds([0], 'Delete');
  m.edit({ kind: 'clear', ranges: [box(70, 0, 80, 20)], what: 'contents' });
  holds([], 'Delete on empty cells');
  m.format(box(0, 3), { bold: true });
  holds([3], 'a cell');
  m.edit({ kind: 'link', range: box(1, 4), link: { target: 'https://example.com' } });
  holds([4], 'a link');
  m.format(rows(70), { bold: true });
  holds([], 'a row with no cells');
  m.format(cols(5), { bold: true });
  holds([5], 'a column');
  // Moved by an edit, the formulas undo holds stay as they were.
  const text = () => m.sheet.grid.columns[7]!.formulas.map((f) => `${f.first} ${f.last} ${f.originRow} ${f.originCol} ${f.text}`);
  const was = text();
  m.edit({ kind: 'insertRows', at: 10, count: 2 });
  m.edit({ kind: 'insertColumns', at: 3, count: 1 });
  m.edit({ kind: 'deleteRows', at: 4, count: 3 });
  for (let i = 0; i < 3; i++) m.history.undo();
  assert.deepEqual(text(), was);
});

test('on a protected sheet a locked header row is refused past the last used column, unlocked rows below it not', () => {
  const m = made();
  m.type(0, 0, 'h');
  m.format(ALL, { locked: false });
  m.format(rows(0), { locked: true });
  m.edit({ kind: 'protect', on: true, password: '' } as EditOp);
  assert.equal(m.type(0, 25, 'x').message, 'sheetProtected');
  assert.equal(m.type(5, 25, 'x').message, undefined);
  const n = made();
  n.type(0, 0, 'h');
  n.format(rows(1, 20), { locked: false });
  n.edit({ kind: 'protect', on: true, password: '' } as EditOp);
  assert.equal(n.type(0, 25, 'x').message, 'sheetProtected');
  assert.equal(n.type(5, 25, 'x').message, undefined);
  assert.equal(n.edit({ kind: 'input', range: box(5, 25, 40, 25), text: 'x' }).message, 'sheetProtected');
});

test('a row inserted above rows filled to the sheet’s end is not filled', () => {
  for (const at of [0, 1]) {
    const m = made();
    m.type(0, 0, 'h');
    m.format(cols(0, 4), { numFmt: CURRENCY });
    m.format(rows(1, MAX_ROWS - 1), { fill: 0xffff00 });
    m.edit({ kind: 'insertRows', at, count: 1 });
    for (const col of [0, 2, 9, 9000]) has(m.look(at, col), { fill: null, numFmt: col < 5 ? CURRENCY : 'General' }, `row ${at}, column ${col}`);
    has(m.look(2, 9), { fill: 0xffff00 }, 'the rows below');
    m.history.undo();
    has(m.look(1, 9), { fill: 0xffff00 }, 'undone');
  }
  // One among them is filled, and so is one above a bold header on a sheet filled whole.
  const m = made();
  m.format(ALL, { fill: 0xffff00 });
  m.format(rows(0), { bold: true });
  m.edit({ kind: 'insertRows', at: 0, count: 1 });
  has(m.look(0, 9), { fill: 0xffff00, bold: false }, 'above a header');
});

test('clearing a large part of formatted columns clears it, contents too', () => {
  for (const what of ['all', 'formats', 'contents'] as const) {
    const m = made();
    m.type(0, 0, 'Name');
    m.type(5, 0, 'x');
    m.format(cols(0, 9), { fill: 0xffff00 });
    assert.equal(m.edit({ kind: 'clear', ranges: [box(1, 0, MAX_ROWS - 1, 9)], what }).message, undefined, what);
    assert.equal(m.sheet.grid.filled(5, 0), what === 'formats', what);
    assert.equal(m.look(5, 0).fill, what === 'contents' ? 0xffff00 : null, what);
    assert.equal(m.look(700_000, 9).fill, what === 'contents' ? 0xffff00 : null, what);
    assert.equal(m.look(0, 9).fill, 0xffff00, what);
    assert.ok(cellsHeld(m.sheet) < 100, what);
    m.history.undo();
    assert.equal(m.sheet.grid.filled(5, 0), true);
    assert.equal(m.look(700_000, 9).fill, 0xffff00);
  }
});

test('undo and redo past a format keep what was typed since', () => {
  const m = made();
  m.type(0, 1, 'one');
  m.type(1, 1, 'two');
  m.format(box(8, 2), { bold: true });
  for (let i = 0; i < 3; i++) m.history.undo();
  for (let i = 0; i < 3; i++) m.history.redo();
  assert.deepEqual([m.shown(0, 1), m.shown(1, 1)], ['one', 'two']);
});

test('any run of edits, undone and redone, leaves the cells a plain table of them would', () => {
  const N = 9;
  type Table = { text: string; style: number }[][];
  const none = { top: false, bottom: false, left: false, right: false };
  for (let round = 0; round < 150; round++) {
    let seed = round * 7919 + 1;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const m = made();
    const sees = (): Table => Array.from({ length: N }, (_, r) => Array.from({ length: N }, (_, c) => ({ text: m.sheet.grid.filled(r, c) ? m.book.strings.get(m.sheet.grid.columns[c]!.value(r)) : '', style: m.sheet.styleAt(r, c) })));
    let table = sees();
    const states = [table];
    let at = 0;
    const log: string[] = [];
    const check = () => assert.deepEqual(sees(), states[at], `round ${round}: ${log.join('; ')}`);
    for (let step = 0; step < 14; step++) {
      const kind = random(10);
      if (kind < 3) {
        if (kind < 2 ? at === 0 : at === states.length - 1) continue;
        log.push(kind < 2 ? 'undo' : 'redo');
        if (kind < 2) (m.history.undo(), at--);
        else (m.history.redo(), at++);
        check();
        continue;
      }
      const a = random(6);
      const range = [cols(a, a + random(3)), rows(a, a + random(3)), ALL, box(a, random(6), a + random(3), 7)][random(4)];
      table = states[at].map((row) => row.map((cell) => ({ ...cell })));
      const each = (r: CellRange, change: (cell: Table[0][0]) => void) => table.forEach((row, i) => row.forEach((cell, j) => i >= r.r0 && i <= r.r1 && j >= r.c0 && j <= r.c1 && change(cell)));
      if (kind < 6) {
        const [row, col, text] = [random(N), random(N), `t${step}`];
        log.push(`type ${row},${col}`);
        m.type(row, col, text);
        each(box(row, col), (cell) => (cell.text = text));
      } else if (kind < 7) {
        const what = (['contents', 'formats', 'all'] as const)[random(3)];
        log.push(`clear ${what} ${JSON.stringify(range)}`);
        m.edit({ kind: 'clear', ranges: [range], what });
        each(range, (cell) => {
          if (what !== 'formats') cell.text = '';
          if (what !== 'contents') cell.style = 0;
        });
      } else {
        const change: StyleChange = [{ bold: true }, { bold: false }, { fill: 0xff0000 }, { numFmt: CURRENCY }][random(4)];
        log.push(`format ${JSON.stringify(range)} ${JSON.stringify(change)}`);
        m.format(range, change);
        each(range, (cell) => (cell.style = restyle(m.book.styles, cell.style, change, none, null)));
      }
      states.length = ++at;
      states.push(table);
      check();
    }
    while (at > 0) (m.history.undo(), at--, check());
    while (at < states.length - 1) (m.history.redo(), at++, check());
  }
});

test('a format reaching every column leaves undo and inserted rows light', () => {
  const m = made();
  m.type(0, 0, 'x');
  m.format(rows(0), { bold: true });
  m.format(cols(1, MAX_COLUMNS - 1), { fill: 0xffff00 });
  has(m.look(0, 500), { bold: true, fill: 0xffff00 }, 'the crossing');
  const start = performance.now();
  for (let i = 0; i < 20; i++) m.edit({ kind: 'insertRows', at: 5, count: 1 });
  assert.ok(performance.now() - start < 1500, `${performance.now() - start} ms`);
  assert.ok(m.sheet.grid.columns.filter(Boolean).length < 10, 'no column of cells for each column');
  // A column no edit touches costs undo a reference to the snapshot it has.
  const column = m.sheet.grid.column(0);
  assert.equal(column.snapshot(), column.snapshot());
  column.set(9, Kind.Number, 1, 0);
  const later = new Column();
  later.restore(column.snapshot());
  assert.equal(later.kind(9), Kind.Number);
});

test('cells held only for their look are not part of the data copied, exported or read elsewhere', async () => {
  const m = made();
  m.type(0, 0, 'Name');
  m.type(1, 0, '5');
  m.format(cols(8), { fill: 0xffff00 });
  m.format(rows(0), { bold: true });
  m.format(rows(30), { bold: true });
  assert.ok(m.sheet.grid.rows > 30, 'crossings are held');
  assert.equal(copyRange(m.book, m.sheet, cols(0)).text.trimEnd().split(/\r?\n/).length, 2);
  const csv = writeDelimitedSheet(m.book, { kind: 'csv', delimiter: ',', encoding: 'utf-8', bom: false, lineEnding: '\n', trailingNewline: true, widths: [] } as unknown as DelimitedFormat);
  assert.equal(new TextDecoder().decode(csv.bytes), 'Name\n5\n');
  const live = await sheetResult(await writeWorkbook(m.book), '');
  assert.ok('rows' in live);
  assert.deepEqual([live.rows.length, live.rows[0].length], [2, 1]);
  assert.deepEqual(m.sheet.grid.filledExtent(), { rows: 2, cols: 1 });
});

test('a link on a whole row leaves nothing behind when undone, and too large a one is refused whole', () => {
  const m = made();
  m.type(9, 0, 'x');
  m.format(cols(1, 6000), { fill: 0xffff00 });
  const held = cellsHeld(m.sheet);
  m.edit({ kind: 'link', range: rows(2), link: { target: 'https://example.com' } });
  has(m.look(2, 5000), { underline: true, fill: 0xffff00 }, 'linked');
  m.history.undo();
  assert.equal(cellsHeld(m.sheet), held);
  has(m.look(2, 5000), { underline: false, fill: 0xffff00 }, 'undone');
  assert.equal(m.edit({ kind: 'link', range: box(0, 0, MAX_ROWS - 2, 9), link: { target: 'https://example.com' } }).message, 'too many cells');
  assert.equal(m.sheet.links.length, 0);
});

test('a pivot refreshed keeps the format that came last where a row and column cross', () => {
  const m = made();
  [['k', 'n'], ['a', '1'], ['b', '2']].forEach((row, r) => row.forEach((text, c) => m.type(r, c, text)));
  m.edit({ kind: 'insertPivot', range: box(0, 0, 2, 1), choice: { filters: [], cols: [], rows: [0], values: [{ field: 1, subtotal: 'sum' }] } } as unknown as EditOp);
  const sheet = m.book.sheets[0] as Worksheet;
  assert.equal(sheet.pivots.length, 1);
  m.format(rows(3), { fill: 0xff0000 });
  m.format(cols(1), { fill: 0xffff00 });
  assert.equal(lookAt(m.book, sheet, 3, 1).fill, 0xffff00);
  m.edit({ kind: 'refreshPivots' } as EditOp);
  assert.equal(lookAt(m.book, sheet, 3, 1).fill, 0xffff00);
  assert.equal(lookAt(m.book, sheet, 3, 0).fill, 0xff0000);
});

test('a what-if tries its values with the look the empty cell has', () => {
  const m = made();
  m.type(1, 0, '=A1*2');
  m.format(cols(0), { numFmt: CURRENCY });
  const engine = new Engine(m.book);
  engine.recalculateAll();
  const tried = new Set<number>();
  const { grid } = m.sheet;
  const set = grid.set.bind(grid);
  grid.set = (row, col, kind, value, style) => {
    if (row === 0 && kind === Kind.Number) tried.add(style);
    set(row, col, kind, value, style);
  };
  const result = goalSeek(engine, m.sheet, 0, { row: 1, col: 0 }, 30, { row: 0, col: 0 });
  assert.ok(Math.abs(result.value - 15) < 1e-6);
  assert.deepEqual([...tried], [m.sheet.colStyles.get(0)]);
});

/** A saved workbook's sheet XML, and the workbook read back. */
async function saved(book: Workbook): Promise<{ xml: string; book: Workbook; sheet: Worksheet; bytes: Uint8Array }> {
  const bytes = await writeWorkbook(book);
  const back = await readWorkbook(bytes);
  return { xml: await ZipArchive.read(bytes).entries.get('xl/worksheets/sheet1.xml')!.text(), book: back, sheet: back.sheets[0] as Worksheet, bytes };
}

test('saved and opened again: columns in <cols>, rows with customFormat, crossings as cells', async () => {
  const m = made();
  m.format(cols(1, 2), { numFmt: CURRENCY });
  m.format(rows(3), { bold: true });
  const column = m.sheet.colStyles.get(1)!;
  const row = m.sheet.rowStyles.get(3)!;
  const { xml, book, sheet } = await saved(m.book);
  assert.match(xml, new RegExp(`<cols><col min="2" max="3" width="[\\d.]+" style="${column}"/></cols>`));
  assert.match(xml, new RegExp(`<row r="4" s="${row}" customFormat="1"><c r="B4" s="(\\d+)"/><c r="C4" s="\\1"/></row>`));
  assert.equal(xml.match(/<c /g)!.length, 2);
  assert.equal(xml.match(/<row /g)!.length, 1);
  has(lookAt(book, sheet, 3, 1), { numFmt: CURRENCY, bold: true }, 'the crossing');
  has(lookAt(book, sheet, 3, 7), { numFmt: 'General', bold: true }, 'the row');
  has(lookAt(book, sheet, 90, 2), { numFmt: CURRENCY, bold: false }, 'the column');
  // Still not a width a person set: a wide value typed later may widen it.
  assert.equal(sheet.colSizes.custom(1), false);
  new History(book).apply(0, { kind: 'input', range: box(90, 2), text: '7' });
  assert.equal(displayText(book, Kind.Number, 7, sheet.grid.columns[2]!.style(90)).text, '$7.00');
});

test('a whole sheet’s format is one <col>, and is read back, with a width of its own too', async () => {
  const m = made();
  m.format(ALL, { bold: true });
  const { xml, book, sheet } = await saved(m.book);
  assert.match(xml, /<cols><col min="1" max="16384" [^>]*style="\d+"\/><\/cols><sheetData><\/sheetData>/);
  assert.equal(lookAt(book, sheet, 77, 77).bold, true);
  // As Excel writes it when every column's width was set as well.
  m.edit({ kind: 'columnWidth', cols: Array.from({ length: MAX_COLUMNS }, (_, c) => c), size: 90 });
  const wide = await saved(m.book);
  assert.match(wide.xml, /<col min="1" max="16384" [^>]*customWidth="1"/);
  assert.equal(lookAt(wide.book, wide.sheet, 77, 77).bold, true);
  assert.equal(wide.sheet.colSizes.size(77), 90);
});

test('a width given to every column is there after a second save', async () => {
  const m = made();
  m.type(0, 0, 'a');
  m.format(ALL, { bold: true });
  m.edit({ kind: 'columnWidth', cols: Array.from({ length: MAX_COLUMNS }, (_, c) => c), size: 90 });
  const once = await saved(m.book);
  new History(once.book).apply(0, { kind: 'input', range: box(1, 1), text: 'x' });
  const twice = await saved(once.book);
  assert.deepEqual([once.sheet.colSizes.size(5), twice.sheet.colSizes.size(5)], [90, 90]);
});

test('a cell made plain in a formatted column stays plain when saved', async () => {
  const m = made();
  m.format(cols(1), { bold: true });
  m.edit({ kind: 'clear', ranges: [box(4, 1)], what: 'formats' });
  const { xml, book, sheet } = await saved(m.book);
  assert.match(xml, /<c r="B5"\/>/);
  assert.equal(lookAt(book, sheet, 4, 1).bold, false);
  assert.equal(lookAt(book, sheet, 5, 1).bold, true);
});

test('crossing cells do not add pages to a print', () => {
  const m = made();
  m.type(0, 0, 'x');
  m.format(cols(60), { fill: 0xff0000 });
  m.format(rows(0), { bold: true });
  assert.equal(printLayout(m.book, m.sheet, 0, DEFAULT_PAGE_SETUP).pages.length, 1);
  // Nor one that shows its row's border and its column's fill at once.
  const both = made();
  both.type(0, 0, 'x');
  both.format(cols(60), { fill: 0xffff00 });
  both.format(rows(0), { border: 'all' });
  both.format(rows(500), { border: 'bottom' });
  assert.equal(printLayout(both.book, both.sheet, 0, DEFAULT_PAGE_SETUP).pages.length, 1);
});

test('a sheet as Excel writes one, with column and row styles and their crossings, is read and filled in the same way', () => {
  const m = made();
  const plain = { top: false, bottom: false, left: false, right: false };
  const currency = restyle(m.book.styles, 0, { numFmt: CURRENCY }, plain, null);
  const bold = restyle(m.book.styles, 0, { bold: true }, plain, null);
  const both = restyle(m.book.styles, currency, { bold: true }, plain, null);
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:C3"/><sheetFormatPr defaultRowHeight="15" x14ac:dyDescent="0.25"/>` +
    `<cols><col min="2" max="2" width="9.140625" style="${currency}"/><col min="3" max="3" width="20.7109375" style="${currency}" customWidth="1"/></cols><sheetData>` +
    `<row r="1" spans="1:3" x14ac:dyDescent="0.25"><c r="A1"><v>1</v></c><c r="B1" s="${currency}"><v>2</v></c></row>` +
    `<row r="3" spans="1:3" s="${bold}" customFormat="1" x14ac:dyDescent="0.25"><c r="B3" s="${both}"/><c r="C3" s="${both}"/></row>` +
    `</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
  const scanner = new SheetScanner(m.sheet, m.book.strings);
  scanner.push(new TextEncoder().encode(xml));
  scanner.finish();
  readAround(m.sheet, parseAround(scanner.prefix[0], scanner.suffix[0]));
  assert.deepEqual([m.sheet.colSizes.custom(1), m.sheet.colSizes.custom(2)], [false, true]);
  m.type(1, 1, '3');
  assert.equal(m.shown(1, 1), '$3.00');
  m.type(2, 1, '4');
  has(m.look(2, 1), { bold: true, numFmt: CURRENCY }, 'the crossing');
  m.type(2, 0, '5');
  has(m.look(2, 0), { bold: true, numFmt: 'General' }, 'the row');
  m.format(cols(1), { bold: false });
  has(m.look(2, 1), { bold: false, numFmt: CURRENCY }, 'the column formatted after the row');
});
