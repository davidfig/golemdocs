// How an animated GIF is played on the page (src/webgl/shapes/imageRenderer.ts): which frame shows when, and for how long.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { animationFrame, gifFrameTime } from '../src/webgl/shapes/imageRenderer.ts';

test('a frame shows for its time; times of 10 ms or less show for 100 ms, as in browsers', () => {
  assert.equal(gifFrameTime(0), 100);
  assert.equal(gifFrameTime(1), 100);
  assert.equal(gifFrameTime(2), 20);
  assert.equal(gifFrameTime(50), 500);
});

test('the frame due, and when the next is, through the loops', () => {
  const times = [100, 200, 300];
  assert.deepEqual(animationFrame(times, Infinity, 0), { index: 0, next: 100 });
  assert.deepEqual(animationFrame(times, Infinity, 150), { index: 1, next: 150 });
  assert.deepEqual(animationFrame(times, Infinity, 599), { index: 2, next: 1 });
  // Round again, for ever.
  assert.deepEqual(animationFrame(times, Infinity, 600 * 40 + 10), { index: 0, next: 90 });
});

test('an animation that plays a set number of times stops on its last frame', () => {
  const times = [100, 100];
  assert.deepEqual(animationFrame(times, 2, 350), { index: 1, next: 50 });
  assert.deepEqual(animationFrame(times, 2, 400), { index: 1, next: Infinity });
  assert.deepEqual(animationFrame(times, 1, 5000), { index: 1, next: Infinity });
});

test('a single frame, or frames with no time, never ask for another', () => {
  assert.deepEqual(animationFrame([100], Infinity, 50), { index: 0, next: Infinity });
  assert.deepEqual(animationFrame([0, 0], Infinity, 50), { index: 0, next: Infinity });
});
