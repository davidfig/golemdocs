// Flow's map: where the reflowed pieces sit in it, how far it scrolls with the document, dragging the box over the view, and
// which heading labels have room.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelsShown, mapScroll, mapTops, progressForBox, progressOf, toMap, type MapPiece } from '../src/ui/flowMapLayout.ts';

/** `count` pieces 400 points wide and 800 tall, edge to edge from y = 0. */
const pieces = (count: number): MapPiece[] => Array.from({ length: count }, (_, i) => ({ id: i + 1, y: i * 800, width: 400, height: 800 }));

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

test('the pieces touch in the map, shrunk to its width', () => {
  const tops = mapTops(pieces(3), 100);
  // 400 points wide in 100 pixels: a quarter, so each 800-point piece is 200 pixels.
  assert.deepEqual([...tops.slice(0, 4)], [0, 200, 400, 600]);
});

test('a place in the document is at the same share of its piece in the map', () => {
  const list = pieces(3);
  const tops = mapTops(list, 100);
  near(toMap(list, tops, 0), 0);
  near(toMap(list, tops, 1000), 250);
  near(toMap(list, tops, 2400), 600);
  // Above the start or past the end: the map's own ends.
  near(toMap(list, tops, -50), 0);
  near(toMap(list, tops, 9999), 600);
});

test('a map taller than the panel moves with the document, its ends showing at the document\'s ends', () => {
  const list = pieces(100); // 20,000 pixels of map
  const tops = mapTops(list, 100);
  const map = tops[100];
  assert.equal(map, 20000);
  const docBottom = 80000;
  const view = 600;
  assert.equal(progressOf(-30, view, 0, docBottom), 0); // Flow's padding above the start
  assert.equal(mapScroll(map, 900, 0), 0);
  const end = progressOf(docBottom - view, view, 0, docBottom);
  assert.equal(end, 1);
  assert.equal(mapScroll(map, 900, end), map - 900);
  // Half way: the box over the view is on screen.
  const half = progressOf((docBottom - view) / 2, view, 0, docBottom);
  const scroll = mapScroll(map, 900, half);
  const box = toMap(list, tops, (docBottom - view) / 2) - scroll;
  assert.ok(box >= 0 && box <= 900);
});

test('a map shorter than the panel does not scroll', () => {
  assert.equal(mapScroll(400, 900, 0.7), 0);
  // A document that fits the view has nowhere to scroll to.
  assert.equal(progressOf(0, 900, 0, 500), 0);
});

test('dragging the box: the box lands where the pointer puts it', () => {
  const list = pieces(100);
  const tops = mapTops(list, 100);
  const map = tops[100];
  const docBottom = 80000;
  const view = 600;
  const boxHeight = toMap(list, tops, view) - toMap(list, tops, 0);
  for (const boxTop of [0, 120, 450, 900 - boxHeight]) {
    const progress = progressForBox(boxTop, boxHeight, map, 900);
    const top = progress * (docBottom - view);
    near(toMap(list, tops, top) - mapScroll(map, 900, progressOf(top, view, 0, docBottom)), boxTop);
  }
  // Past either end: held at the ends.
  assert.equal(progressForBox(-40, boxHeight, map, 900), 0);
  assert.equal(progressForBox(5000, boxHeight, map, 900), 1);
});

test('dragging the box in a map shorter than the panel', () => {
  const list = pieces(2); // 400 pixels of map
  const tops = mapTops(list, 100);
  const view = 400;
  const boxHeight = toMap(list, tops, view);
  const progress = progressForBox(100, boxHeight, tops[2], 900);
  near(toMap(list, tops, progress * (1600 - view)), 100);
});

test('labels that would overlap: the more important heading keeps its place', () => {
  const height = (level: number) => (level === 1 ? 19 : 16);
  // A heading 2 just above a heading 1 that it would cover: the heading 1 wins.
  assert.deepEqual(labelsShown([{ top: 0, level: 2 }, { top: 10, level: 1 }, { top: 40, level: 2 }], height), [false, true, true]);
  // Same level: the earlier one.
  assert.deepEqual(labelsShown([{ top: 0, level: 2 }, { top: 8, level: 2 }, { top: 16, level: 2 }], height), [true, false, true]);
  // Labels that touch don't overlap.
  assert.deepEqual(labelsShown([{ top: 0, level: 3 }, { top: 16, level: 3 }], height), [true, true]);
  assert.deepEqual(labelsShown([], height), []);
});

test('a gap between labels thins out headings that crowd together', () => {
  const height = () => 16;
  const crowded = Array.from({ length: 6 }, (_, i) => ({ top: i * 17, level: 2 }));
  assert.deepEqual(labelsShown(crowded, height), [true, true, true, true, true, true]);
  assert.deepEqual(labelsShown(crowded, height, 14), [true, false, true, false, true, false]);
});
