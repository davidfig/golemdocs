// Whose a cell is: a dynamic array's cells stay its own through edits that write nothing in them, and through undo and redo,
// while something typed among them blocks it (#SPILL!) until it is gone. Through the sheet worker, as the page drives it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Workbook } from '../src/sheet/model/workbook.ts';
import { Worksheet } from '../src/sheet/model/worksheet.ts';
import type { EditOp, FromWorker, ToWorker } from '../src/sheet/protocol.ts';
import { parseRange } from '../src/sheet/refs.ts';
import { writeWorkbook } from '../src/sheet/xlsx/write.ts';

const at = (name: string) => parseRange(name)!;

const inbox: FromWorker[] = [];
Object.assign(globalThis, { self: globalThis, postMessage: (m: FromWorker) => void inbox.push(m) });
await import('../src/sheet/worker.ts');

let ids = 0;
async function ask(m: { t: 'edit' | 'undo' | 'redo' | 'cell' | 'save'; [key: string]: unknown }): Promise<FromWorker> {
  const id = ++ids;
  await (globalThis as unknown as { onmessage: (e: { data: ToWorker }) => Promise<void> }).onmessage({ data: { ...m, id } as unknown as ToWorker });
  const answer = inbox.find((x) => 'id' in x && x.id === id);
  inbox.length = 0;
  assert.ok(answer && answer.t !== 'error', JSON.stringify(answer));
  return answer;
}
async function open(file: Uint8Array): Promise<void> {
  await (globalThis as unknown as { onmessage: (e: { data: ToWorker }) => Promise<void> }).onmessage({ data: { t: 'open', name: 'a.xlsx', bytes: file.slice().buffer, image: null } });
}
async function save(): Promise<Uint8Array> {
  const saved = await ask({ t: 'save' });
  assert.ok(saved.t === 'saved');
  return new Uint8Array(saved.file);
}
const edit = (op: EditOp, sheet = 0) => ask({ t: 'edit', sheet, op });
const type = (name: string, text: string): EditOp => ({ kind: 'input', range: at(name), text });
const clear = (name: string, what: 'contents' | 'formats' = 'contents'): EditOp => ({ kind: 'clear', ranges: [at(name)], what });
const bold = (name: string): EditOp => ({ kind: 'format', ranges: [at(name)], change: { bold: true } });

/** What cells show, one after another ('.' when empty): `C1:D3` row by row, rows apart by `/`. */
async function shows(name: string, sheet = 0): Promise<string> {
  const { r0, c0, r1, c1 } = at(name);
  const rows: string[] = [];
  for (let row = r0; row <= r1; row++) {
    const cells: string[] = [];
    for (let col = c0; col <= c1; col++) {
      const cell = await ask({ t: 'cell', sheet, row, col });
      assert.ok(cell.t === 'cell');
      cells.push(cell.content.display || '.');
    }
    rows.push(cells.join(' '));
  }
  return rows.join(' / ');
}

/** A new workbook of two sheets with A1:B3 filled, and a formula in C1. */
async function sheet(formula: string): Promise<void> {
  const book = new Workbook();
  book.sheets.push(new Worksheet('One', 1), new Worksheet('Two', 2));
  await open(await writeWorkbook(book));
  await edit({ kind: 'paste', at: { row: 0, col: 0 }, rows: [['5', '1'], ['6', '2'], ['7', '3']] });
  await edit(type('C1', formula));
}

const ONE = '=UNIQUE(A1:A3)';
const TWO = '=SORT(A1:B3)';

