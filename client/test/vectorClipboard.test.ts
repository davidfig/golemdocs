// Cut, copy and paste in a drawing (src/vector/clipboard.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copiedSvg, isSvgText, pasteSvg } from '../src/vector/clipboard.ts';
import { nodeAt, worldBounds } from '../src/vector/edit.ts';
import type { XmlElement } from '@golemdocs/docx';
import { readSvg } from '../src/vector/svgRead.ts';
import { writeSvg } from '../src/vector/svgWrite.ts';
import { urlReference } from '../src/vector/style.ts';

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

// Two drawings name their defs the same way (linearGradient1, clipPath1...), for different things.
const drawing = (defs: string, body: string) => readSvg(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 200"><defs>${defs}</defs>${body}</svg>`);
const defById = (s: ReturnType<typeof readSvg>, id: string) => {
  const find = (list: readonly XmlElement[]): XmlElement | undefined => {
    for (const e of list) {
      if (e.attrs.id === id) return e;
      const inner = find(e.children.filter((c): c is XmlElement => typeof c !== 'string'));
      if (inner) return inner;
    }
    return undefined;
  };
  return find(s.defs);
};
const stops = (e: XmlElement | undefined) => e?.children.filter((c): c is XmlElement => typeof c !== 'string').map((c) => c.attrs['stop-color']);

test('a gradient pasted from another drawing keeps its colours when the drawing has a different one of the same id', () => {
  const source = drawing('<linearGradient id="linearGradient1"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>', '<rect width="10" height="10" fill="url(#linearGradient1)"/>');
  const target = drawing('<linearGradient id="linearGradient1"><stop offset="0" stop-color="green"/><stop offset="1" stop-color="green"/></linearGradient>', '<rect width="10" height="10" fill="url(#linearGradient1)"/>');
  const [path] = pasteSvg(target, copiedSvg(source, [[0]])!)!;
  const id = urlReference(nodeAt(target, path)!.style.fill)!;
  assert.notEqual(id, 'linearGradient1');
  assert.deepEqual(stops(defById(target, id)), ['red', 'blue']);
  // The drawing's own gradient and the shape using it are untouched.
  assert.deepEqual(stops(defById(target, 'linearGradient1')), ['green', 'green']);
  assert.equal(target.children[0].style.fill, 'url(#linearGradient1)');
  // And the result still reads back the same way.
  const reread = readSvg(writeSvg(target));
  assert.deepEqual(stops(defById(reread, urlReference(reread.children[1].style.fill)!)), ['red', 'blue']);
});

test('a clipped shape pasted from another drawing keeps its own clip path', () => {
  const source = drawing('<clipPath id="clipPath1"><rect width="50" height="50"/></clipPath>', '<rect width="40" height="40" clip-path="url(#clipPath1)"/>');
  const target = drawing('<clipPath id="clipPath1"><rect x="500" y="500" width="1" height="1"/></clipPath>', '');
  const [path] = pasteSvg(target, copiedSvg(source, [[0]])!)!;
  const node = nodeAt(target, path)!;
  const id = urlReference(node.style['clip-path'] ?? node.attrs['clip-path'])!;
  assert.notEqual(id, 'clipPath1');
  const clip = defById(target, id)!;
  assert.equal(clip.name, 'clipPath');
  assert.equal((clip.children.find((c) => typeof c !== 'string') as XmlElement).attrs.width, '50');
});

test('a pasted def that refers to another pasted def follows it to its new id', () => {
  const source = drawing(
    '<linearGradient id="linearGradient1"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><linearGradient id="linearGradient2" xlink:href="#linearGradient1" x2="0"/>',
    '<rect width="10" height="10" fill="url(#linearGradient2)"/>',
  );
  // The target's linearGradient2 looks the same as the source's, but refers to the target's own (green) linearGradient1.
  const target = drawing(
    '<linearGradient id="linearGradient1"><stop offset="0" stop-color="green"/></linearGradient><linearGradient id="linearGradient2" xlink:href="#linearGradient1" x2="0"/>',
    '',
  );
  const defs = target.defs.length;
  const [path] = pasteSvg(target, copiedSvg(source, [[0]])!)!;
  const outer = defById(target, urlReference(nodeAt(target, path)!.style.fill)!)!;
  assert.notEqual(outer.attrs.id, 'linearGradient2');
  const inner = outer.attrs['xlink:href'].slice(1);
  assert.notEqual(inner, 'linearGradient1');
  assert.deepEqual(stops(defById(target, inner)), ['red', 'blue']);
  assert.equal(defById(target, 'linearGradient2')!.attrs['xlink:href'], '#linearGradient1');
  assert.equal(target.defs.length, defs + 1);
  // New ids don't repeat any id in the drawing.
  const ids = target.defs.flatMap(function all(e: XmlElement): string[] {
    return [...(e.attrs.id ? [e.attrs.id] : []), ...e.children.flatMap((c) => (typeof c === 'string' ? [] : all(c)))];
  });
  assert.equal(new Set(ids).size, ids.length);
});

test('a pasted def the same as the drawing’s is reused, not added again', () => {
  const gradient = '<linearGradient id="linearGradient1"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>';
  const source = drawing(gradient, '<rect width="10" height="10" fill="url(#linearGradient1)"/>');
  const target = drawing(`\n  ${gradient.replace('offset="0" stop-color="red"', 'stop-color="red" offset="0"')}\n`, '');
  const before = writeSvg(target);
  const [path] = pasteSvg(target, copiedSvg(source, [[0]])!)!;
  assert.equal(nodeAt(target, path)!.style.fill, 'url(#linearGradient1)');
  assert.equal(writeSvg({ ...target, children: [] }), before);
});
