// What the person has seen of each document, kept in their account so every device agrees (docs/unread.md).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { DOCX, world, type World } from './harness.ts';
import { MAX_PER_REQUEST, type SeenAnswer } from '../src/seen.ts';

let w: World;
const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';

beforeEach(async () => {
  w = world();
  for (const email of [ALICE, BOB]) await w.signUp(email, email.split('@')[0]);
});
afterEach(() => w.restore());

const get = async (as: string): Promise<SeenAnswer> => (await (await w.call(as, 'GET', '/api/seen')).json()) as SeenAnswer;
const post = (as: string, body: unknown) => w.call(as, 'POST', '/api/seen', { body: JSON.stringify(body), type: 'application/json' });
const changes = async (as: string) => (await (await w.call(as, 'GET', '/api/changes')).json()) as { changes: number; seen: number };
const create = async (as: string, name = 'Doc.docx') =>
  (await (await w.call(as, 'POST', `/api/documents?name=${name}`, { body: new Uint8Array([1, 2, 3]), type: DOCX })).json()) as { id: string; updatedAt: number };

test('without a database nothing is kept', async () => {
  const answer = await get(BOB);
  assert.equal(answer.kept, false);
  assert.deepEqual(answer.marks, {});
  assert.equal((await post(BOB, { read: [{ id: 'abc', version: 5 }] })).status, 200);
  assert.deepEqual(await changes(BOB), { changes: 0, seen: 0 });
});

test('the baseline starts when first asked; marks only move forward; unread is kept until seen again', async () => {
  const doc = await create(ALICE);
  const before = Date.now();
  const first = await get(ALICE);
  assert.equal(first.kept, true);
  assert.ok(first.before >= doc.updatedAt && first.before >= before - 5);
  assert.deepEqual(first.marks, {});

  await post(ALICE, { read: [{ id: doc.id, version: 100 }] });
  assert.equal((await get(ALICE)).marks[doc.id], 100);
  await post(ALICE, { read: [{ id: doc.id, version: 50 }] }); // a device behind: stays
  assert.equal((await get(ALICE)).marks[doc.id], 100);

  // Unread keeps the version last seen, as its opposite; again changes nothing.
  await post(ALICE, { unread: [doc.id] });
  assert.equal((await get(ALICE)).marks[doc.id], -100);
  await post(ALICE, { unread: [doc.id] });
  assert.equal((await get(ALICE)).marks[doc.id], -100);
  await post(ALICE, { read: [{ id: doc.id, version: 60 }] });
  assert.equal((await get(ALICE)).marks[doc.id], 60);
  // Never marked: the baseline is what was seen.
  await post(ALICE, { unread: ['fresh'] });
  assert.equal((await get(ALICE)).marks.fresh, -first.before);
});

test('many marks in one request', async () => {
  await create(ALICE);
  await get(ALICE);
  const read = Array.from({ length: MAX_PER_REQUEST }, (_, i) => ({ id: `d${i}`, version: 1000 + i }));
  const unread = Array.from({ length: 70 }, (_, i) => `d${i}`);
  const response = await post(ALICE, { read, unread });
  assert.equal(response.status, 200, await response.clone().text());
  const answer = (await response.json()) as SeenAnswer;
  assert.equal(Object.keys(answer.marks).length, MAX_PER_REQUEST);
  assert.equal(answer.marks.d0, -1000);
  assert.equal(answer.marks.d69, -1069);
  assert.equal(answer.marks.d70, 1070);
  assert.equal(answer.marks[`d${MAX_PER_REQUEST - 1}`], 1000 + MAX_PER_REQUEST - 1);
});

test('marking all as read moves the baseline and forgets the marks', async () => {
  const doc = await create(ALICE);
  await post(ALICE, { read: [{ id: doc.id, version: 10 }], unread: ['other'] });
  const old = (await get(ALICE)).before;
  await new Promise((resolve) => setTimeout(resolve, 5));
  const all = (await (await post(ALICE, { all: true, unread: ['again'] })).json()) as SeenAnswer;
  assert.ok(all.before > old);
  assert.deepEqual(all.marks, { again: -all.before });
});

test('/api/changes moves with documents and with marks, and not otherwise', async () => {
  await create(ALICE);
  await get(ALICE);
  const start = await changes(ALICE);
  assert.deepEqual(await changes(ALICE), start);

  const doc = await create(ALICE, 'Two.docx');
  const afterCreate = await changes(ALICE);
  assert.ok(afterCreate.changes > start.changes);
  assert.equal(afterCreate.seen, start.seen);

  await new Promise((resolve) => setTimeout(resolve, 5));
  await post(ALICE, { read: [{ id: doc.id, version: doc.updatedAt }] });
  const afterMark = await changes(ALICE);
  assert.ok(afterMark.seen > afterCreate.seen);
  // Marks don't count as document changes: the cached lists stay.
  assert.equal(afterMark.changes, afterCreate.changes);

  // Marking what is already seen changes nothing for the other devices.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await post(ALICE, { read: [{ id: doc.id, version: doc.updatedAt }] });
  assert.equal((await changes(ALICE)).seen, afterMark.seen);
});

