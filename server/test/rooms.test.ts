// The Worker's side of multiplayer: who gets through to a document's room, and what it is told.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { DOCX, ORIGIN, world, type World } from './harness.ts';

let w: World;
const OWNER = 'owner@example.com';
const ALICE = 'alice@example.com';
const BOB = 'bob@example.com';

beforeEach(async () => {
  w = world();
  for (const email of [OWNER, ALICE, BOB]) await w.signUp(email);
});
afterEach(() => w.restore());

async function create(): Promise<string> {
  return ((await (await w.call(OWNER, 'POST', '/api/documents?name=Doc.docx', { body: new Uint8Array([1]), type: DOCX })).json()) as any).id;
}
const share = (id: string, email: string, role: string) =>
  w.call(OWNER, 'PUT', `/api/documents/${id}/shares`, { body: JSON.stringify({ email, role }), type: 'application/json' });
const connect = (as: string | null, id: string, headers: Record<string, string> = { origin: ORIGIN, upgrade: 'websocket' }) =>
  w.call(as, 'GET', `/api/rooms/${id}`, { headers });

test('only people with access reach the room, and it is told their role from the server’s records', async () => {
  const id = await create();
  assert.equal((await connect(null, id)).status, 401);
  assert.equal((await connect(ALICE, id)).status, 404, 'not shared with her');
  assert.equal(w.roomCalls.length, 0);

  await share(id, ALICE, 'viewer');
  assert.equal((await connect(ALICE, id)).status, 204);
  await connect(OWNER, id);
  const [alice, owner] = w.roomCalls.map((c) => c.headers);
  assert.equal(alice!.get('x-role'), 'viewer');
  assert.equal(owner!.get('x-role'), 'owner');
  assert.equal(alice!.get('x-owner'), owner!.get('x-user'));
  assert.equal(alice!.get('x-doc'), id);
});

test('a client cannot claim a role by sending the room’s headers itself', async () => {
  const id = await create();
  await share(id, ALICE, 'viewer');
  await connect(ALICE, id, { origin: ORIGIN, upgrade: 'websocket', 'x-role': 'owner', 'x-user': 'someone-else' });
  assert.equal(w.roomCalls[0]!.headers.get('x-role'), 'viewer');
  assert.notEqual(w.roomCalls[0]!.headers.get('x-user'), 'someone-else');
});

test('a WebSocket from another origin is refused (cookies would otherwise ride along)', async () => {
  const id = await create();
  assert.equal((await connect(OWNER, id, { origin: 'https://evil.example', upgrade: 'websocket' })).status, 403);
  assert.equal((await connect(OWNER, id, { origin: '', upgrade: 'websocket' })).status, 403);
});

test('the room’s current document is served to anyone with access', async () => {
  const id = await create();
  await share(id, ALICE, 'viewer');
  assert.equal((await w.call(ALICE, 'GET', `/api/rooms/${id}/document`)).status, 200);
  assert.equal((await w.call(BOB, 'GET', `/api/rooms/${id}/document`)).status, 404);
  assert.equal(w.roomCalls.at(-1)!.path, '/document');
});

test('uploading the file is refused while the room is the one saving', async () => {
  const id = await create();
  w.room.maySave = false;
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: new Uint8Array([9]), type: DOCX })).status, 423);
  w.room.maySave = true;
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: new Uint8Array([9]), type: DOCX })).status, 200);
});

test('while the room is the one saving, no request can replace the file (whole, delta or conditional), but renaming and moving still work', async () => {
  const id = await create();
  const bytes = async () => new Uint8Array(await (await w.call(OWNER, 'GET', `/api/documents/${id}`)).arrayBuffer());
  const before = await bytes();
  w.room.maySave = false;
  const attempts = [
    w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: new Uint8Array([9]), type: DOCX }),
    w.call(OWNER, 'PUT', `/api/documents/${id}?name=Other.docx&base=0`, { body: new Uint8Array([9]), type: DOCX }),
    w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: new Uint8Array([9]), type: 'application/vnd.golemdocs.delta' }),
  ];
  for (const response of await Promise.all(attempts)) assert.equal(response.status, 423);
  assert.deepEqual(await bytes(), before, 'the file is as it was');
  const renamed = await w.call(OWNER, 'PATCH', `/api/documents/${id}`, { body: JSON.stringify({ name: 'Renamed.docx' }), type: 'application/json' });
  assert.equal(renamed.status, 200);
  assert.deepEqual(await bytes(), before);
});

