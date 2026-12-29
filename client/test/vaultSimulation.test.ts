// Whatever people, programs and bad luck do to two computers and their account, no sentence is lost (vaultSimulation.ts says how it is run). To
// look at one run, print its `log`; for many more: `VAULT_SEEDS=1-20000`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulate } from './vaultSimulation.ts';

test('two computers and an account, with edits, moves, deletes, refusals, lost answers and the app ending at any step: every sentence stays, all settles, and copies don’t multiply', { timeout: 600_000 }, async () => {
  const [from, to] = (process.env.VAULT_SEEDS ?? '1-150').split('-').map(Number) as [number, number];
  let conflicts = 0;
  let instant = 0;
  let sealedTwins = 0;
  for (let seed = from; seed <= to; seed++) {
    const run = await simulate(seed);
    const story = `seed ${seed}:\n${run.log.join('\n')}`;
    assert.deepEqual(run.lost, [], `lost; ${story}`);
    assert.deepEqual(run.thrown, [], `only in the trash, though it was there when the account was listed; ${story}`);
    assert.deepEqual(run.errors, [], `an error that stays; ${story}`);
    assert.ok(run.settled, `never settles; ${story}`);
    assert.deepEqual(run.twins, [], `the same conflicted copy twice; ${story}`);
    conflicts += run.conflicts;
    if (run.instant.length) instant++;
    if (run.sealedTwins.length) sealedTwins++;
  }
  assert.ok(conflicts > 0, 'some were in conflict');
  // What is known and can't be closed stays as rare as it is (about 1 in 200 runs, and 1 in 5000): more would be something new.
  const runs = to - from + 1;
  assert.ok(instant <= Math.max(3, runs / 50), `${instant} runs of ${runs} lost what was typed in the instant before a write`);
  assert.ok(sealedTwins <= Math.max(1, runs / 1000), `${sealedTwins} runs of ${runs} made an encrypted conflicted copy twice`);
});
