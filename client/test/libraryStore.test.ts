// The library store (src/libraryStore.ts): one copy every view reads, kept in step by one listing,
// and a change shown before it is saved never undone by a listing asked for before it.

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { fakeIndexedDB } from './fakeIndexedDB.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB();
const local = await import('../src/storage/local.ts');
const { LibraryStore } = await import('../src/libraryStore.ts');

const user = { id: 'u1', email: 'u@example.com', name: 'U' } as never;
const doc = (id: string, folderId: string | null = null) => ({ id, name: `${id}.docx`, size: 1, createdAt: 1, updatedAt: 1, thumbAt: null, folderId });
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

let cloud: ReturnType<typeof doc>[];
let listings: number;
let hold: Promise<void> | null;

beforeEach(async () => {
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
  cloud = [doc('c1'), doc('c2', 'f')];
  listings = 0;
  hold = null;
  globalThis.fetch = (async (input: unknown) => {
    const url = String(input);
    if (url === '/api/documents') {
      listings++;
      const answer = cloud.slice();
      if (hold) await hold;
      return json(answer);
    }
    if (url === '/api/folders') return json([{ id: 'f', name: 'F', parentId: null, createdAt: 1, updatedAt: 1 }]);
    if (url === '/api/shared') return json([]);
    return json({ error: 'not found' }, 404);
  }) as typeof fetch;
});

const store = () => new LibraryStore({ account: () => user, signedIn: () => user });

test('one listing serves every view: each is told, and reads the same documents and folders', async () => {
  const library = store();
  let told = 0;
  library.subscribe(() => told++);
  library.subscribe(() => told++);
  await library.refresh();
  assert.equal(listings, 1);
  assert.ok(told >= 2);
  assert.deepEqual(library.entries.map((e) => e.key).sort(), ['c1', 'c2']);
  assert.deepEqual(library.cloud.map((d) => d.id).sort(), ['c1', 'c2']);
  assert.deepEqual(library.folders.map((f) => f.id), ['f']);
});

test('a change shown before it is saved is not undone by a listing asked for before it', async () => {
  const library = store();
  await library.refresh();
  let release!: () => void;
  hold = new Promise((resolve) => (release = resolve));
  const listing = library.refresh(); // asked for before the move
  await new Promise((resolve) => setTimeout(resolve, 0));
  const moved = library.entries.map((e) => (e.key === 'c1' ? { ...e, folderId: 'f', cloud: { ...e.cloud!, folderId: 'f' } } : e));
  library.update({ entries: moved });
  release();
  await listing;
  assert.equal(library.entries.find((e) => e.key === 'c1')!.folderId, 'f');
});

test('a listing overtaken by a newer one is done when that one is, so whoever waited for it reads the newer list', async () => {
  const library = store();
  await library.refresh();
  let release!: () => void;
  hold = new Promise((resolve) => (release = resolve));
  const first = library.refresh(); // answers with c1 as it was
  await new Promise((resolve) => setTimeout(resolve, 0));
  hold = null;
  cloud = [{ ...doc('c1'), updatedAt: 2 }, doc('c2', 'f')]; // saved elsewhere meanwhile
  let firstDone = false;
  void first.then(() => (firstDone = true));
  let secondHeld!: () => void;
  hold = new Promise((resolve) => (secondHeld = resolve));
  const second = library.refresh(); // overtakes it, and answers later
  await new Promise((resolve) => setTimeout(resolve, 0));
  hold = null;
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(firstDone, false, 'the overtaken listing waits for the newer one');
  secondHeld();
  await first;
  assert.equal(library.cloud.find((d) => d.id === 'c1')!.updatedAt, 2);
  await second;
});

test('a copy saved here and a document uploaded show at once, without listing again', async () => {
  const library = store();
  await library.refresh();
  const saved = await local.saveSaved({ name: 'New.docx', bytes: new Uint8Array([1]), owner: 'u1' });
  library.putLocal(saved);
  assert.ok(library.local.some((l) => l.id === saved.id));
  library.putCloud(doc('c3'));
  assert.ok(library.cloud.some((d) => d.id === 'c3'));
  assert.equal(listings, 1);
});

test('unreachable, the account\'s documents as last listed still show', async () => {
  const library = store();
  await library.refresh();
  globalThis.fetch = (async () => {
    throw new TypeError('fetch failed');
  }) as typeof fetch;
  let heard: { signedOut: boolean; offline: boolean } | null = null;
  const offline = new LibraryStore({ account: () => user, signedIn: () => user, listed: (r) => (heard = r) });
  await offline.refresh();
  assert.deepEqual(heard, { signedOut: false, offline: true });
  await library.refresh();
  assert.deepEqual(library.cloud.map((d) => d.id).sort(), ['c1', 'c2']);
  assert.ok(library.problem);
});

test('a copy\'s account id is known before the library is first read', async () => {
  const saved = await local.saveFromCloud({ name: 'c1.docx', bytes: new ArrayBuffer(1), owner: 'u1', cloudId: 'c1', cloudUpdatedAt: 1 });
  const library = store();
  assert.equal(library.local.length, 0);
  assert.equal(await library.cloudIdOf(saved.id), 'c1');
  assert.equal(await library.cloudIdOf('nope'), undefined);
});