/** Edits made one after another, and what the cells show after each; then all undone and done again, twice, a step at a time. */
const CASES: [string, string, string, string, [EditOp, string][]][] = [
  // What writes nothing in a cell leaves it whose it was.
  ['bold on a spilled cell', ONE, 'C1:C4', '5 / 6 / 7 / .', [[bold('C2'), '5 / 6 / 7 / .']]],
  ['bold on all of them', ONE, 'C1:C4', '5 / 6 / 7 / .', [[bold('C1:C3'), '5 / 6 / 7 / .']]],
  ['bold on their column', TWO, 'C1:D4', '5 1 / 6 2 / 7 3 / . .', [[bold('D1:D1048576'), '5 1 / 6 2 / 7 3 / . .']]],
  ['bold elsewhere', ONE, 'C1:C4', '5 / 6 / 7 / .', [[bold('F1'), '5 / 6 / 7 / .']]],
  ['formats cleared', ONE, 'C1:C4', '5 / 6 / 7 / .', [[bold('C1:C3'), '5 / 6 / 7 / .'], [clear('C1:C3', 'formats'), '5 / 6 / 7 / .']]],
  ['formats pasted', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'pasteCells', from: 0, source: at('F1'), at: { row: 1, col: 2 }, what: 'formats', transpose: false }, '5 / 6 / 7 / .']]],
  ['a link', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'link', range: at('C2'), link: { target: 'https://example.com/' } }, '5 / 6 / 7 / .']]],
  ['a note', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'note', row: 1, col: 2, text: 'six', author: 'Ada' }, '5 / 6 / 7 / .']]],
  ['a row’s height', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'rowHeight', rows: [1], size: 40 }, '5 / 6 / 7 / .']]],
  ['frozen rows', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'freeze', pane: { rows: 1, cols: 0 } }, '5 / 6 / 7 / .']]],
  ['a sort elsewhere', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('F2', '1'), '5 / 6 / 7 / .'], [type('F1', '2'), '5 / 6 / 7 / .'], [{ kind: 'sort', range: at('F1:F2'), keys: [{ col: 5, descending: false }], header: false }, '5 / 6 / 7 / .']]],
  ['a sheet added', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'addSheet', at: 2, name: 'New' }, '5 / 6 / 7 / .']]],
  ['a sheet deleted', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'deleteSheet', sheet: 1 }, '5 / 6 / 7 / .']]],
  // What is written among them blocks it, and gone, no longer.
  ['a value typed', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('C2', '99'), '#SPILL! / 99 / . / .'], [clear('C2'), '5 / 6 / 7 / .']]],
  ['the value it had typed', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('C2', '6'), '#SPILL! / 6 / . / .'], [bold('C2'), '#SPILL! / 6 / . / .']]],
  ['two values typed', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('C2', '99'), '#SPILL! / 99 / . / .'], [type('C3', '98'), '#SPILL! / 99 / 98 / .'], [clear('C2'), '#SPILL! / . / 98 / .'], [clear('C3'), '5 / 6 / 7 / .']]],
  ['a value typed in another of its columns', TWO, 'C1:D3', '5 1 / 6 2 / 7 3', [[type('D2', '99'), '#SPILL! . / . 99 / . .'], [clear('D2'), '5 1 / 6 2 / 7 3']]],
  ['a value pasted', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'pasteCells', from: 0, source: at('A1'), at: { row: 1, col: 2 }, what: 'values', transpose: false }, '#SPILL! / 5 / . / .']]],
  ['a link with a text', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'link', range: at('C2'), link: { target: 'https://example.com/' }, text: 'here' }, '#SPILL! / here / . / .']]],
  ['cells merged', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'merge', range: at('C2:C3') }, '#SPILL! / 6 / . / .']]],
  ['a cell cut and pasted among them', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('F1', '9'), '5 / 6 / 7 / .'], [{ kind: 'moveCells', from: 0, source: at('F1'), at: { row: 1, col: 2 } }, '#SPILL! / 9 / . / .'], [{ kind: 'moveCells', from: 0, source: at('C2'), at: { row: 0, col: 5 } }, '5 / 6 / 7 / .']]],
  ['the formula cut alone', ONE, 'C1:D4', '5 . / 6 . / 7 . / . .', [[{ kind: 'moveCells', from: 0, source: at('C1'), at: { row: 1, col: 3 } }, '. . / . 5 / . 6 / . 7']]],
  // Cleared with what blocks it, cells that were empty are filled: undone, they are empty again.
  ...([
    ['the cell beside it', 'D1:E1', 'contents'],
    ['all of their columns', 'D1:E1048576', 'contents'],
    ['the rest of the row', 'D1:XFD1', 'contents'],
    ['the cell beside it, formats too', 'D1:E1', 'all'],
  ] as const).flatMap(([name, cells, what]) =>
    ['x', '=1+1'].map((text): (typeof CASES)[number] => [`${text}, which blocks it, cleared with ${name}`, '=SEQUENCE(1,3)', 'C1:F1', '1 2 3 .', [[type('D1', text), `#SPILL! ${text === 'x' ? text : '2'} . .`], [{ kind: 'clear', ranges: [at(cells)], what }, '1 2 3 .']]]),
  ),
  // It grows, shrinks and goes, and comes back.
  ['a value under it when it grows', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('C3', 'x'), '#SPILL! / . / x / .'], [type('A3', '6'), '5 / 6 / x / .'], [type('A3', '8'), '#SPILL! / . / x / .']]],
  ['the formula cleared', TWO, 'C1:D3', '5 1 / 6 2 / 7 3', [[clear('C1'), '. . / . . / . .']]],
  ['all of it cleared', TWO, 'C1:D3', '5 1 / 6 2 / 7 3', [[clear('C1:D3'), '. . / . . / . .']]],
  ['one like it in each row under it', '=UNIQUE(A1:B1)', 'C1:E3', '5 1 . / . . . / . . .', [[{ kind: 'fill', source: at('C1'), target: at('C1:C3') }, '5 1 . / 6 2 . / 7 3 .'], [type('D2', 'x'), '5 1 . / #SPILL! x . / 7 3 .'], [clear('D2'), '5 1 . / 6 2 . / 7 3 .']]],
  // Rows and columns: it goes along, with what is typed under it left alone.
  ['a row inserted above', ONE, 'C1:C5', '5 / 6 / 7 / . / .', [[type('C4', 'x'), '5 / 6 / 7 / x / .'], [{ kind: 'insertRows', at: 0, count: 1 }, '. / 5 / 6 / 7 / x']]],
  ['a row inserted in it', ONE, 'C1:C5', '5 / 6 / 7 / . / .', [[{ kind: 'insertRows', at: 1, count: 1 }, '5 / 0 / 6 / 7 / .']]],
  ['a row inserted below, then it is blocked', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'insertRows', at: 8, count: 1 }, '5 / 6 / 7 / .'], [type('C3', 'x'), '#SPILL! / . / x / .'], [{ kind: 'insertRows', at: 0, count: 1 }, '. / #SPILL! / . / x'], [clear('C4'), '. / 5 / 6 / 7']]],
  ['its first row deleted', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('C4', 'x'), '5 / 6 / 7 / x'], [{ kind: 'deleteRows', at: 0, count: 1 }, '. / . / x / .']]],
  ['its second row deleted', ONE, 'C1:C4', '5 / 6 / 7 / .', [[type('C4', 'x'), '5 / 6 / 7 / x'], [{ kind: 'deleteRows', at: 1, count: 1 }, '5 / 7 / x / .']]],
  ['its first column deleted', TWO, 'C1:D3', '5 1 / 6 2 / 7 3', [[type('E1', 'x'), '5 1 / 6 2 / 7 3'], [{ kind: 'deleteColumns', at: 2, count: 1 }, '. x / . . / . .']]],
  ['a column inserted in it', TWO, 'C1:E3', '5 1 . / 6 2 . / 7 3 .', [[{ kind: 'insertColumns', at: 3, count: 1 }, '5 1 . / 6 2 . / 7 3 .']]],
  ['the column of what blocks it deleted', '=A1:B3', 'C1:E3', '5 1 . / 6 2 . / 7 3 .', [[type('D2', 'x'), '#SPILL! . . / . x . / . . .'], [{ kind: 'deleteColumns', at: 3, count: 1 }, '5 1 . / 6 2 . / 7 3 .']]],
  ['the rows of what blocks it deleted', '=SEQUENCE(3)', 'C1:C5', '1 / 2 / 3 / . / .', [[type('C2', 'x'), '#SPILL! / x / . / . / .'], [{ kind: 'deleteRows', at: 1, count: 2 }, '1 / 2 / 3 / . / .']]],
  ['its last rows deleted', '=SEQUENCE(4)', 'C1:C5', '1 / 2 / 3 / 4 / .', [[{ kind: 'deleteRows', at: 2, count: 2 }, '1 / 2 / 3 / 4 / .']]],
  ['its last rows deleted, with a value under them', '=SEQUENCE(3)', 'C1:C5', '1 / 2 / 3 / . / .', [[type('C4', 'x'), '1 / 2 / 3 / x / .'], [{ kind: 'deleteRows', at: 1, count: 2 }, '#SPILL! / x / . / . / .']]],
  // Filled from, a cell is only read.
  ['a cell of it filled to the right', ONE, 'C1:E3', '5 . . / 6 . . / 7 . .', [[{ kind: 'fill', source: at('C2'), target: at('C2:E2') }, '5 . . / 6 6 6 / 7 . .']]],
  ['a cell of it filled to the left', '=UNIQUE(F1:F3)', 'C1:E3', '0 . . / . . . / . . .', [[type('F1:F3', '4'), '4 . . / . . . / . . .'], [type('F2', '6'), '4 . . / 6 . . / . . .'], [type('F3', '8'), '4 . . / 6 . . / 8 . .'], [{ kind: 'fill', source: at('C2'), target: at('B2:C2') }, '4 . . / 6 . . / 8 . .']]],
  ['a cell of it filled down over another', ONE, 'C1:C4', '5 / 6 / 7 / .', [[{ kind: 'fill', source: at('C2'), target: at('C2:C3') }, '#SPILL! / . / 6 / .']]],
  ['a column inserted before it', TWO, 'C1:E3', '5 1 . / 6 2 . / 7 3 .', [[{ kind: 'insertColumns', at: 2, count: 1 }, '. 5 1 / . 6 2 / . 7 3']]],
];

