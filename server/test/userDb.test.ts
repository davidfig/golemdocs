// onceAcrossRequests (userDb.ts): a directory catalogue is migrated once per process, and requests that
// arrive during the migration wait on their own timers rather than on the migrating request's promise.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onceAcrossRequests } from '../src/userDb.ts';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 1));

test('requests that arrive together run the migration once, and every one waits for it to finish', async () => {
  const started = new Map<string, number | 'done'>();
  let runs = 0;
  let finish!: () => void;
  const run = () => {
    runs++;
    return new Promise<void>((resolve) => (finish = resolve));
  };
  let done = 0;
  const all = [1, 2, 3].map(() => onceAcrossRequests(started, 'u', run, Date.now, tick).then(() => done++));
  await tick();
  assert.equal(runs, 1);
  assert.equal(done, 0, 'nobody goes on before the migration is done');
  finish();
  await Promise.all(all);
  assert.equal(done, 3);
  await onceAcrossRequests(started, 'u', run);
  assert.equal(runs, 1, 'a later request does not migrate again');
});

test('a migration that failed is tried again by the next request', async () => {
  const started = new Map<string, number | 'done'>();
  await assert.rejects(onceAcrossRequests(started, 'u', async () => { throw new Error('busy'); }));
  let runs = 0;
  await onceAcrossRequests(started, 'u', async () => { runs++; });
  assert.equal(runs, 1);
  assert.equal(started.get('u'), 'done');
});

test('a migration left hanging (its request went away) is taken over once it is stale', async () => {
  let clock = 0;
  const started = new Map<string, number | 'done'>([['u', 0]]);
  let runs = 0;
  await onceAcrossRequests(started, 'u', async () => { runs++; }, () => clock, async () => { clock += 10_000; });
  assert.equal(runs, 1);
  assert.equal(started.get('u'), 'done');
});