test('while the room is being handed the document, only that save goes in: anyone else’s is told to wait', async () => {
  const id = await create();
  await share(id, ALICE, 'editor');
  const aliceId = ((await (await w.call(OWNER, 'GET', `/api/documents/${id}/shares`)).json()) as any[])[0].userId;
  const now = async () => ((await (await w.call(OWNER, 'GET', '/api/documents')).json()) as any[])[0].updatedAt as number;
  const put = async (as: string, query: string, byte: number) => w.call(as, 'PUT', `/api/documents/${id}${query}`, { body: new Uint8Array([byte]), type: DOCX });
  w.room.handingOver = aliceId;
  const before = await now();
  // What was typed offline, sent as its writer comes into the room.
  const refused = await put(OWNER, `?base=${before}`, 9);
  assert.equal(refused.status, 423);
  assert.equal(((await refused.json()) as any).code, 'handoff');
  assert.equal((await put(OWNER, '', 9)).status, 423);
  assert.equal((await put(ALICE, `?base=${before}`, 9)).status, 423, 'an ordinary save of the one who hands it over, too');
  // The one asked says so, and what it goes on from: never over a version it hasn't seen.
  assert.equal((await put(ALICE, `?handoff=1&base=${before - 1}`, 7)).status, 409);
  assert.equal((await put(ALICE, `?handoff=1&base=${before}`, 7)).status, 200);
  // The room is shared by then: it is too late for that as well.
  w.room.maySave = false;
  assert.equal((await put(ALICE, `?handoff=1&base=${await now()}`, 8)).status, 423);
});