const byFirst = (range: string, descending = false): EditOp => ({ kind: 'sort', range: at(range), keys: [{ col: 0, descending }], header: false });

for (const [name, formula, cells, first, steps] of CASES) {
  test(`a spilled formula and ${name}, undone and done again`, async () => {
    await sheet(formula);
    const states = [first, ...steps.map(([, after]) => after)];
    assert.equal(await shows(cells), first);
    for (const [op, after] of steps) {
      await edit(op);
      assert.equal(await shows(cells), after, op.kind);
    }
    for (const round of ['', ' again']) {
      for (let i = steps.length - 1; i >= 0; i--) {
        await ask({ t: 'undo' });
        assert.equal(await shows(cells), states[i], `${steps[i][0].kind} undone${round}`);
      }
      for (let i = 0; i < steps.length; i++) {
        await ask({ t: 'redo' });
        assert.equal(await shows(cells), states[i + 1], `${steps[i][0].kind} redone${round}`);
      }
    }
  });
}

test('a spilled formula made bold, undone and saved has its values in the file, and goes on working there', async () => {
  await sheet(ONE);
  await edit(bold('C1:C3'));
  await ask({ t: 'undo' });
  await open(await save());
  assert.equal(await shows('C1:C4'), '5 / 6 / 7 / .');
  // The first edit after opening, undone: which cells are its own is known from the file.
  await edit(bold('C2'));
  await ask({ t: 'undo' });
  assert.equal(await shows('C1:C4'), '5 / 6 / 7 / .');
  await edit(type('A2', '8'));
  assert.equal(await shows('C1:C4'), '5 / 8 / 7 / .');
});

