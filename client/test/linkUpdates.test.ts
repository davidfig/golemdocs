// The order links are written again in after renames and moves (src/linkUpdates.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { LinkUpdates } from '../src/linkUpdates.ts';

function queue(answerMs = 5000, updateMs = 5000) {
  const done: string[] = [];
  const failures: string[] = [];
  const updates = new LinkUpdates((e) => failures.push(e.message), answerMs, updateMs);
  const ask = (name: string, work: () => Promise<void> = async () => {}) =>
    updates.ask(async () => {
      await work();
      done.push(name);
    });
  return { updates, done, failures, ask };
}

test('links are written in the order the changes were asked for, not the order they were answered', async () => {
  const { updates, done, ask } = queue();
  const [first, second] = [ask('first'), ask('second')];
  second();
  await wait(20);
  assert.deepEqual(done, []);
  first();
  await updates.settled(1000);
  assert.deepEqual(done, ['first', 'second']);
});

test('a change that failed, and an update that did, hold up nothing', async () => {
  const { updates, done, failures, ask } = queue();
  const [refused, broken, last] = [ask('refused'), ask('broken', () => Promise.reject(new Error('no'))), ask('last')];
  last();
  broken();
  refused(false);
  await updates.settled(1000);
  assert.deepEqual(done, ['last']);
  assert.deepEqual(failures, ['no']);
});

test('a change with no answer, and an update that never ends, hold up the rest only for a while; a late answer still counts', async () => {
  const { updates, done, ask } = queue(30, 30);
  const [late, hanging, last] = [ask('late'), ask('hanging', () => new Promise(() => {})), ask('last')];
  hanging();
  last();
  await updates.settled(1000);
  assert.deepEqual(done, ['last']);
  late();
  await wait(20);
  assert.deepEqual(done, ['last', 'late']);
});

test('what waits for the links waits no longer than it says', async () => {
  const { updates, ask } = queue();
  ask('hanging', () => new Promise(() => {}))();
  const from = performance.now();
  await updates.settled(30);
  assert.ok(performance.now() - from < 1000);
});
