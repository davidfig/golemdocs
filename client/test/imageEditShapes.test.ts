// Turning, flipping, cropping and resizing a picture keeps the shapes drawn over it as layers, moved with it (src/formats/imageEdit.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Shape } from '../src/formats/imageDraw.ts';
import { shapeCenter } from '../src/formats/imageDraw.ts';
import { editShapes, movesShapes } from '../src/formats/imageEdit.ts';
import { PictureLayers } from '../src/layout/pictureLayers.ts';
import { ObjectSync } from '../src/layout/objectSync.ts';

const rect: Shape = { id: 'r', tool: 'rectangle', color: '#f00', width: 2, points: [{ x: 10, y: 20 }, { x: 30, y: 60 }] };
const text: Shape = { id: 't', tool: 'text', color: '#000', width: 4, points: [{ x: 40, y: 10 }], text: 'Hi' };
const fill: Shape = { id: 'f', tool: 'fill', color: '#0f0', width: 1, points: [{ x: 5, y: 5 }] };
const group: Shape = { id: 'g', tool: 'group', color: '#000', width: 1, points: [] };

test('a quarter turn moves every shape to where its pixels went, and turns only the shapes drawn whole (text, bubbles, steps)', () => {
  // A 100 × 80 picture turned right is 80 × 100: (x, y) goes to (80 - y, x).
  const [r, t, f, g] = editShapes([rect, text, fill, group], { op: 'rotate', turns: 1 }, 100, 80);
  assert.deepEqual(r.points, [{ x: 60, y: 10 }, { x: 20, y: 30 }]);
  // A rectangle's corners already moved with the pixels; turning it as well would turn it twice.
  assert.equal(r.rotation, undefined);
  const c = shapeCenter(text);
  const moved = shapeCenter(t);
  assert.deepEqual({ x: Math.round(moved.x * 100) / 100, y: Math.round(moved.y * 100) / 100 }, { x: Math.round((80 - c.y) * 100) / 100, y: Math.round(c.x * 100) / 100 });
  assert.equal(t.rotation, 90);
  assert.equal(t.text, 'Hi');
  // A fill is found again from its point, with no turn of its own.
  assert.deepEqual(f.points, [{ x: 75, y: 5 }]);
  assert.equal(f.rotation, undefined);
  assert.equal(g, group);
});

test('four quarter turns bring the shapes back as they were', () => {
  let shapes: Shape[] = [rect, text];
  let size = { width: 100, height: 80 };
  for (let i = 0; i < 4; i++) {
    shapes = editShapes(shapes, { op: 'rotate', turns: 1 }, size.width, size.height);
    size = { width: size.height, height: size.width };
  }
  assert.deepEqual(shapes[0], rect);
  assert.equal(shapes[1].rotation, undefined);
  assert.deepEqual(shapes[1].points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })), text.points);
});

test('a flip mirrors the points and the turn', () => {
  const [r] = editShapes([{ ...rect, rotation: 30 }], { op: 'flip', axis: 'horizontal' }, 100, 80);
  assert.deepEqual(r.points, [{ x: 90, y: 20 }, { x: 70, y: 60 }]);
  assert.equal(r.rotation, 330);
  const [v] = editShapes([rect], { op: 'flip', axis: 'vertical' }, 100, 80);
  assert.deepEqual(v.points, [{ x: 10, y: 60 }, { x: 30, y: 20 }]);
});

test('a crop, a bigger canvas and a resize carry the shapes along', () => {
  assert.deepEqual(editShapes([rect], { op: 'crop', x: 5, y: 10, width: 50, height: 50 }, 100, 80)[0].points, [{ x: 5, y: 10 }, { x: 25, y: 50 }]);
  assert.deepEqual(editShapes([rect], { op: 'canvas', width: 120, height: 80, anchor: 'center' }, 100, 80)[0].points, [{ x: 20, y: 20 }, { x: 40, y: 60 }]);
  const [half] = editShapes([rect], { op: 'resize', width: 50, height: 40 }, 100, 80);
  assert.deepEqual(half.points, [{ x: 5, y: 10 }, { x: 15, y: 30 }]);
  assert.equal(half.width, 1);
});

test('only the edits that move pixels about keep the shapes as layers', () => {
  assert.equal(movesShapes({ op: 'rotate', turns: 2 }), true);
  assert.equal(movesShapes({ op: 'resize', width: 1, height: 1 }), true);
  assert.equal(movesShapes({ op: 'effect', effect: 'grayscale' }), false);
});

test('the steps over a picture\'s shapes can be taken and put back on the same shapes opened again', () => {
  const layers = new PictureLayers([]);
  const sync = new ObjectSync(layers, 'me');
  layers.set([rect]);
  sync.local();
  layers.set([rect, text]);
  sync.local();
  const history = sync.history();
  assert.equal(history.undo.length, 2);
  // Opened again with the same shapes: the steps are put back, and undo takes the text, then the rectangle, away.
  const again = new PictureLayers([rect, text]);
  const restored = new ObjectSync(again, 'me');
  assert.equal(restored.canUndo, false);
  restored.restoreHistory(history);
  restored.undo();
  assert.deepEqual(again.shapes.map((s) => s.id), ['r']);
  restored.undo();
  assert.deepEqual(again.shapes.length, 0);
  assert.equal(restored.canRedo, true);
});