test('a formula blocked from the start is a dynamic one in the file too: opened again, it spills once its way is free', async () => {
  await sheet('=1');
  await edit(type('C2', '99'));
  await edit(type('C1', ONE));
  assert.equal(await shows('C1:C4'), '#SPILL! / 99 / . / .');
  await open(await save());
  await edit(type('A1', '4'));
  assert.equal(await shows('C1:C4'), '#SPILL! / 99 / . / .');
  await edit(clear('C2'));
  assert.equal(await shows('C1:C4'), '4 / 6 / 7 / .');
});

test('a formula blocked when its workbook was saved keeps what blocks it, and spills once that is cleared', async () => {
  await sheet(ONE);
  await edit(type('C2', '99'));
  await open(await save());
  await edit(type('A1', '4'));
  assert.equal(await shows('C1:C4'), '#SPILL! / 99 / . / .', 'nothing typed is written over');
  await open(await save());
  await edit(clear('C2'));
  assert.equal(await shows('C1:C4'), '4 / 6 / 7 / .');
  await ask({ t: 'undo' });
  assert.equal(await shows('C1:C4'), '#SPILL! / 99 / . / .');
});

test('rows sorted with a spilling formula among them lose nothing typed in the others, undone and done again', async () => {
  const cells = async (range: string, rows: string[][], sorted: string) => {
    await sheet('');
    await edit(clear('A1:C3'));
    await edit({ kind: 'paste', at: { row: 0, col: 0 }, rows });
    const before = await shows('A1:E4');
    await edit(byFirst(range));
    assert.equal(await shows('A1:E4'), sorted);
    for (let i = 0; i < 2; i++) {
      await ask({ t: 'undo' });
      assert.equal(await shows('A1:E4'), before);
      await ask({ t: 'redo' });
      assert.equal(await shows('A1:E4'), sorted);
    }
    await open(await save());
    await edit(type('H1', '1'));
    assert.equal(await shows('A1:E4'), sorted);
  };
  await cells('A1:D3', [['3', 'x', '=SEQUENCE(1,2)', ''], ['2', 'y', 'c', 'typed2'], ['1', 'z', 'd', 'typed1']], '1 z d typed1 . / 2 y c typed2 . / 3 x 1 2 . / . . . . .');
  // What it filled outside what is sorted is not its own where it goes.
  await cells('A1:C3', [['3', 'x', '=SEQUENCE(1,2)', ''], ['2', 'y', 'c', 'typed2'], ['1', 'z', 'd', 'typed1']], '1 z d . . / 2 y c typed2 . / 3 x #SPILL! typed1 . / . . . . .');
  // Each row its own, one of them the key.
  await cells('A1:E3', [['3', '30', '=A1:B1'], ['2', '20', '=A2:B2'], ['1', '10', '=A3:B3']], '1 10 1 10 . / 2 20 2 20 . / 3 30 3 30 . / . . . . .');
});