/** A copy here of the account's c1, edited since it was sent. */
async function unsentCopy() {
  const saved = await local.saveFromCloud({ name: 'c1.docx', bytes: new ArrayBuffer(1), owner: 'u1', cloudId: 'c1', cloudUpdatedAt: 1 });
  const edited = await local.saveSaved({ id: saved.id, name: 'c1.docx', bytes: new Uint8Array([2]), owner: 'u1' });
  return edited;
}

test('a listing that read the copies here before an upload answered does not bring back "not sent" when it comes in after', async () => {
  const library = store();
  const copy = await unsentCopy();
  await library.refresh();
  let release!: () => void;
  hold = new Promise((resolve) => (release = resolve));
  const listing = library.refresh(); // reads the copy as not sent, then asks the account
  await new Promise((resolve) => setTimeout(resolve, 10));
  // The upload answers meanwhile, and the library reads the copies again (as the upload queue's `settled` does).
  await local.markSynced(copy.id, { cloudId: 'c1', syncedAt: copy.updatedAt, cloudUpdatedAt: 2 });
  await library.reloadLocal();
  release();
  await listing;
  const info = library.local.find((l) => l.id === copy.id)!;
  assert.equal(info.cloudSyncedAt, info.updatedAt, 'still counted as sent');
});

test('what a listing found out is told once its list shows, so the save button reads that list', async () => {
  const copy = await unsentCopy();
  let seen: number | undefined;
  const library: InstanceType<typeof LibraryStore> = new LibraryStore({
    account: () => user,
    signedIn: () => user,
    listed: () => (seen = library.local.find((l) => l.id === copy.id)?.cloudSyncedAt),
  });
  await library.refresh();
  await local.markSynced(copy.id, { cloudId: 'c1', syncedAt: copy.updatedAt, cloudUpdatedAt: 2 });
  await library.refresh();
  assert.equal(seen, copy.updatedAt, 'told after the listing put in the copy as sent');
});

test('a recent listing does for whoever needs one: the one under way, or one asked for a moment ago', async () => {
  const library = store();
  await library.recent(1000); // none yet
  assert.equal(listings, 1);
  await library.recent(1000);
  assert.equal(listings, 1);
  await library.recent(0);
  assert.equal(listings, 2);
  // One under way is waited for, not asked for again, and is in once it resolves.
  let go!: () => void;
  hold = new Promise((resolve) => (go = resolve));
  cloud = [doc('c3')];
  const asked = library.refresh();
  let done = false;
  const waited = library.recent(0).then(() => (done = true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(done, false);
  go();
  await Promise.all([asked, waited]);
  assert.equal(listings, 3);
  assert.deepEqual(library.cloud.map((d) => d.id), ['c3']);
});

test('a copy from the account says when its bytes aren’t known to be the person’s own, through edits, until the list has said', async () => {
  const { copyBytes, noteOwn } = await import('../src/pages/ownBytes.ts');
  const from = { name: 'page.html', owner: 'u1', cloudId: 'unsure1' };
  const first = await local.saveFromCloud({ ...from, bytes: new ArrayBuffer(1), cloudUpdatedAt: 1 });
  assert.equal(first.unsure, true);
  const edited = await local.saveSaved({ id: first.id, name: 'page.html', bytes: new ArrayBuffer(2) });
  assert.equal(edited.unsure, true);
  // Said of a version that isn't here any more: it counts for nothing.
  await local.setSavedUnsure({ ...first, cloudUpdatedAt: 0 }, false);
  assert.equal((await local.getSavedInfo(first.id))?.unsure, true);
  await local.setSavedUnsure(first, false);
  assert.equal((await local.getSavedInfo(first.id))?.unsure, undefined);
  await local.saveFromCloud({ ...from, id: first.id, bytes: new ArrayBuffer(3), cloudUpdatedAt: 2 });
  assert.equal((await local.getSavedInfo(first.id))?.unsure, true);
  const own = new ArrayBuffer(4);
  noteOwn(own);
  await local.saveFromCloud({ ...from, id: first.id, bytes: copyBytes(own), cloudUpdatedAt: 3 });
  assert.equal((await local.getSavedInfo(first.id))?.unsure, undefined, 'the account said these are');
});

test('a save the account took as only the person’s own settles whose the copy is, unless another version came meanwhile', async () => {
  const copy = await local.saveFromCloud({ name: 'page.html', owner: 'u1', cloudId: 'unsure2', bytes: new ArrayBuffer(1), cloudUpdatedAt: 1 });
  const unsure = async () => (await local.getSavedInfo(copy.id))?.unsure;
  await local.markSynced(copy.id, { cloudId: 'unsure2', syncedAt: copy.updatedAt, cloudUpdatedAt: 1 });
  assert.equal(await unsure(), true, 'the account didn’t say so');
  await local.markSynced(copy.id, { cloudId: 'unsure2', syncedAt: copy.updatedAt, cloudUpdatedAt: 1, own: { from: 0 } });
  assert.equal(await unsure(), true, 'said of another version');
  await local.markSynced(copy.id, { cloudId: 'unsure2', syncedAt: copy.updatedAt, cloudUpdatedAt: 2, own: { from: 1 } });
  assert.equal(await unsure(), undefined);
});