test('a move or rename leaves a document seen; a save makes it unread', async () => {
  const doc = await create(ALICE);
  await post(ALICE, { read: [{ id: doc.id, version: doc.updatedAt }] });
  const folder = crypto.randomUUID();
  assert.equal((await w.call(ALICE, 'PUT', `/api/folders/${folder}`, { body: JSON.stringify({ name: 'Archive', parentId: null }), type: 'application/json' })).status, 201);
  assert.equal((await w.call(ALICE, 'PATCH', `/api/documents/${doc.id}`, { body: JSON.stringify({ folderId: folder, name: 'Renamed.docx' }), type: 'application/json' })).status, 200);
  const listed = ((await (await w.call(ALICE, 'GET', '/api/documents')).json()) as { id: string; updatedAt: number }[]).find((d) => d.id === doc.id)!;
  assert.equal(listed.updatedAt, doc.updatedAt);

  const saved = (await (await w.call(ALICE, 'PUT', `/api/documents/${doc.id}`, { body: new Uint8Array([4, 5]), type: DOCX })).json()) as { updatedAt: number };
  assert.ok(saved.updatedAt > (await get(ALICE)).marks[doc.id]!);
});

test('updates turned off for a document or folder are kept, other devices hear of it, and marking all read leaves them', async () => {
  await create(ALICE);
  assert.deepEqual((await get(ALICE)).muted, []);
  const start = (await changes(ALICE)).seen;
  assert.deepEqual(((await (await post(ALICE, { mute: ['doc', 'folder'] })).json()) as SeenAnswer).muted, ['doc', 'folder']);
  const off = (await changes(ALICE)).seen;
  assert.ok(off > start);
  await post(ALICE, { all: true });
  assert.deepEqual((await get(ALICE)).muted, ['doc', 'folder']);
  const before = (await changes(ALICE)).seen;
  await post(ALICE, { unmute: ['doc'] });
  assert.deepEqual((await get(ALICE)).muted, ['folder']);
  assert.ok((await changes(ALICE)).seen > before);
  assert.equal((await post(ALICE, { mute: [5] })).status, 400);
});

test('bad requests are refused', async () => {
  await create(ALICE);
  assert.equal((await post(ALICE, { read: [{ id: 'x', version: 0 }] })).status, 400);
  assert.equal((await post(ALICE, { read: [{ id: 'has space', version: 3 }] })).status, 400);
  assert.equal((await post(ALICE, { unread: [5] })).status, 400);
  assert.equal((await post(ALICE, { unread: Array.from({ length: MAX_PER_REQUEST + 1 }, (_, i) => `d${i}`) })).status, 400);
  assert.equal((await w.call(ALICE, 'PUT', '/api/seen')).status, 405);
  assert.equal((await w.call(ALICE, 'POST', '/api/changes')).status, 405);
  assert.equal((await w.call(null, 'GET', '/api/seen')).status, 401);
});

const comments = async (as: string, doc: string) =>
  (await (await w.call(as, 'GET', `/api/seen/comments?doc=${doc}`)).json()) as { kept: boolean; recorded: boolean; keys: string[] };
const seeComments = (as: string, body: unknown) => w.call(as, 'POST', '/api/seen/comments', { body: JSON.stringify(body), type: 'application/json' });

test('the comments seen in a document are kept per document, and other devices hear of them', async () => {
  const doc = await create(ALICE);
  assert.deepEqual(await comments(ALICE, doc.id), { kept: true, doc: doc.id, recorded: false, keys: [] });
  // An empty list still makes the record.
  assert.equal((await seeComments(ALICE, { doc: doc.id, keys: [] })).status, 200);
  assert.deepEqual(await comments(ALICE, doc.id), { kept: true, doc: doc.id, recorded: true, keys: [] });
  const before = (await changes(ALICE)).seen;
  await new Promise((r) => setTimeout(r, 5));
  await seeComments(ALICE, { doc: doc.id, keys: ['abc123', 'def456'] });
  await seeComments(ALICE, { doc: doc.id, keys: ['abc123'] });
  assert.deepEqual((await comments(ALICE, doc.id)).keys.sort(), ['abc123', 'def456']);
  const after = (await changes(ALICE)).seen;
  assert.ok(after > before, `${before} -> ${after}`);
  // Another document's are its own; Mark All as Read forgets them all (they fall back on the baseline).
  assert.equal((await comments(ALICE, 'other')).recorded, false);
  await post(ALICE, { all: true });
  assert.equal((await comments(ALICE, doc.id)).recorded, false);
});

test('comment marks are checked, and need the person’s own database to be kept', async () => {
  assert.equal((await seeComments(ALICE, { doc: 'x', keys: ['NOT-A-KEY'] })).status, 400);
  assert.equal((await seeComments(ALICE, { doc: '../x', keys: [] })).status, 400);
  assert.equal((await w.call(ALICE, 'GET', '/api/seen/comments')).status, 400);
  assert.equal((await seeComments(BOB, { doc: 'x', keys: ['abc'] })).status, 200);
  assert.equal((await comments(BOB, 'x')).kept, false);
});
