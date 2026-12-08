// Editing an animated GIF's frames (src/formats/imageEdit.ts): copying, deleting, moving and retiming them, and keeping the
// shapes drawn on one frame on that frame as the frames change.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Gif } from '../src/formats/gif.ts';
import type { Shape } from '../src/formats/imageDraw.ts';
import { MIN_FRAME_DELAY, editFrames, frameShapes, isFrameEdit } from '../src/formats/imageEdit.ts';
import { pickable, shapesForFrame } from '../src/formats/imageLayers.ts';

/** A 1 × 1 animation whose frames are told apart by their red. */
function animation(count: number, loops?: number): Gif {
  const frames = Array.from({ length: count }, (_, i) => ({ rgba: new Uint8ClampedArray([i, 0, 0, 255]), delay: 10 + i }));
  return { width: 1, height: 1, frames, loops };
}

const reds = (gif: Gif): number[] => gif.frames.map((f) => f.rgba[0]);

test('copying a frame puts the copy just after it, with its time, and leaves the original alone', () => {
  const gif = animation(3);
  const out = editFrames(gif, { op: 'duplicateFrame', index: 1 });
  assert.deepEqual(reds(out), [0, 1, 1, 2]);
  assert.equal(out.frames[2].delay, 11);
  assert.notEqual(out.frames[2].rgba, out.frames[1].rgba);
  assert.deepEqual(reds(gif), [0, 1, 2]);
});

test('deleting a frame takes it out, but never the last one', () => {
  assert.deepEqual(reds(editFrames(animation(3), { op: 'deleteFrame', index: 0 })), [1, 2]);
  assert.deepEqual(reds(editFrames(animation(1), { op: 'deleteFrame', index: 0 })), [0]);
});

test('moving a frame puts it at its new place, counted once it is moved', () => {
  assert.deepEqual(reds(editFrames(animation(4), { op: 'moveFrame', from: 0, to: 2 })), [1, 2, 0, 3]);
  assert.deepEqual(reds(editFrames(animation(4), { op: 'moveFrame', from: 3, to: 0 })), [3, 0, 1, 2]);
  // Past either end, it goes to that end.
  assert.deepEqual(reds(editFrames(animation(3), { op: 'moveFrame', from: 0, to: 9 })), [1, 2, 0]);
});

test('retiming sets the given frames, or all of them, within what a GIF can hold', () => {
  const some = editFrames(animation(3), { op: 'frameDelay', frames: [0, 2], delay: 50 });
  assert.deepEqual(some.frames.map((f) => f.delay), [50, 11, 50]);
  const all = editFrames(animation(3), { op: 'frameDelay', frames: 'all', delay: 0 });
  assert.deepEqual(all.frames.map((f) => f.delay), [MIN_FRAME_DELAY, MIN_FRAME_DELAY, MIN_FRAME_DELAY]);
  assert.equal(editFrames(animation(1), { op: 'frameDelay', frames: 'all', delay: 1e9 }).frames[0].delay, 65535);
});

test('the repeat count: for ever, a number of times, or once', () => {
  assert.equal(editFrames(animation(2), { op: 'loops', loops: 0 }).loops, 0);
  assert.equal(editFrames(animation(2), { op: 'loops', loops: 3 }).loops, 3);
  assert.equal(editFrames(animation(2, 0), { op: 'loops' }).loops, undefined);
});

test('frame edits are told apart from edits of the pixels', () => {
  assert.ok(isFrameEdit({ op: 'deleteFrame', index: 0 }));
  assert.ok(isFrameEdit({ op: 'loops' }));
  assert.ok(!isFrameEdit({ op: 'rotate', turns: 1 }));
});

const on = (id: string, frame?: number): Shape => ({ id, tool: 'rectangle', color: '#f00', width: 1, points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], ...(frame !== undefined && { frame }) });
const frames = (shapes: Shape[]): Array<[string | undefined, number | undefined]> => shapes.map((s) => [s.id, s.frame]);

test('a shape drawn on one frame shows only there; one on every frame shows on all', () => {
  const shapes = [on('a', 0), on('b', 1), on('all')];
  assert.deepEqual(pickable(shapesForFrame(shapes, 1)).map((s) => s.id), ['b', 'all']);
  assert.deepEqual(pickable(shapesForFrame(shapes, 2)).map((s) => s.id), ['all']);
});

test("shapes follow their frame when frames are copied, deleted and moved", () => {
  const shapes = [on('a', 0), on('b', 1), on('c', 2), on('all')];
  const copied = frameShapes(shapes, { op: 'duplicateFrame', index: 1 }, 3);
  assert.deepEqual(frames(copied).map(([, f]) => f), [0, 1, 2, 3, undefined]);
  // The copy is a layer of its own.
  assert.ok(copied[2].id && copied[2].id !== 'b');
  assert.deepEqual(frames(frameShapes(shapes, { op: 'deleteFrame', index: 1 }, 3)), [['a', 0], ['c', 1], ['all', undefined]]);
  assert.deepEqual(frames(frameShapes(shapes, { op: 'moveFrame', from: 0, to: 2 }, 3)), [['a', 2], ['b', 0], ['c', 1], ['all', undefined]]);
  // The only frame is never deleted, so nothing on it goes either.
  assert.deepEqual(frames(frameShapes([on('a', 0)], { op: 'deleteFrame', index: 0 }, 1)), [['a', 0]]);
  // Retiming leaves them where they are.
  assert.deepEqual(frames(frameShapes(shapes, { op: 'frameDelay', frames: 'all', delay: 5 }, 3)), frames(shapes));
});

test('retiming can set the repeat count in the same step', () => {
  const out = editFrames(animation(2, 0), { op: 'frameDelay', frames: 'all', delay: 20, loops: null });
  assert.equal(out.loops, undefined);
  assert.deepEqual(out.frames.map((f) => f.delay), [20, 20]);
  assert.equal(editFrames(animation(2), { op: 'frameDelay', frames: [0], delay: 20, loops: 4 }).loops, 4);
});

test('a frame moved past either end goes to that end, shapes and all', () => {
  const shapes = [on('a', 0), on('b', 1), on('c', 2)];
  assert.deepEqual(frames(frameShapes(shapes, { op: 'moveFrame', from: 0, to: 9 }, 3)), [['a', 2], ['b', 0], ['c', 1]]);
});