test('opened again, a spill whose last cells or whose blocker are deleted fills all its cells, and one deleted leaves nothing to read', async () => {
  const reopened = async (formula: string, ...ops: EditOp[]) => {
    await sheet(formula);
    for (const op of ops) await edit(op);
    await open(await save());
  };
  const undone = async (cells: string, before: string, after: string) => {
    assert.equal(await shows(cells), after);
    await ask({ t: 'undo' });
    assert.equal(await shows(cells), before);
    await ask({ t: 'redo' });
    assert.equal(await shows(cells), after);
  };
  await reopened('=SEQUENCE(4)');
  await edit({ kind: 'deleteRows', at: 2, count: 2 });
  await undone('C1:C5', '1 / 2 / 3 / 4 / .', '1 / 2 / 3 / 4 / .');
  await reopened('=A1:B3', type('D2', 'x'));
  await edit({ kind: 'deleteColumns', at: 3, count: 1 });
  await undone('C1:D3', '#SPILL! . / . x / . .', '5 1 / 6 2 / 7 3');
  // The total reads cells the array filled, not its formula's.
  await reopened('=SEQUENCE(2,2)', type('F1', '=SUM(D1:D2)'));
  const cleared = await edit(clear('C1'));
  assert.ok(cleared.t === 'changed' && cleared.changed.ranges.some((r) => r.c1 >= 3 && r.r1 >= 1 && r.c0 <= 3), 'the page is told of the cells emptied');
  await undone('C1:F2', '1 2 . 6 / 3 4 . .', '. . . 0 / . . . .');
});

test('an array whose first value is a #SPILL! it reads still has its cells after a sheet is renamed', async () => {
  for (const renamed of [1, 0]) {
    await sheet(ONE);
    await edit(type('E1', '=One!C1:C3'));
    await edit(type('C2', 'x'));
    assert.equal(await shows('C1:E3'), '#SPILL! . #SPILL! / x . x / . . 0');
    await edit({ kind: 'renameSheet', sheet: renamed, name: 'Three' });
    await edit(clear('C2'));
    assert.equal(await shows('C1:E3'), '5 . 5 / 6 . 6 / 7 . 7');
  }
});

test('undo puts back what reads a spill’s cells, also when they came back before it was calculated again', async () => {
  // Pasted over: the formula’s own cell, not the others; then what it sorts, with a cell further down its column.
  for (const [op, spill, total] of [
    [{ kind: 'paste', at: { row: 0, col: 2 }, rows: [['x']] }, 'x / . / .', '0'],
    [{ kind: 'replace', text: '6', with: '8', matchCase: false, wholeCell: false, cells: [{ row: 1, col: 0 }, { row: 8, col: 2 }] }, '5 / 7 / 8', '15'],
  ] as [EditOp, string, string][]) {
    await sheet('=SORT(A1:A3)');
    await edit(type('F1', '=SUM(C2:C3)'));
    await edit(type('C9', '6'));
    assert.equal(await shows('F1'), '13');
    for (let i = 0; i < 2; i++) {
      if (i) await ask({ t: 'redo' });
      else await edit(op);
      assert.deepEqual([await shows('C1:C3'), await shows('F1')], [spill, total]);
      await ask({ t: 'undo' });
      assert.deepEqual([await shows('C1:C3'), await shows('F1')], ['5 / 6 / 7', '13']);
    }
  }
});

test('a sort that lets a formula fill columns with nothing in them until then is undone and done again', async () => {
  await sheet('');
  // x under the formula blocks it; sorted, an error comes last, with nothing under it.
  await edit({ kind: 'paste', at: { row: 0, col: 5 }, rows: [['3'], ['=SEQUENCE(2,3)'], ['x']] });
  const before = await shows('F1:H4');
  assert.equal(before, '3 . . / #SPILL! . . / x . . / . . .');
  await edit({ kind: 'sort', range: at('F1:H3'), keys: [{ col: 5, descending: false }], header: false });
  const sorted = await shows('F1:H4');
  assert.equal(sorted, '3 . . / x . . / 1 2 3 / 4 5 6');
  for (let i = 0; i < 2; i++) {
    await ask({ t: 'undo' });
    assert.equal(await shows('F1:H4'), before);
    await ask({ t: 'redo' });
    assert.equal(await shows('F1:H4'), sorted);
  }
});
