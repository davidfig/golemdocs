// How long opens took (src/openTimes.ts): each step's share, the last fifty kept, and nothing lost when storage is unavailable.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { OpenClock, openTimes, openTimesTable } from '../src/openTimes.ts';

let kept: Record<string, string> = {};
let full = false;
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => kept[key] ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error('full');
      kept[key] = value;
    },
  },
});
beforeEach(() => {
  kept = {};
  full = false;
});

test('an open is kept with what it waited for, once', async () => {
  const clock = new OpenClock();
  clock.from = 'copy';
  clock.size = 12;
  await new Promise((resolve) => setTimeout(resolve, 20));
  clock.mark('copy');
  clock.mark('download');
  clock.add('room', 500);
  clock.shown();
  clock.done('md');
  clock.done('md');
  const [only, ...more] = openTimes();
  assert.equal(more.length, 0);
  assert.ok(only!.waits.copy! >= 15);
  assert.equal(only!.waits.download, undefined, 'a step that took no time is left out');
  assert.equal(only!.waits.room, 500);
  assert.ok(only!.shown <= only!.total);
  assert.match(openTimesTable(), /^when\tkind\t.*\n.*\tmd\t12\tcopy\t/);
});

test('the last fifty are kept', () => {
  for (let i = 0; i < 53; i++) {
    const clock = new OpenClock();
    clock.size = i;
    clock.done('md');
  }
  assert.deepEqual([openTimes().length, openTimes()[0]!.size, openTimes().at(-1)!.size], [50, 3, 52]);
});

test('storage that is full or spoilt costs nothing but the record', () => {
  full = true;
  new OpenClock().done('md');
  kept['golem.openTimes'] = 'not json';
  assert.deepEqual(openTimes(), []);
});
