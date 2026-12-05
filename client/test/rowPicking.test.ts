// Picking rows with click, Ctrl/Cmd-click and Shift-click (ui/rowPicking.ts), the rule the layers panel, the Files sidebar and the
// Documents screen share.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickRow, type Picked } from '../src/ui/rowPicking.ts';

const order = ['a', 'b', 'c', 'd', 'e'];
const none: Picked = { picked: new Set(), anchor: null };
const ids = (p: Picked) => [...p.picked].sort();
const plain = { add: false, range: false };
const add = { add: true, range: false };
const range = { add: false, range: true };

test('a plain click picks that row alone and makes it the anchor', () => {
  const after = pickRow(order, { picked: new Set(['a', 'b']), anchor: 'a' }, 'd', plain);
  assert.deepEqual(ids(after), ['d']);
  assert.equal(after.anchor, 'd');
});

test('Ctrl or Cmd adds a row, and takes it away again', () => {
  let p = pickRow(order, none, 'b', plain);
  p = pickRow(order, p, 'd', add);
  assert.deepEqual(ids(p), ['b', 'd']);
  assert.equal(p.anchor, 'd');
  p = pickRow(order, p, 'b', add);
  assert.deepEqual(ids(p), ['d']);
});

test('Shift picks from the anchor to the row, either way, and keeps the anchor', () => {
  let p = pickRow(order, none, 'c', plain);
  p = pickRow(order, p, 'e', range);
  assert.deepEqual(ids(p), ['c', 'd', 'e']);
  assert.equal(p.anchor, 'c');
  // A second Shift-click changes the range rather than adding another.
  p = pickRow(order, p, 'a', range);
  assert.deepEqual(ids(p), ['a', 'b', 'c']);
});

test('Shift with Ctrl or Cmd adds the range to what was picked', () => {
  let p = pickRow(order, none, 'a', plain);
  p = pickRow(order, p, 'd', add);
  p = pickRow(order, p, 'e', { add: true, range: true });
  assert.deepEqual(ids(p), ['a', 'd', 'e']);
});

test('Shift with no anchor, or an anchor no longer shown, picks the one row', () => {
  assert.deepEqual(ids(pickRow(order, none, 'c', range)), ['c']);
  const p = pickRow(order, { picked: new Set(['z']), anchor: 'z' }, 'c', range);
  assert.deepEqual(ids(p), ['c']);
  assert.equal(p.anchor, 'c');
});

test('a range leaves out rows that cannot be picked', () => {
  const p = pickRow(order, { picked: new Set(['a']), anchor: 'a' }, 'e', range, (id) => id !== 'c');
  assert.deepEqual(ids(p), ['a', 'b', 'd', 'e']);
});
