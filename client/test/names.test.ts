// Names on their way to the account (names.ts), and the mark a copy has until its name is there (SavedInfo.nameUnsent).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { fakeIndexedDB } from './fakeIndexedDB.ts';
import type { LibraryEntry } from '../src/sync.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB();
/** What the account calls the document, and how the next requests are answered: each waits for its gate, if it has one. */
let inAccount = 'Plan.docx';
let version = 5;
let offline = false;
let gates: Promise<void>[] = [];
let sent: string[] = [];
globalThis.fetch = (async (_input: unknown, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? 'GET';
  if (offline) throw new TypeError('unreachable');
  if (method === 'GET') return new Response(new Uint8Array([7, 7]));
  const { name } = JSON.parse(init!.body!) as { name: string };
  sent.push(name);
  await gates.shift();
  inAccount = name;
  return new Response(JSON.stringify({ id: 'c1', name, size: 1, createdAt: 1, updatedAt: version, thumbAt: null, folderId: null }), { headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const { namesSettled, sendName } = await import('../src/names.ts');
const { renameEntry } = await import('../src/folderOps.ts');
const { openFromCloud } = await import('../src/library.ts');
const { classify, hasUnsentChanges, hasUnsentEdits, mergeLibrary, deletedElsewhere } = await import('../src/sync.ts');
const local = await import('../src/storage/local.ts');

const cloud = (updatedAt = version) => ({ id: 'c1', name: inAccount, size: 1, createdAt: 1, updatedAt, thumbAt: null, folderId: null });
const info = async (id: string) => (await local.listSaved()).find((d) => d.id === id)!;
const entry = async (id: string): Promise<LibraryEntry> => mergeLibrary([await info(id)], [cloud()])[0]!;
const gate = () => {
  let open!: () => void;
  gates.push(new Promise((resolve) => (open = resolve)));
  return open;
};

let id: string;
beforeEach(async () => {
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
  [inAccount, version, offline, gates, sent] = ['Plan.docx', 5, false, [], []];
  const saved = await local.saveSaved({ name: 'Plan.docx', bytes: new Uint8Array([1]) });
  await local.markSynced(saved.id, { cloudId: 'c1', syncedAt: saved.updatedAt, cloudUpdatedAt: version });
  id = saved.id;
});

test('a name counts as unsent until the account has it, and is still there to send after a restart', async () => {
  await local.setSavedName(id, 'Plan B.docx', { unsent: true });
  offline = true;
  await assert.rejects(sendName(id, 'c1', () => {}));
  const kept = await info(id);
  assert.equal(hasUnsentChanges(kept), true);
  assert.equal(hasUnsentEdits(kept), false, 'its contents are the account\'s');
  assert.equal(classify(kept, cloud(), true), 'local-ahead');
  offline = false;
  await sendName(id, 'c1', () => {});
  assert.equal(inAccount, 'Plan B.docx');
  assert.equal(hasUnsentChanges(await info(id)), false);
  assert.equal(classify(await info(id), cloud(), true), 'synced');
});

test('a copy stored before names were marked has nothing unsent, and one only in this browser is never marked', async () => {
  assert.equal(hasUnsentChanges(await info(id)), false);
  const own = await local.saveSaved({ name: 'Own.docx', bytes: new Uint8Array([2]) });
  await local.setSavedName(own.id, 'Mine.docx', { unsent: true });
  assert.equal((await info(own.id)).nameUnsent, undefined);
});

test('a name given while the one before is on its way goes too', async () => {
  const open = gate();
  await local.setSavedName(id, 'Plan B.docx', { unsent: true });
  const sending = sendName(id, 'c1', () => {});
  await new Promise((resolve) => setTimeout(resolve, 5));
  await local.setSavedName(id, 'Plan C.docx', { unsent: true });
  void sendName(id, 'c1', () => {});
  open();
  await sending;
  assert.deepEqual(sent, ['Plan B.docx', 'Plan C.docx']);
  assert.equal(hasUnsentChanges(await info(id)), false);
});

test('the account\'s newer version comes without undoing a name it has not been told, and is no conflict', async () => {
  await local.setSavedName(id, 'Plan B.docx', { unsent: true });
  version = 6;
  const listed = await entry(id);
  assert.equal(listed.state, 'cloud-ahead');
  assert.equal(listed.name, 'Plan B.docx');
  for (const early of [false, true]) {
    const opened = await openFromCloud({ id: 'c1', name: inAccount, updatedAt: ++version }, undefined, { early });
    assert.equal(opened.info.name, 'Plan B.docx');
    await opened.stored;
    assert.equal((await info(id)).name, 'Plan B.docx');
    assert.equal((await info(id)).nameUnsent, true);
  }
});

test('a save under a new name is marked too, and an upload that carried the name clears it, but not one that carried another', async () => {
  const saved = await local.saveSaved({ id, name: 'Plan B.docx', bytes: new Uint8Array([3]) });
  assert.equal(saved.nameUnsent, true);
  await local.markSynced(id, { cloudId: 'c1', syncedAt: saved.updatedAt, sentName: 'Plan.docx' });
  assert.equal(hasUnsentChanges(await info(id)), true);
  await local.markSynced(id, { cloudId: 'c1', syncedAt: saved.updatedAt, sentName: 'Plan B.docx' });
  assert.equal(hasUnsentChanges(await info(id)), false);
});

test('a document deleted from the account elsewhere is not kept for its name', async () => {
  await local.setSavedName(id, 'Plan B.docx', { unsent: true });
  assert.deepEqual(deletedElsewhere([await info(id)], []).map((d) => d.id), [id]);
});

test('a rename from a list that is answered late does not undo a newer name', async () => {
  const open = gate();
  const listed = renameEntry(await entry(id), 'From the list.docx');
  await new Promise((resolve) => setTimeout(resolve, 5));
  // Opened meanwhile, and given another name in its title.
  await local.setSavedName(id, 'From the title.docx', { unsent: true });
  const title = sendName(id, 'c1', () => {});
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(sent, ['From the list.docx'], 'one request at a time');
  open();
  await Promise.all([listed, title]);
  assert.equal(inAccount, 'From the title.docx');
  assert.equal((await info(id)).name, 'From the title.docx');
  assert.equal(hasUnsentChanges(await info(id)), false);
});

test('names on their way are waited for, but not for ever', async () => {
  const open = gate();
  await local.setSavedName(id, 'Plan B.docx', { unsent: true });
  const sending = sendName(id, 'c1', () => {});
  await namesSettled(20);
  assert.equal(hasUnsentChanges(await info(id)), true, 'given up waiting');
  open();
  await namesSettled(5000);
  assert.equal(hasUnsentChanges(await info(id)), false);
  await sending;
});
