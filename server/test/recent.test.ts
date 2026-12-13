// The documents opened lately: kept in the account, newest first, each open only ever moving a document forward, for people with sync.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { MAX_KEPT, MAX_LISTED } from '../src/recent.ts';
import { world, type World } from './harness.ts';

let w: World;
const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';

beforeEach(async () => {
  w = world();
  for (const email of [ALICE, BOB]) await w.signUp(email, email.split('@')[0]);
});
afterEach(() => w.restore());

type Answer = { kept: boolean; opened: { id: string; at: number }[]; now: number };
const post = async (as: string | null, body: unknown) => w.call(as, 'POST', '/api/recent', { body: JSON.stringify(body), type: 'application/json' });
const get = async (as: string | null) => (await (await w.call(as, 'GET', '/api/recent')).json()) as Answer;
const ids = (a: Answer) => a.opened.map((o) => o.id);

test('nothing opened lists nothing; opens are listed newest first, on the server’s clock', async () => {
  const empty = await get(ALICE);
  assert.deepEqual(empty.opened, []);
  assert.equal(typeof empty.now, 'number');
  const before = Date.now();
  const saved = await post(ALICE, { opened: [{ id: 'doc-a', age: 60_000 }, { id: 'doc-b', age: 0 }] });
  assert.equal(saved.status, 200);
  const answer = (await saved.json()) as Answer;
  assert.equal(answer.kept, true);
  assert.deepEqual(ids(answer), ['doc-b', 'doc-a']);
  assert.ok(answer.opened[0].at >= before && answer.opened[0].at <= answer.now);
  assert.ok(answer.opened[1].at <= answer.opened[0].at - 59_000);
  assert.deepEqual(ids(await get(ALICE)), ['doc-b', 'doc-a']);
  assert.deepEqual((await get(BOB)).opened, []); // people keep their own
});

test('opening again moves a document to the top; an older open from an offline device never moves it back', async () => {
  await post(ALICE, { opened: [{ id: 'doc-a', age: 2000 }, { id: 'doc-b', age: 1000 }] });
  await post(ALICE, { opened: [{ id: 'doc-a', age: 0 }] });
  assert.deepEqual(ids(await get(ALICE)), ['doc-a', 'doc-b']);
  await post(ALICE, { opened: [{ id: 'doc-a', age: 600_000 }] });
  assert.deepEqual(ids(await get(ALICE)), ['doc-a', 'doc-b']);
  // The same document twice in one request: the later open counts.
  await post(ALICE, { opened: [{ id: 'doc-b', age: 500_000 }, { id: 'doc-b', age: 0 }] });
  assert.deepEqual(ids(await get(ALICE)), ['doc-b', 'doc-a']);
});

test('an age can never put an open in the future', async () => {
  const before = Date.now();
  const answer = (await (await post(ALICE, { opened: [{ id: 'doc-a', age: -10 * 365 * 86_400_000 }] })).json()) as Answer;
  assert.ok(answer.opened[0].at >= before && answer.opened[0].at <= answer.now);
});

test('an age older than the clock (a spoiled time) puts the open last, never first', async () => {
  await post(ALICE, { opened: [{ id: 'doc-a', age: 0 }] });
  const answer = (await (await post(ALICE, { opened: [{ id: 'doc-b', age: Date.now() + 1000 }] })).json()) as Answer;
  assert.deepEqual(ids(answer), ['doc-a', 'doc-b']);
});

test('Remove from Recent and Clear Recent', async () => {
  await post(ALICE, { opened: [{ id: 'doc-a', age: 2 }, { id: 'doc-b', age: 1 }, { id: 'doc-c', age: 0 }] });
  assert.deepEqual(ids((await (await post(ALICE, { remove: ['doc-b'] })).json()) as Answer), ['doc-c', 'doc-a']);
  // Cleared first, then what this request opened: a device that cleared and opened since sends both.
  assert.deepEqual(ids((await (await post(ALICE, { clear: true, opened: [{ id: 'doc-d', age: 0 }] })).json()) as Answer), ['doc-d']);
});

test('only so many are kept, and fewer listed', async () => {
  for (let n = 0; n < MAX_KEPT + 20; n += 100)
    await post(ALICE, { opened: Array.from({ length: Math.min(100, MAX_KEPT + 20 - n) }, (_, i) => ({ id: `doc-${n + i}`, age: 1_000_000 - (n + i) })) });
  const listed = await get(ALICE);
  assert.equal(listed.opened.length, MAX_LISTED);
  assert.equal(listed.opened[0].id, `doc-${MAX_KEPT + 19}`);
  // The oldest are gone for good: opening one of the forgotten ones again doesn't bring the others back.
  await post(ALICE, { remove: listed.opened.map((o) => o.id) });
  const rest = await get(ALICE);
  assert.equal(rest.opened.length, MAX_KEPT - MAX_LISTED);
  assert.ok(!ids(rest).includes('doc-0'));
});

test('keeping needs sync; reading without it lists nothing; signed out is refused', async () => {
  w.env.REQUIRE_SUBSCRIPTION = 'true';
  assert.equal((await post(BOB, { opened: [{ id: 'doc-a', age: 0 }] })).status, 402);
  const bob = await get(BOB);
  assert.equal(bob.kept, false);
  assert.deepEqual(bob.opened, []);
  assert.equal((await w.call(null, 'GET', '/api/recent')).status, 401);
  assert.equal((await post(null, { opened: [] })).status, 401);
});

test('bad requests are refused', async () => {
  assert.equal((await post(ALICE, null)).status, 400);
  assert.equal((await post(ALICE, { opened: 'doc-a' })).status, 400);
  assert.equal((await post(ALICE, { opened: [{ id: 'bad id!', age: 0 }] })).status, 400);
  assert.equal((await post(ALICE, { opened: Array.from({ length: 101 }, (_, i) => ({ id: `d${i}`, age: 0 })) })).status, 400);
  assert.equal((await post(ALICE, { remove: [42] })).status, 400);
  assert.equal((await w.call(ALICE, 'PUT', '/api/recent', { body: '{}', type: 'application/json' })).status, 405);
});

test('a document emptied from the trash is forgotten; one only in the trash is kept, in case it comes back', async () => {
  const made = async (name: string) => (await (await w.call(ALICE, 'POST', `/api/documents?name=${name}`, { body: new Uint8Array([1, 2, 3]), type: 'application/octet-stream' })).json()) as { id: string };
  const gone = await made('Gone.txt');
  const kept = await made('Kept.txt');
  await post(ALICE, { opened: [{ id: gone.id, age: 1 }, { id: kept.id, age: 0 }] });
  assert.equal((await w.call(ALICE, 'DELETE', `/api/documents/${gone.id}`)).status, 204);
  assert.deepEqual(ids(await get(ALICE)), [kept.id, gone.id]);
  assert.equal((await w.call(ALICE, 'DELETE', '/api/trash')).status, 204);
  assert.deepEqual(ids(await get(ALICE)), [kept.id]);
});
