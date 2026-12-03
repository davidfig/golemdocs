// Insert › Table and Split Cells: which sizes the dialog takes (src/ui/tableDialog.ts `sizeIn`).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_COLUMNS, MAX_ROWS, sizeIn } from '../src/ui/tableDialog.ts';

test('whole numbers in range are a size', () => {
  assert.deepEqual(sizeIn('2', '5'), { rows: 2, columns: 5 });
  assert.deepEqual(sizeIn(String(MAX_ROWS), String(MAX_COLUMNS)), { rows: MAX_ROWS, columns: MAX_COLUMNS });
  assert.deepEqual(sizeIn(' 3 ', '1'), { rows: 3, columns: 1 });
});

test('out of range, not whole, or empty is refused (an empty field is not a default)', () => {
  for (const [rows, columns] of [['0', '5'], ['-1', '5'], ['2000', '5'], ['2', '0'], ['2', '100'], ['2', ''], ['', '5'], ['2.5', '5'], ['2', 'abc']]) {
    assert.equal(sizeIn(rows, columns), null, `${rows} × ${columns}`);
  }
});
