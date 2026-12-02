// Bringing the active cell into view (sheet/geometry.ts, revealScroll; SheetEditorView.reveal): as little scrolling as will do,
// and none while the view has no size yet, so a workbook opened in a pane just made, or as the page loads, starts at its first cell.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { revealScroll } from '../src/sheet/geometry.ts';

test('a cell already in view stays put; one before or past the view is brought just inside it', () => {
  assert.equal(revealScroll(100, 120, 50, 200), 50, 'in view');
  assert.equal(revealScroll(20, 40, 50, 200), 20, 'before it: to its start');
  assert.equal(revealScroll(300, 320, 50, 200), 120, 'past it: its end at the end of the view');
});

test('a view with no size yet scrolls nowhere: the first cell stays at the top left', () => {
  // The first cell (0 to 64 points) in a view of no width (or less, once the headers are taken off): no scroll.
  assert.equal(revealScroll(0, 64, 0, 0), 0);
  assert.equal(revealScroll(0, 64, 0, -40), 0, 'not pushed past it by a negative length');
  assert.equal(revealScroll(0, 20, 0, Number.NaN), 0);
  // Before the fix this was where the camera went: the cell's end at the end of a view of -40, so past it.
  assert.notEqual(revealScroll(0, 64, 0, -40), 104);
});
