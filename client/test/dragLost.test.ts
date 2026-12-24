// whenDragLost (ui/dom.ts): a list that holds its redraws during a drag learns the drag is over even if dragend never comes.

import assert from 'node:assert/strict';
import { test } from 'node:test';

// A stand-in window, there before dom.ts loads (it listens for presses as it loads).
const target = new EventTarget();
(globalThis as { window?: unknown }).window = target;
const { whenDragLost } = await import('../src/ui/dom.ts');

const pointer = (type: string, pointerId: number, buttons = 0) => Object.assign(new Event(type), { pointerId, buttons });
// How many pointermove listeners are on the window: adds minus removes.
let moveListeners = 0;
const add = target.addEventListener.bind(target);
const remove = target.removeEventListener.bind(target);
target.addEventListener = (type: string, ...rest: [EventListenerOrEventListenerObject | null, (boolean | AddEventListenerOptions)?]) => {
  if (type === 'pointermove') moveListeners++;
  add(type, ...rest);
};
target.removeEventListener = (type: string, ...rest: [EventListenerOrEventListenerObject | null, (boolean | EventListenerOptions)?]) => {
  if (type === 'pointermove') moveListeners--;
  remove(type, ...rest);
};
const listeners = () => moveListeners;

test('the very first drag is seen to end: the press that started it was heard before the drag began', () => {
  target.dispatchEvent(pointer('pointerdown', 7));
  let ended = 0;
  whenDragLost(() => ended++);
  target.dispatchEvent(pointer('pointermove', 7, 1)); // still held: the drag goes on
  assert.equal(ended, 0);
  target.dispatchEvent(pointer('pointermove', 7, 0)); // let go, and no dragend came
  assert.equal(ended, 1);
  target.dispatchEvent(pointer('pointermove', 7, 0));
  assert.equal(ended, 1, 'it ends once, and stops watching');
});

test('another pointer moving (a pen hovering) is not the drag ending', () => {
  target.dispatchEvent(pointer('pointerdown', 3));
  let ended = 0;
  const stop = whenDragLost(() => ended++);
  target.dispatchEvent(pointer('pointermove', 9, 0));
  assert.equal(ended, 0);
  stop();
});

test('a drag whose dragend came stops the watch, so a finger drag leaves no listener behind', () => {
  target.dispatchEvent(pointer('pointerdown', 11));
  const before = listeners();
  let ended = 0;
  const stop = whenDragLost(() => ended++);
  assert.equal(listeners(), before + 1);
  stop();
  assert.equal(listeners(), before);
  target.dispatchEvent(pointer('pointermove', 11, 0));
  assert.equal(ended, 0);
});