test('a page of 0.71.2 hands the document over without saying so: it goes in, and what it goes over is kept', async () => {
  const id = await create();
  await share(id, ALICE, 'editor');
  const aliceId = ((await (await w.call(OWNER, 'GET', `/api/documents/${id}/shares`)).json()) as any[])[0].userId;
  const versions = async () => ((await (await w.call(OWNER, 'GET', `/api/documents/${id}/versions`)).json()) as any[]).length;
  const put = (as: string, byte: number) => w.call(as, 'PUT', `/api/documents/${id}`, { body: new Uint8Array([byte]), type: DOCX });
  await put(ALICE, 2); // (one is kept of the first)
  const before = await versions();
  await put(ALICE, 3);
  assert.equal(await versions(), before, 'too soon for another, as a rule');
  w.room.handingOver = aliceId;
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}?waits=1`, { body: new Uint8Array([9]), type: DOCX })).status, 423);
  assert.equal((await put(ALICE, 4)).status, 200);
  assert.equal(await versions(), before + 1);
});

test('with a room object from before the deploy, which doesn’t say it is being handed the document, saves go as before', async () => {
  const id = await create();
  assert.equal(w.room.handingOver, undefined);
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: new Uint8Array([9]), type: DOCX })).status, 200);
});

test('a save that took a while to come is refused if the room has become the one saving meanwhile', async () => {
  const id = await create();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new Uint8Array([9]));
      await new Promise((resolve) => setTimeout(resolve, 400));
      w.room.maySave = false;
      controller.close();
    },
  });
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body, type: DOCX })).status, 423);
  assert.deepEqual([...new Uint8Array(await (await w.call(OWNER, 'GET', `/api/documents/${id}`)).arrayBuffer())], [1]);
});

/** A document of the owner's that ALICE may change, whose room she is asked to hand it to. */
async function handedBy(): Promise<{ id: string; now: () => Promise<number>; put: (as: string, query: string, body: BodyInit, type?: string) => Promise<Response>; versions: () => Promise<{ version: number; name: string | null; text: string }[]>; file: () => Promise<string> }> {
  const id = await create();
  await share(id, ALICE, 'editor');
  w.room.handingOver = ((await (await w.call(OWNER, 'GET', `/api/documents/${id}/shares`)).json()) as any[])[0].userId;
  const textOf = async (path: string) => String.fromCharCode(...new Uint8Array(await (await w.call(OWNER, 'GET', path)).arrayBuffer()));
  return {
    id,
    now: async () => ((await (await w.call(OWNER, 'GET', '/api/documents')).json()) as any[])[0].updatedAt,
    put: (as, query, body, type = DOCX) => w.call(as, 'PUT', `/api/documents/${id}${query}`, { body, type }),
    versions: async () => Promise.all(((await (await w.call(OWNER, 'GET', `/api/documents/${id}/versions`)).json()) as any[]).map(async (v) => ({ ...v, text: await textOf(`/api/documents/${id}/versions/${v.version}`) }))),
    file: () => textOf(`/api/documents/${id}`),
  };
}

test('handing the document over is for the one the room asked: anyone else who says so is told to wait', async () => {
  const d = await handedBy();
  const base = await d.now();
  assert.equal((await d.put(OWNER, `?handoff=1&base=${base}`, 'owner')).status, 423);
  assert.equal((await d.put(OWNER, '?handoff=1&waits=1', 'owner')).status, 423);
  assert.equal(await d.now(), base);
  assert.equal((await d.put(ALICE, `?handoff=1&base=${base}`, 'alice')).status, 200);
});

test('handed over without saying what it goes over, that is kept as a version, whatever the room says', async () => {
  const d = await handedBy();
  await d.put(ALICE, `?handoff=1&base=${await d.now()}`, 'two');
  for (const [handingOver, text] of [[w.room.handingOver, 'three'], [undefined, 'four']] as const) {
    w.room.handingOver = handingOver;
    const before = await d.file();
    assert.equal((await d.put(ALICE, '?handoff=1', text)).status, 200);
    assert.ok((await d.versions()).some((v) => v.text === before), `${before} is kept`);
  }
});

/** A few milliseconds on: a version is known by when it was kept, and those of one moment aren't in order. */
const later = () => new Promise((resolve) => setTimeout(resolve, 3));

test('handed over to a room that has gone on without it, it is refused: whoever is there has typed in another since', async () => {
  const d = await handedBy();
  const base = await d.now();
  w.room.handingOver = null;
  assert.equal((await d.put(OWNER, `?base=${base}`, 'typed there')).status, 200);
  const versions = await d.versions();
  // Whatever it says it goes on from: the version it knew, the one there is now (looked up since), or none.
  for (const query of [`&base=${base}&keep=Replaced`, `&base=${await d.now()}&keep=Replaced`, '']) {
    const answer = await d.put(ALICE, `?handoff=1&waits=1${query}`, 'without it');
    assert.equal(answer.status, 423);
    assert.notEqual(((await answer.json()) as any).code, 'handoff', 'nothing to wait for');
  }
  assert.equal(await d.file(), 'typed there');
  assert.deepEqual(await d.versions(), versions);
});

test('what the owner saved is kept when someone else’s page that doesn’t say what it goes over saves, once and not for each save', async () => {
  const d = await handedBy();
  w.room.handingOver = null;
  await d.put(ALICE, `?base=${await d.now()}`, 'alice 0');
  await d.put(OWNER, `?base=${await d.now()}`, 'owner'); // (one is kept already, and it is too soon for another as a rule)
  const before = (await d.versions()).length;
  await d.put(ALICE, '', 'alice 1');
  assert.ok((await d.versions()).some((v) => v.text === 'owner'));
  await d.put(ALICE, '', 'alice 2');
  await d.put(ALICE, '', 'alice 3');
  assert.equal((await d.versions()).length, before + 1);
  // Nor for the owner's own saves without one.
  await d.put(OWNER, '?waits=1', 'owner 2');
  await d.put(OWNER, '?waits=1', 'owner 3');
  assert.equal((await d.versions()).length, before + 2, 'only what someone else had saved');
});

test('handed over over a version its page hasn’t seen: that is kept under the name given, all in one request', async () => {
  const d = await handedBy();
  const base = await d.now();
  w.room.handingOver = null;
  assert.equal((await d.put(OWNER, `?base=${base}`, 'offline')).status, 200);
  const seen = await d.now();
  // (A room from before the deploy doesn't say what it waits for: an ordinary save, which goes over nothing unseen.)
  w.room.handingOver = undefined;
  assert.equal((await d.put(ALICE, `?handoff=1&base=${base}&keep=Replaced`, 'alice')).status, 409);
  w.room.handingOver = ((await (await w.call(OWNER, 'GET', `/api/documents/${d.id}/shares`)).json()) as any[])[0].userId;
  const answer = await d.put(ALICE, `?handoff=1&base=${base}&keep=Replaced`, 'alice');
  assert.equal(answer.status, 200);
  assert.deepEqual(((await answer.json()) as any).replaced, { version: seen, named: true });
  assert.equal(await d.file(), 'alice');
  assert.deepEqual((await d.versions()).filter((v) => v.version === seen).map((v) => [v.name, v.text]), [['Replaced', 'offline']]);
  // One the person has named keeps its name.
  const third = await d.now();
  await w.call(OWNER, 'POST', `/api/documents/${d.id}/versions`, { body: JSON.stringify({ name: 'Draft' }), type: 'application/json' });
  const again = await d.put(ALICE, `?handoff=1&base=${base}&keep=Replaced`, 'alice 2');
  assert.deepEqual(((await again.json()) as any).replaced, { version: third, named: false });
  assert.equal((await d.versions()).find((v) => v.version === third)!.name, 'Draft');
});

test('the room is told as the document it waits for comes in, and again just before it is written', async () => {
  const d = await handedBy();
  w.roomCalls.length = 0;
  await d.put(ALICE, `?handoff=1&base=${await d.now()}`, 'alice');
  const asked = w.roomCalls.filter((c) => c.path === '/state').map((c) => new URL(c.url).searchParams);
  assert.deepEqual(asked.map((q) => [q.get('handing'), q.has('writing')]), [[w.room.handingOver, false], [w.room.handingOver, true]]);
  w.roomCalls.length = 0;
  w.room.handingOver = null;
  await d.put(OWNER, `?base=${await d.now()}`, 'owner');
  assert.ok(w.roomCalls.every((c) => !new URL(c.url).searchParams.has('handing')), 'an ordinary save says nothing of the kind');
});

test('refused while the room is handed the document, what a page from before that sends is kept as a version; one that waits sends it again', async () => {
  const d = await handedBy();
  const base = await d.now();
  assert.equal((await d.put(OWNER, `?base=${base}&waits=1`, 'waits')).status, 423);
  assert.equal((await d.versions()).length, 0);
  const refused = await d.put(OWNER, `?base=${base}`, 'typed offline');
  assert.equal(refused.status, 423);
  const kept = async () => (await d.versions()).filter((v) => v.version !== base); // (the file itself is kept too)
  assert.deepEqual((await kept()).map((v) => v.text), ['typed offline']);
  assert.ok((await kept())[0]!.name, 'named, so it is never thinned out');
  assert.equal(await d.file(), String.fromCharCode(1), 'the file is as it was');
  assert.equal(await d.now(), base);
  // Two at once, and the same again.
  await Promise.all([d.put(OWNER, `?base=${base}`, 'more'), d.put(OWNER, `?base=${base}`, 'and more')]);
  assert.deepEqual((await kept()).map((v) => v.text).sort(), ['and more', 'more', 'typed offline']);
  // Sent again as it was, it is kept once.
  await later();
  await d.put(OWNER, `?base=${base}`, 'again');
  await later();
  await d.put(OWNER, `?base=${base}`, 'again');
  assert.equal((await kept()).filter((v) => v.text === 'again').length, 1);
  await w.call(OWNER, 'DELETE', `/api/documents/${d.id}/versions/${(await kept()).find((v) => v.text === 'again')!.version}`);
  // What it has already is not kept twice.
  await d.put(OWNER, `?base=${base}`, new Uint8Array([1]));
  assert.equal((await kept()).length, 3);
  // Someone who may only look, or nothing at all, or too much: as ever.
  await share(d.id, BOB, 'viewer');
  assert.equal((await d.put(BOB, '', 'looking')).status, 403);
  assert.equal((await kept()).length, 3);
  // Its checkpoints go on as usual afterwards.
  w.room.handingOver = null;
  assert.equal((await d.put(OWNER, `?base=${base}`, 'later')).status, 200);
  assert.ok((await d.versions()).some((v) => v.version === base && v.text === String.fromCharCode(1)));
});

test('a page from before handovers that hands it over far too late, as the same person, replaces nothing that isn’t kept', async () => {
  const d = await handedBy();
  w.room.handingOver = null;
  await d.put(OWNER, `?base=${await d.now()}`, 'one');
  await d.put(OWNER, `?base=${await d.now()}`, 'typed on another device'); // (too soon for a version of it as a rule)
  assert.equal((await d.put(OWNER, '', 'without it')).status, 200);
  assert.ok((await d.versions()).some((v) => v.text === 'typed on another device'));
});

test('however many refused saves are kept, no version a person named goes for them', async () => {
  const d = await handedBy();
  const aliceId = w.room.handingOver!;
  w.room.handingOver = null;
  for (let i = 0; i < 95; i++) {
    await d.put(OWNER, `?base=${await d.now()}`, `text ${i}`);
    await w.call(OWNER, 'POST', `/api/documents/${d.id}/versions`, { body: JSON.stringify({ name: `Mine ${i}` }), type: 'application/json' });
  }
  w.room.handingOver = aliceId;
  for (let i = 0; i < 30; i++) {
    await d.put(OWNER, '', `refused ${i}`);
    await later();
  }
  w.room.handingOver = null;
  await d.put(OWNER, `?base=${await d.now()}`, 'the end');
  const versions = await d.versions();
  assert.equal(versions.filter((v) => v.name?.startsWith('Mine')).length, 95);
  const refused = versions.filter((v) => v.text.startsWith('refused'));
  assert.equal(refused.length, 20);
  assert.ok(refused.some((v) => v.text === 'refused 29') && !refused.some((v) => v.text === 'refused 9'), 'the latest stay');
});

test('withdrawing access disconnects the person, and deleting the document closes the room', async () => {
  const id = await create();
  await share(id, ALICE, 'editor');
  const aliceId = ((await (await w.call(OWNER, 'GET', `/api/documents/${id}/shares`)).json()) as any[])[0].userId;
  w.roomCalls.length = 0;
  await w.call(OWNER, 'DELETE', `/api/documents/${id}/shares/${aliceId}`);
  assert.equal(w.roomCalls[0]!.path, '/kick');
  await w.call(OWNER, 'DELETE', `/api/documents/${id}`);
  assert.equal(w.roomCalls.at(-1)!.path, '/end');
});

test('the room’s file write updates the bytes and the catalogue row, and never resurrects a deleted document', async () => {
  const { CloudFiles } = await import('../src/room.ts');
  const id = await create();
  const owner = ((await (await w.call(OWNER, 'GET', `/api/documents`)).json()) as any[])[0];
  const ownerId = [...w.objects.keys()][0]!.split('/')[0]!;
  const files = new CloudFiles(w.env, () => ownerId, () => id);

  assert.deepEqual([...(await files.read())!], [1]);
  assert.equal(await files.write(new Uint8Array([7, 7, 7])), true);
  assert.deepEqual([...(await files.read())!], [7, 7, 7]);
  const after = ((await (await w.call(OWNER, 'GET', `/api/documents`)).json()) as any[])[0];
  assert.equal(after.size, 3);
  assert.ok(after.updatedAt >= owner.updatedAt);

  await w.call(OWNER, 'DELETE', `/api/documents/${id}`);
  assert.equal(await files.write(new Uint8Array([8])), false);
  await w.call(OWNER, 'DELETE', '/api/trash');
  assert.equal(await files.read(), null);
});

// --- Pictures added while a document is edited together ---------------------------------------------------------------------

const hashOf = async (bytes: Uint8Array): Promise<string> => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))].map((b) => b.toString(16).padStart(2, '0')).join('');
const putMedia = (as: string, id: string, hash: string, bytes: Uint8Array) => w.call(as, 'PUT', `/api/rooms/${id}/media/${hash}`, { body: bytes, type: 'application/octet-stream' });

test('an editor’s picture is kept by its hash and read back by anyone who can open the document', async () => {
  const id = await create();
  await share(id, ALICE, 'editor');
  await share(id, BOB, 'viewer');
  const picture = new Uint8Array([9, 8, 7, 6]);
  const hash = await hashOf(picture);
  assert.equal((await putMedia(ALICE, id, hash, picture)).status, 204);
  for (const who of [OWNER, ALICE, BOB]) {
    const response = await w.call(who, 'GET', `/api/rooms/${id}/media/${hash}`);
    assert.equal(response.status, 200, who);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [9, 8, 7, 6]);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('bytes cannot be put under a hash that is not theirs, a viewer cannot put any, and a stranger can neither put nor read', async () => {
  const id = await create();
  await share(id, BOB, 'viewer');
  const picture = new Uint8Array([1, 2, 3]);
  const hash = await hashOf(picture);
  assert.equal((await putMedia(OWNER, id, hash, new Uint8Array([4, 5, 6]))).status, 400, 'the name is the bytes’ hash');
  assert.equal((await putMedia(OWNER, id, 'not-a-hash', picture)).status, 404);
  assert.equal((await putMedia(BOB, id, hash, picture)).status, 403, 'view only');
  assert.equal((await putMedia(ALICE, id, hash, picture)).status, 404, 'not shared with her');
  await putMedia(OWNER, id, hash, picture);
  assert.equal((await w.call(ALICE, 'GET', `/api/rooms/${id}/media/${hash}`)).status, 404);
  assert.equal((await w.call(OWNER, 'GET', `/api/rooms/${id}/media/${'0'.repeat(64)}`)).status, 404, 'nothing under that name');
});

test('deleting a document deletes its pictures too', async () => {
  const id = await create();
  const picture = new Uint8Array([1, 1]);
  const hash = await hashOf(picture);
  await putMedia(OWNER, id, hash, picture);
  assert.equal((await w.call(OWNER, 'GET', `/api/rooms/${id}/media/${hash}`)).status, 200);
  assert.equal((await w.call(OWNER, 'DELETE', `/api/documents/${id}`)).status, 204);
  assert.ok([...w.objects.keys()].some((key) => key.includes('.media/')), 'kept in the trash');
  assert.equal((await w.call(OWNER, 'DELETE', '/api/trash')).status, 204);
  assert.ok(![...w.objects.keys()].some((key) => key.includes('.media/')), 'no picture is left behind');
});

test('a save that goes in is told to the document’s room (so people watching it open it again); one refused is not', async () => {
  const id = await create();
  w.roomCalls.length = 0;
  const saved = (await (await w.call(OWNER, 'PUT', `/api/documents/${id}`, { body: new Uint8Array([9]), type: DOCX })).json()) as any;
  const told = w.roomCalls.find((c) => c.path === '/saved');
  assert.ok(told, 'the room was told');
  assert.equal(new URL(told!.url).searchParams.get('at'), String(saved.updatedAt));
  w.roomCalls.length = 0;
  assert.equal((await w.call(OWNER, 'PUT', `/api/documents/${id}?base=1`, { body: new Uint8Array([8]), type: DOCX })).status, 409);
  assert.ok(!w.roomCalls.some((c) => c.path === '/saved'));
});
