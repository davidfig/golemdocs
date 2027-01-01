// The upload queue (src/uploadQueue.ts): one at a time, kept for later when the account can't be
// reached, and never the same copy by two routes at once (a ZIP import's batch and an ordinary upload).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudError } from '../src/cloud.ts';
import { blocksCleaned, cleanedToSend, DamagedFile, inGoodTime, Unsendable } from '../src/encryption/cleaning.ts';
import { UploadQueue, type UploadHost } from '../src/uploadQueue.ts';

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

function queue(send: (id: string) => Promise<void> = async () => {}, over: Partial<UploadHost> = {}) {
  const sent: string[] = [];
  const events: string[] = [];
  const host: UploadHost = {
    enabled: () => true,
    send: async (id) => {
      sent.push(id);
      await send(id);
    },
    settled: () => {},
    noSync: () => events.push('noSync'),
    retry: () => events.push('retry'),
    changed: () => {},
    ...over,
  };
  return { q: new UploadQueue(host, { delayMs: 5, offlineRetryMs: 10 }), sent, events };
}

test('a scheduled upload goes once editing pauses, once however often it was saved, one at a time', async () => {
  let running = 0;
  let most = 0;
  const { q, sent } = queue(async () => {
    most = Math.max(most, ++running);
    await tick(2);
    running--;
  });
  q.schedule('a');
  q.schedule('a');
  q.schedule('b');
  assert.deepEqual(sent, [], 'not before the pause');
  await tick(10);
  await q.flush();
  assert.deepEqual(sent, ['a', 'b']);
  assert.equal(most, 1);
});

test('refused because its room is being handed the document, or saves it, an upload is tried again: the room may not have what it has', async () => {
  const realTimeout = globalThis.setTimeout;
  for (const code of ['handoff', undefined]) {
    const waits: number[] = [];
    let refuse = 3;
    const { q, sent } = queue(async () => {
      if (refuse-- > 0) throw new CloudError(423, 'wait', code);
    });
    globalThis.setTimeout = ((go: () => void, ms = 0) => {
      if (ms >= 1000) waits.push(ms);
      return realTimeout(go, ms >= 1000 ? 5 : ms);
    }) as typeof setTimeout;
    try {
      q.add('a');
      await q.flush();
      await new Promise((resolve) => realTimeout(resolve, 60));
    } finally {
      globalThis.setTimeout = realTimeout;
    }
    assert.deepEqual(sent, ['a', 'a', 'a', 'a']);
    assert.deepEqual(waits, code ? [3000, 6000, 12_000] : [15_000, 15_000, 15_000], 'shared, it is steady: they may be done at any time');
  }
});

test('shared for long, an upload is tried less and less often, without a sudden long wait', async () => {
  const realTimeout = globalThis.setTimeout;
  const waits: number[] = [];
  let refuse = 15;
  const { q } = queue(async () => {
    if (refuse-- > 0) throw new CloudError(423, 'wait');
  });
  globalThis.setTimeout = ((go: () => void, ms = 0) => {
    if (ms >= 1000) waits.push(ms / 1000);
    return realTimeout(go, ms >= 1000 ? 1 : ms);
  }) as typeof setTimeout;
  try {
    q.add('a');
    await q.flush();
    for (let i = 0; i < 500 && (waits.length < 15 || refuse >= 0); i++) await new Promise((resolve) => realTimeout(resolve, 10));
  } finally {
    globalThis.setTimeout = realTimeout;
  }
  assert.deepEqual(waits, [...Array(8).fill(15), 30, 60, 120, 240, 480, 960, 960]);
});

test('unreachable, a copy stays queued, the queue says it is offline, and asks to try again later', async () => {
  const { q, sent, events } = queue(async () => {
    throw new TypeError('fetch failed');
  });
  q.add('a', 'b');
  await q.flush();
  assert.deepEqual(sent, ['a'], 'the rest wait too');
  assert.equal(q.offline, true);
  assert.ok(q.pending('a') && q.pending('b'));
  await tick(20);
  assert.deepEqual(events, ['retry']);
});

test('signed out elsewhere, copies wait; refused, the reason is kept; no sync, the app is told', async () => {
  const outcome: Record<string, Error> = { a: new CloudError(401, 'signed out'), b: new CloudError(500, 'disk full'), c: new CloudError(402, 'no sync') };
  const signedOut = queue(async (id) => {
    throw outcome[id]!;
  });
  signedOut.q.add('a', 'b');
  await signedOut.q.flush();
  assert.equal(signedOut.q.signedOut, true);
  assert.ok(signedOut.q.pending('a'));

  const refused = queue(async (id) => {
    throw outcome[id]!;
  });
  refused.q.add('b', 'c');
  await refused.q.flush();
  assert.equal(refused.q.failures.get('b'), 'disk full');
  assert.deepEqual(refused.events, ['noSync']);
});

test('copies held for a batch are not uploaded on their own meanwhile; what the batch did not take goes afterwards', async () => {
  const { q, sent } = queue();
  q.hold('a');
  q.hold('b');
  await q.flush(); // the tab was hidden, say
  assert.deepEqual(sent, [], 'both would make the same document');
  await q.sendBatch(['a', 'b'], async () => ['a']);
  await q.flush();
  assert.deepEqual(sent, ['b']);
});

