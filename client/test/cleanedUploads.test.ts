// What else goes to the account with an ordinary note that had something taken out of it, as it is encrypted by now (docs/encrypted-folders.md, *Embeds*):
// its thumbnail shows the note as it was. And a cleaned copy whose answer was lost is known again.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { fakeIndexedDB } from './fakeIndexedDB.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB({ serial: true });

interface Doc {
  id: string;
  name: string;
  file: Uint8Array;
  updatedAt: number;
  thumbAt: number | null;
}
/** The account. */
const docs = new Map<string, Doc>();
/** The pictures it was sent, by document: how big each is. */
let pictures: [string, number][] = [];
/** Its next answer to a save is lost. */
let lost = false;
let clock = 100;
const answer = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const described = ({ file, ...doc }: Doc) => ({ ...doc, size: file.length, createdAt: 1, folderId: null });
const add = (name: string, file: Uint8Array): Doc => {
  const doc = { id: `c${docs.size + 1}`, name, file, updatedAt: ++clock, thumbAt: null };
  docs.set(doc.id, doc);
  return doc;
};
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  const url = new URL(String(input), 'http://x');
  const method = init?.method ?? 'GET';
  const [, , , id, sub] = url.pathname.split('/');
  if (id === 'batch') return answer({ error: 'x' }, 500);
  const doc = id ? docs.get(id) : undefined;
  if (!id && method === 'GET') return answer([...docs.values()].map(described));
  if (!id && method === 'POST') return answer(described(add(url.searchParams.get('name')!, new Uint8Array(init!.body as Uint8Array))));
  if (!doc) return answer({ error: 'x' }, 404);
  if (sub === 'thumbnail') {
    pictures.push([doc.name, (init!.body as Blob).size]);
    doc.thumbAt = ++clock;
    return answer(described(doc));
  }
  if (sub) return answer([]);
  if (method === 'PUT') {
    if (url.searchParams.get('base') !== String(doc.updatedAt)) return answer({ error: 'x' }, 409);
    [doc.file, doc.updatedAt] = [new Uint8Array(init!.body as Uint8Array), ++clock];
    if (lost) {
      lost = false;
      throw new TypeError('fetch failed');
    }
    return answer(described(doc));
  }
  return new Response(doc.file.slice() as BodyInit);
}) as typeof fetch;

const local = await import('../src/storage/local.ts');
const { keepAsConflictCopy, readableCopies, uploadToCloud } = await import('../src/library.ts');
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const words = (s: string) => new TextEncoder().encode(s);
readableCopies.toSend = async (_note, bytes) => {
  const file = text(await bytes());
  return file.includes('+secret') ? words(file.replace('+secret', '')) : null;
};
const PICTURE = 5000;
/** A copy in step with the account, which has a picture of it, then changed here, with a picture of that. */
async function changed(to: string): Promise<{ id: string; doc: Doc }> {
  const doc = add('Hub.md', words('one+secret'));
  doc.thumbAt = 1;
  const copy = await local.saveFromCloud({ name: 'Hub.md', bytes: doc.file, owner: 'u', cloudId: doc.id, cloudUpdatedAt: doc.updatedAt });
  const saved = await local.saveSaved({ id: copy.id, name: 'Hub.md', bytes: words(to) });
  await local.saveThumbnail(copy.id, new Blob([new Uint8Array(PICTURE)], { type: 'image/webp' }), saved.updatedAt);
  return { id: copy.id, doc };
}
beforeEach(async () => {
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
  docs.clear();
  [pictures, lost] = [[], false];
});

test('a note with something taken out of it goes without its picture, and the one the account has becomes a blank page', async () => {
  const { id, doc } = await changed('two+secret');
  await uploadToCloud(id);
  assert.equal(text(doc.file), 'two');
  assert.equal(pictures.length, 1);
  assert.ok(pictures[0]![1] < 100, 'a blank page');
  assert.equal(await local.getThumbnail(id), null);
});

test('a note with nothing to take out goes with its picture', async () => {
  const { id } = await changed('two');
  await uploadToCloud(id);
  assert.deepEqual(pictures, [['Hub.md', PICTURE]]);
});

test('an imported Markdown file that waited to be sent goes with its picture, unless it embeds something', async () => {
  const { now } = Date;
  for (const [file, sent] of [['two', true], ['two ![[Other]]', false]] as const) {
    pictures = [];
    const { id } = await changed(file);
    Date.now = () => now() + 60_000;
    await uploadToCloud(id).finally(() => (Date.now = now));
    assert.deepEqual(pictures, sent ? [['Hub.md', PICTURE]] : [], file);
    docs.clear();
  }
});

test('a conflicted copy with something taken out goes without its picture', async () => {
  for (const keep of [uploadToCloud, keepAsConflictCopy]) {
    const { id, doc } = await changed('two+secret');
    [doc.file, doc.updatedAt] = [words('theirs'), ++clock];
    await keep(id);
    assert.equal(text([...docs.values()].find((d) => d.name.includes('conflicted'))!.file), 'two');
    assert.ok(pictures.every(([, size]) => size < 100), JSON.stringify(pictures));
    assert.equal(await local.getThumbnail(id), null);
    docs.clear();
  }
});

test('the account’s old picture could not be taken away: the copy isn’t counted as sent, and the next try does it', async () => {
  const { id, doc } = await changed('two+secret');
  const { fetch } = globalThis;
  globalThis.fetch = (async (input: string, init: RequestInit) => (String(input).includes('thumbnail') ? Promise.reject(new TypeError('fetch failed')) : fetch(input, init))) as typeof fetch;
  await assert.rejects(uploadToCloud(id), TypeError);
  globalThis.fetch = fetch;
  await uploadToCloud(id);
  assert.equal(docs.size, 1);
  assert.equal(text(doc.file), 'two');
  assert.ok(pictures.length === 1 && pictures[0]![1] < 100);
});

for (const [size, long] of [['small', 1], ['kept as chunks', 3_000_000]] as const)
  test(`a cleaned copy whose answer was lost makes no conflicted copy when it is sent again (${size})`, async () => {
    const { id, doc } = await changed(`${'two '.repeat(long)}+secret`);
    assert.equal(!!(await local.getSavedManifest(id)), long > 1);
    lost = true;
    await assert.rejects(uploadToCloud(id), TypeError);
    const { conflictCopy } = await uploadToCloud(id);
    assert.equal(conflictCopy, false);
    assert.deepEqual([...docs.keys()], [doc.id]);
    assert.ok(!text(doc.file).includes('secret'));
  });
