// Cut, copy and paste in a drawing (src/vector/clipboard.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copiedSvg, isSvgText, pasteSvg } from '../src/vector/clipboard.ts';
import { worldBounds } from '../src/vector/edit.ts';
import { readSvg } from '../src/vector/svgRead.ts';

const scene = () =>
  readSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">
  <defs><linearGradient id="grad"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>
  <rect id="a" x="0" y="0" width="50" height="50" fill="url(#grad)"/>
  <g id="g" transform="translate(100 100) scale(2)">
    <rect id="b" x="0" y="0" width="10" height="10" fill="blue"/>
  </g>
</svg>`);

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≈ ${b}`);

test('copying gives an SVG document of the picked shapes, with the defs they use', () => {
  const svg = copiedSvg(scene(), [[0]]);
  assert.ok(svg && isSvgText(svg));
  const copied = readSvg(svg);
  assert.equal(copied.children.length, 1);
  assert.match(svg, /linearGradient/);
  assert.equal(copiedSvg(scene(), []), null);
});

test('a shape copied out of a group keeps its place in the drawing', () => {
  const copied = readSvg(copiedSvg(scene(), [[1, 0]])!);
  const box = worldBounds(copied, [0])!;
  near(box.x, 100);
  near(box.y, 100);
  near(box.width, 20);
});

test('pasting puts the shapes on top where they were, and adds only the defs the drawing lacks', () => {
  const target = scene();
  const defs = target.defs.length;
  const paths = pasteSvg(target, copiedSvg(scene(), [[0], [1, 0]])!);
  assert.deepEqual(paths, [[2], [3]]);
  assert.equal(target.defs.length, defs);
  const box = worldBounds(target, [3])!;
  near(box.x, 100);
  near(box.width, 20);
  // Pasted ids aren't repeated: ids are unique in a file.
  assert.equal(target.children[2].id, undefined);
});

test('pasting into a group keeps the shapes where they were in the drawing', () => {
  const target = scene();
  const paths = pasteSvg(target, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="10" y="20" width="30" height="40"/></svg>', [1])!;
  assert.deepEqual(paths, [[1, 1]]);
  const box = worldBounds(target, paths[0])!;
  near(box.x, 10);
  near(box.y, 20);
  near(box.width, 30);
});

test('text that is not SVG, or SVG with nothing in it, is not pasted', () => {
  assert.equal(isSvgText('hello'), false);
  assert.equal(isSvgText('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'), true);
  assert.equal(pasteSvg(scene(), 'hello'), null);
  assert.equal(pasteSvg(scene(), '<svg xmlns="http://www.w3.org/2000/svg"/>'), null);
});
