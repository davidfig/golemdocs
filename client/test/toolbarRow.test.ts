import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rowCut, type RowPart } from '../src/ui/toolbarRow.ts';

const button = (right: number): RowPart => ({ right, separator: false });
const sep = (right: number): RowPart => ({ right, separator: true });
const hidden = (separator = false): RowPart => ({ right: null, separator });

test('everything stays when the whole row fits', () => {
  assert.equal(rowCut([button(26), sep(33), button(59)], 100), 3);
  assert.equal(rowCut([button(26), hidden(), button(52)], 52), 3);
  assert.equal(rowCut([], 10), 0);
});

test('the row keeps the parts that end within the limit', () => {
  assert.equal(rowCut([button(26), button(52), button(78), button(104)], 80), 3);
  assert.equal(rowCut([button(26), button(52), button(78)], 52), 2);
});

test('no separator is left at the end of the row', () => {
  assert.equal(rowCut([button(26), button(52), sep(59), button(85)], 70), 2);
  assert.equal(rowCut([button(26), sep(33), sep(40), button(66)], 50), 1);
});

test('hidden parts stay with the parts around them, but never end the row', () => {
  assert.equal(rowCut([button(26), hidden(), button(52), button(78)], 60), 3);
  assert.equal(rowCut([button(26), hidden(), hidden(true), button(52)], 40), 1);
});

test('nothing fits: nothing stays', () => {
  assert.equal(rowCut([button(26), button(52)], 20), 0);
  assert.equal(rowCut([sep(7), button(33)], 20), 0);
});