test('a copy deleted while it waits for its batch is left out of it', async () => {
  const { q } = queue();
  q.hold('a');
  q.hold('b');
  await q.forget(['a']);
  let batched: string[] = [];
  await q.sendBatch(['a', 'b'], async (ids) => ((batched = ids), ids));
  assert.deepEqual(batched, ['b']);
});

test('deleting a copy that is uploading waits for that upload to finish, and nothing starts it again', async () => {
  let finish!: () => void;
  const { q, sent } = queue(() => new Promise<void>((resolve) => (finish = resolve)));
  q.add('a');
  void q.flush();
  await tick();
  assert.equal(q.uploading, 'a');
  let forgotten = false;
  const forgetting = q.forget(['a']).then(() => (forgotten = true));
  await tick();
  assert.equal(forgotten, false);
  finish();
  await forgetting;
  q.add(); // nothing
  await q.flush();
  assert.deepEqual(sent, ['a']);
});

test('settled only once nothing waits to be uploaded or is being uploaded', async () => {
  let finish = () => {};
  const { q } = queue(() => new Promise<void>((resolve) => (finish = resolve)));
  assert.equal(q.settled, true);
  q.schedule('a');
  assert.equal(q.settled, false, 'waiting for the pause');
  await tick(10);
  assert.equal(q.settled, false, 'being uploaded');
  finish();
  await tick();
  assert.equal(q.settled, true);
});

test('a copy that can’t be got ready is a failure that is told; one that may go another time is tried again by itself', async () => {
  let broken = true;
  const { q, sent } = queue(async (id) => {
    if (id === 'damaged') throw new Unsendable('It couldn’t be read.', false);
    if (id === 'unlucky' && broken) throw new Unsendable('Not this time.', true);
  });
  q.add('damaged', 'unlucky', 'fine');
  await q.flush();
  assert.deepEqual([...q.failures], [['damaged', 'It couldn’t be read.'], ['unlucky', 'Not this time.']]);
  broken = false;
  await tick(40);
  assert.deepEqual(sent, ['damaged', 'unlucky', 'fine', 'unlucky']);
  assert.deepEqual([...q.failures.keys()], ['damaged']);
});

test('an upload that is slow to get ready lets the others go meanwhile, is never sent twice at once, and is still waited for when deleted', async () => {
  let finish!: () => void;
  const { q, sent } = queue((id) => (id === 'stuck' ? new Promise<void>((resolve) => (finish = resolve)) : Promise.resolve()));
  q.add('stuck', 'a', 'b');
  const flushed = q.flush();
  await tick();
  q.stepAside('a'); // (not the one being sent)
  await tick();
  assert.deepEqual(sent, ['stuck']);
  q.stepAside('stuck');
  await flushed;
  assert.deepEqual(sent, ['stuck', 'a', 'b']);
  assert.ok(q.pending('stuck') && !q.settled);
  q.add('stuck'); // saved again
  await q.flush();
  assert.equal(sent.length, 3);
  finish();
  await tick(5);
  assert.deepEqual(sent, ['stuck', 'a', 'b', 'stuck']);
  q.stepAside('stuck');
  await tick();
  let done = false;
  void q.asideDone().then(() => (done = true)); // as signing out does
  let forgotten = false;
  void q.forget(['stuck']).then(() => (forgotten = true));
  await tick(5);
  assert.ok(!forgotten && !done);
  finish();
  await tick(5);
  assert.ok(forgotten && done && q.settled);
});

test('a worker that never answers is a failure in the end, and the others are told not to wait before that', async () => {
  let slow = 0;
  await assert.rejects(inGoodTime(new Promise(() => {}), 'Note.md', 1, () => slow++, { asideMs: 5, timeoutMs: 20 }), /Note\.md/);
  assert.equal(slow, 1);
  assert.equal(await inGoodTime(Promise.resolve(3), 'Note.md', 1, () => slow++, { asideMs: 5, timeoutMs: 20 }), 3);
  await tick(10);
  assert.equal(slow, 1);
});

test('what can’t be cleaned is sent as it is only when nothing is encrypted by a list just asked for', async () => {
  const fails = (error: Error) => async () => Promise.reject(error);
  const failures = [new DamagedFile('bad'), new Error('the worker failed, or took too long')];
  for (const error of failures) {
    let asked = 0;
    assert.equal(await cleanedToSend(fails(error), () => false, async () => void asked++), null);
    assert.equal(asked, 1);
    const kept = (e: unknown) => e instanceof Unsendable && e.message === error.message && e.again === !(error instanceof DamagedFile);
    await assert.rejects(cleanedToSend(fails(error), () => true, async () => {}), kept);
    let known = false;
    await assert.rejects(cleanedToSend(fails(error), () => known, async () => void (known = true)), kept, 'the list says something is');
    await assert.rejects(cleanedToSend(fails(error), () => false, fails(new TypeError('offline'))), TypeError);
  }
});

test('a search index that never answers fails the one copy that waits for it, and keeps no other waiting', async () => {
  let slow = 0;
  const stuck = blocksCleaned({ mayShow: () => new Promise(() => {}), listed: async () => {}, clean: async () => null });
  await assert.rejects(inGoodTime(stuck, 'Note.md', 1, () => slow++, { asideMs: 1, timeoutMs: 20 }), /Note\.md/);
  assert.equal(slow, 1);
  const steps: string[] = [];
  await blocksCleaned({ mayShow: async () => true, listed: async () => void steps.push('listed'), clean: async () => (steps.push('cleaned'), null) });
  assert.deepEqual(steps, ['listed', 'cleaned']);
});
