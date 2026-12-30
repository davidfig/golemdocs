// Encrypted documents and folders in this browser (docs/encrypted-folders.md): the session's keys (src/encryption/session.ts), what storage
// keeps (sealed, src/storage/local.ts), converting what a person has (src/encryption/convert.ts) and what the library shows
// (src/encryption/present.ts).

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { isSealed, isSealedName, sealedKeyId, wrappedKeyId } from '@golemdocs/ops';
import { fakeIndexedDB } from './fakeIndexedDB.ts';
import type { Folder } from '../src/folders.ts';
import type { LibraryEntry } from '../src/sync.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB();
const local = await import('../src/storage/local.ts');
const session = await import('../src/encryption/session.ts');
const { presentSealed } = await import('../src/encryption/present.ts');
const { LibraryStore } = await import('../src/libraryStore.ts');
const convert = await import('../src/encryption/convert.ts');
const { newPersonalKey, newItemKey, openPersonalKey, sealName, unwrapItemKey } = await import('../src/encryption/crypto.ts');

const now = 1_700_000_000_000;
const folder = (id: string, extra: Partial<Folder> = {}): Folder => ({ id, name: id, parentId: null, createdAt: now, updatedAt: now, ...extra });
const bytes = (n: number, length = 3000) => new Uint8Array(length).fill(n);
const uuid = () => crypto.randomUUID();
const guest = { owner: undefined, cloud: false };
const entryOf = (info: Awaited<ReturnType<typeof local.saveSaved>>): LibraryEntry => ({
  key: info.id,
  name: info.name,
  size: info.size,
  updatedAt: info.updatedAt,
  local: info,
  cloud: null,
  state: 'local-only',
  folderId: info.folderId ?? null,
  ...(info.encrypted ? { encrypted: true } : {}),
});

/** An encrypted folder made with a fresh personal key, known to the session, which is then locked: the key's text to unlock it with. */
async function encryptedFolder(): Promise<{ taxes: Folder; key: string }> {
  session.lock();
  const personal = await newPersonalKey();
  const { wrapped } = await newItemKey(personal);
  const taxes = folder(uuid(), { name: 'Taxes', encrypted: true, wrappedKey: wrapped });
  session.knowFolders([taxes, folder(uuid())]);
  return { taxes, key: personal.text };
}

beforeEach(async () => {
  session.lock();
  session.knowFolders([]);
  session.knowDocuments([]);
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
});
afterEach(() => session.lock());

test('a key unlocks what it encrypted, and only that; a wrong key unlocks nothing and is not kept', async () => {
  const { taxes, key } = await encryptedFolder();
  assert.equal(session.isEncryptedFolder(taxes.id), true);
  assert.equal(session.anyLocked(), true);
  assert.equal(await session.unlock((await newPersonalKey()).text), 0);
  assert.equal(session.isUnlocked(), false);
  assert.ok((await session.unlock(key)) > 0);
  assert.equal(await session.opens(taxes.wrappedKey), true);
  assert.equal(session.anyLocked(), false);
  session.lock();
  assert.equal(await session.opens(taxes.wrappedKey), false, 'locking forgets the keys');
});

test('a document saved into an encrypted folder gets a key of its own, and is kept sealed, file and name', async () => {
  const { taxes, key } = await encryptedFolder();
  await assert.rejects(local.saveSaved({ name: 'Plan.docx', bytes: bytes(1), folderId: taxes.id }), session.LockedError, 'nothing is saved readable while locked');
  await session.unlock(key);
  const info = await local.saveSaved({ name: 'Plan.docx', bytes: bytes(1), folderId: taxes.id, undo: '{"steps":[]}' });
  const other = await local.saveSaved({ name: 'Other.docx', bytes: bytes(2), folderId: taxes.id });
  assert.equal(info.encrypted, true);
  assert.ok(info.wrappedKey && other.wrappedKey && wrappedKeyId(info.wrappedKey) !== wrappedKeyId(other.wrappedKey), 'each document its own key');
  assert.ok(isSealedName(info.name));
  const raw = (await local.getSaved(info.id, { sealed: true }))!;
  assert.ok(isSealed(new Uint8Array(raw.bytes)));
  assert.equal(sealedKeyId(new Uint8Array(raw.bytes)), wrappedKeyId(info.wrappedKey!));
  const opened = (await local.getSaved(info.id))!;
  assert.equal(opened.info.name, 'Plan.docx');
  assert.deepEqual(new Uint8Array(opened.bytes), bytes(1));
  assert.equal(await local.getUndo(info), null, 'no undo steps are kept for it');
  // Saved again under its open name (as the editor does): still sealed, with the same key.
  const again = await local.saveSaved({ id: info.id, name: 'Plan.docx', bytes: bytes(3) });
  assert.equal(again.wrappedKey, info.wrappedKey);
  assert.ok(isSealedName(again.name));
  await local.setSavedName(info.id, 'Renamed.docx');
  assert.equal((await local.getSaved(info.id))!.info.name, 'Renamed.docx');
  session.lock();
  await assert.rejects(local.getSaved(info.id), session.LockedError);
  assert.ok(await local.getSaved(info.id, { sealed: true }), 'the sealed copy can still be read, to be uploaded');
});

test('an encrypted document moves anywhere; an ordinary one is encrypted before it goes into an encrypted folder', async () => {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  const secret = await local.saveSaved({ name: 'Secret.docx', bytes: bytes(1), folderId: taxes.id });
  await local.setSavedFolder(secret.id, null);
  assert.equal((await local.getSaved(secret.id))!.info.encrypted, true, 'still encrypted outside');
  const plain = await local.saveSaved({ name: 'Open.docx', bytes: bytes(2) });
  await assert.rejects(local.setSavedFolder(plain.id, taxes.id));
  await assert.rejects(local.saveSaved({ id: plain.id, name: 'Open.docx', bytes: bytes(2), folderId: taxes.id }));
});

test('a sealed file from the account is stored as it came, with its key', async () => {
  const personal = await newPersonalKey();
  const { wrapped } = await newItemKey(personal);
  session.knowKey(wrapped);
  await session.unlock(personal.text);
  const sealed = await session.sealFileWith(wrapped, bytes(5));
  const name = await session.sealNameWith(wrapped, 'From the cloud.docx');
  session.lock();
  const info = await local.saveFromCloud({ name, bytes: sealed, cloudId: uuid(), cloudUpdatedAt: 1, wrappedKey: wrapped });
  assert.equal(info.encrypted, true);
  assert.equal(info.wrappedKey, wrapped);
  assert.equal(info.name, name);
  assert.equal(session.isSealedCopy(info.id), true);
  await session.unlock(personal.text);
  assert.deepEqual(new Uint8Array((await local.getSaved(info.id))!.bytes), bytes(5), 'opened with the key the file names');
});

test('encrypting a document seals it and every version it keeps, without keeping a readable one; decrypting turns it back', async () => {
  await session.createKey();
  let info = await local.saveSaved({ name: 'Diary.docx', bytes: bytes(1) });
  await local.keepVersion(info.id, 'First draft');
  info = await local.saveSaved({ id: info.id, name: 'Diary.docx', bytes: bytes(2) });
  const before = await local.listVersions(info.id);
  assert.ok(before.length >= 1);
  await convert.encryptDocument(entryOf(info), guest);
  const sealedInfo = (await local.getSaved(info.id, { sealed: true }))!;
  assert.equal(sealedInfo.info.encrypted, true);
  assert.ok(isSealed(new Uint8Array(sealedInfo.bytes)));
  assert.ok(isSealedName(sealedInfo.info.name));
  const versions = await local.listVersions(info.id);
  assert.deepEqual(versions.map((v) => v.version), before.map((v) => v.version), 'no readable copy kept as a new version');
  assert.ok(versions.every((v) => v.name === null || isSealedName(v.name)), 'version names sealed');
  assert.deepEqual(new Uint8Array((await local.getVersion(info.id, before[0]!.version))!), bytes(1), 'versions open with the key');
  assert.equal((await local.getSaved(info.id))!.info.name, 'Diary.docx');
  // And back.
  const encryptedEntry = { ...entryOf(sealedInfo.info), encrypted: true };
  await convert.decryptDocument(encryptedEntry, guest);
  const back = (await local.getSaved(info.id, { sealed: true }))!;
  assert.equal(back.info.encrypted, undefined);
  assert.equal(back.info.wrappedKey, undefined);
  assert.equal(back.info.name, 'Diary.docx');
  assert.deepEqual(new Uint8Array(back.bytes), bytes(2));
  assert.ok((await local.listVersions(info.id)).some((v) => v.name === 'First draft'));
});

test('encrypting a folder encrypts what is in it, seals the names of the folders inside, and keeps its own name', async () => {
  await session.createKey();
  const top = folder(uuid(), { name: 'Taxes' });
  const sub = folder(uuid(), { name: '2027', parentId: top.id });
  await local.putLocalFolder(top);
  await local.putLocalFolder(sub);
  session.knowFolders([top, sub]);
  const inTop = await local.saveSaved({ name: 'Return.pdf', bytes: bytes(1), folderId: top.id });
  const inSub = await local.saveSaved({ name: 'Receipts.docx', bytes: bytes(2), folderId: sub.id });
  const outside = await local.saveSaved({ name: 'Elsewhere.docx', bytes: bytes(3) });
  const steps: string[] = [];
  await convert.encryptFolder(top, [top, sub], [inTop, inSub, outside].map(entryOf), guest, (done, total) => steps.push(`${done}/${total}`));
  assert.deepEqual(steps, ['0/2', '1/2', '2/2']);
  const stored = await local.listLocalFolders();
  const storedTop = stored.find((f) => f.id === top.id)!;
  const storedSub = stored.find((f) => f.id === sub.id)!;
  assert.equal(storedTop.name, 'Taxes');
  assert.ok(storedTop.encrypted && storedTop.wrappedKey);
  assert.ok(storedSub.encrypted && storedSub.wrappedKey && isSealedName(storedSub.name));
  for (const id of [inTop.id, inSub.id]) assert.equal((await local.getSaved(id, { sealed: true }))!.info.encrypted, true);
  assert.equal((await local.getSaved(outside.id, { sealed: true }))!.info.encrypted, undefined, 'what is outside is left alone');
  // A new document saved into it later is encrypted on the way in.
  session.knowFolders(stored);
  assert.equal((await local.saveSaved({ name: 'Later.docx', bytes: bytes(4), folderId: sub.id })).encrypted, true);
});

test('encrypting a folder goes on past a document deleted since it was listed; anything else still stops it', async () => {
  await session.createKey();
  const top = folder(uuid(), { name: 'Diary' });
  await local.putLocalFolder(top);
  session.knowFolders([top]);
  const kept = await local.saveSaved({ name: 'Kept.docx', bytes: bytes(1), folderId: top.id });
  const gone = await local.saveSaved({ name: 'Gone.docx', bytes: bytes(2), folderId: top.id });
  const listed = [gone, kept].map(entryOf);
  // Deleted (on another device, say) after the listing the page encrypts from was made.
  await local.deleteSaved(gone.id);
  await convert.encryptFolder(top, [top], listed, guest);
  assert.equal((await local.getSaved(kept.id, { sealed: true }))!.info.encrypted, true);
  assert.equal(await local.getSaved(gone.id), null);
  // A single document that is gone is still an error, saying so.
  await assert.rejects(convert.encryptDocument(listed[0]!, guest), convert.DocumentGone);
});

test('no thumbnail is kept for an encrypted document', async () => {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  const secret = await local.saveSaved({ name: 'Secret.docx', bytes: bytes(1), folderId: taxes.id });
  await local.saveThumbnail(secret.id, new Blob(['x']), secret.updatedAt);
  assert.equal(await local.getThumbnail(secret.id), null);
});

test('locking saves first: the work before locking runs while the keys are still there', async () => {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  let sealedBeforeLock = false;
  const stop = session.onBeforeLock(async () => {
    sealedBeforeLock = isSealed(await session.sealFileWith(taxes.wrappedKey!, bytes(1)));
  });
  const seen: boolean[] = [];
  const unlisten = session.onSessionChange((open) => seen.push(open));
  await session.lockSession();
  stop();
  unlisten();
  assert.equal(sealedBeforeLock, true);
  assert.deepEqual(seen, [false]);
  assert.equal(session.isUnlocked(), false);
});

test('Lock pressed again while the first is still at work waits for that one: the work is done once', async () => {
  const { key } = await encryptedFolder();
  await session.unlock(key);
  let runs = 0;
  const stop = session.onBeforeLock(async () => {
    runs++;
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  await Promise.all([session.lockSession(), session.lockSession()]);
  assert.deepEqual([runs, session.isUnlocked()], [1, false]);
  await session.unlock(key);
  await session.lockSession();
  stop();
  assert.deepEqual([runs, session.isUnlocked()], [2, false], 'and a later one locks again');
});

test('the idle lock: nothing done for the set time locks the session, and anything done starts the count again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { key } = await encryptedFolder();
  session.setIdleMinutes(1);
  await session.unlock(key);
  t.mock.timers.tick(50_000);
  session.touch();
  t.mock.timers.tick(50_000);
  assert.equal(session.isUnlocked(), true, 'touched 50 s ago');
  t.mock.timers.tick(11_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.isUnlocked(), false);
  session.setIdleMinutes(15);
});

test('the library shows encrypted things where they are: names opened while unlocked, placeholders with a padlock while locked', async () => {
  const personal = await newPersonalKey();
  const { wrapped: topKey } = await newItemKey(personal);
  const { wrapped: subKey } = await newItemKey(personal);
  const { wrapped: docKey } = await newItemKey(personal);
  for (const k of [topKey, subKey, docKey]) session.knowKey(k);
  await session.unlock(personal.text);
  const top = folder(uuid(), { name: 'Taxes', encrypted: true, wrappedKey: topKey });
  const sub = folder(uuid(), { name: await session.sealNameWith(subKey, '2027'), parentId: top.id, encrypted: true, wrappedKey: subKey });
  const docName = await session.sealNameWith(docKey, 'Return.pdf');
  session.lock();
  const cloud = { id: 'c1', name: docName, size: 1, createdAt: now, updatedAt: now, thumbAt: null, folderId: sub.id, encrypted: true, wrappedKey: docKey };
  const secret: LibraryEntry = { key: 'a', name: docName, size: 1, updatedAt: now, local: null, cloud, state: 'cloud-only', folderId: sub.id };
  const open: LibraryEntry = { key: 'b', name: 'Notes.md', size: 1, updatedAt: now, local: null, cloud: null, state: 'cloud-only', folderId: null };
  const listing = { entries: [secret, open], local: [], cloud: [cloud], folders: [top, sub, folder('plain', { name: 'Plain' })] };
  const locked = await presentSealed(listing);
  assert.deepEqual(
    locked.entries.map((e) => [e.name, e.locked ?? false]),
    [['Encrypted document', true], ['Notes.md', false]],
  );
  assert.deepEqual(locked.cloud, [cloud], 'the account’s list stays whole, as stored: it is merged again');
  assert.deepEqual(
    locked.folders!.map((f) => [f.name, f.locked ?? false]),
    [['Taxes', true], ['Encrypted folder', true], ['Plain', false]],
  );
  await session.unlock(personal.text);
  const unlocked = await presentSealed(listing);
  assert.deepEqual(unlocked.entries.map((e) => e.name), ['Return.pdf', 'Notes.md']);
  assert.equal(unlocked.entries[0]!.cloud!.name, 'Return.pdf');
  assert.deepEqual(unlocked.folders!.map((f) => [f.name, f.locked ?? false]), [['Taxes', false], ['2027', false], ['Plain', false]]);
});

test('decrypting into the vault: only while unlocked, by the folder that was encrypted, and forgotten when the session locks', async () => {
  const personal = await newPersonalKey();
  const { wrapped: topKey } = await newItemKey(personal);
  const { wrapped: subKey } = await newItemKey(personal);
  const top = folder(uuid(), { name: 'Taxes', encrypted: true, wrappedKey: topKey });
  const sub = folder(uuid(), { name: 'gde1.x', parentId: top.id, encrypted: true, wrappedKey: subKey });
  const plain = folder(uuid(), { name: 'Plain' });
  session.knowFolders([top, sub, plain]);
  assert.equal(session.encryptedTopOf(sub.id), top.id);
  assert.equal(session.encryptedTopOf(plain.id), null);
  assert.throws(() => session.setDecryptedInVault(top.id, true), session.LockedError);
  await session.unlock(personal.text);
  let changes = 0;
  const stop = session.onVaultChange(() => changes++);
  session.setDecryptedInVault(sub.id, true);
  assert.deepEqual(session.foldersInVault(), [top.id], 'a subfolder stands for the folder that was encrypted');
  assert.equal(session.decryptedInVault(sub.id), true);
  assert.equal(session.decryptedInVault(plain.id), false);
  // A document written to the vault with that folder stays in it wherever it moves, until the folder stops.
  session.rememberInVault([{ id: 'doc', top: top.id }]);
  assert.equal(session.documentInVault('doc'), true);
  session.setDecryptedInVault(top.id, false);
  assert.equal(session.documentInVault('doc'), false);
  session.setDecryptedInVault(top.id, true);
  session.lock();
  assert.deepEqual(session.foldersInVault(), []);
  stop();
  assert.equal(changes, 3);
});

test('only what is sealed with the document’s own key is kept as it is: a readable file or name that only looks sealed is sealed', async () => {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  // Starts like a sealed file (`GDE1`, long enough), and its name like a sealed name.
  const lookalike = new Uint8Array(200).fill(7);
  lookalike.set(new TextEncoder().encode('GDE1'), 0);
  assert.ok(isSealed(lookalike) && isSealedName('gde1.notes'));
  const info = await local.saveSaved({ name: 'gde1.notes', bytes: lookalike, folderId: taxes.id });
  const raw = (await local.getSaved(info.id, { sealed: true }))!;
  assert.equal(sealedKeyId(new Uint8Array(raw.bytes)), wrappedKeyId(info.wrappedKey!), 'sealed with its key, not kept as it came');
  assert.notEqual(raw.info.name, 'gde1.notes');
  const opened = (await local.getSaved(info.id))!;
  assert.deepEqual(new Uint8Array(opened.bytes), lookalike);
  assert.equal(opened.info.name, 'gde1.notes');
  // Sealed with another document's key: sealed again with this one's, so it opens with its own key.
  const other = await local.saveSaved({ name: 'Other.docx', bytes: bytes(2), folderId: taxes.id });
  const foreign = new Uint8Array((await local.getSaved(other.id, { sealed: true }))!.bytes);
  const resealed = await session.sealFileWith(info.wrappedKey!, foreign);
  assert.equal(sealedKeyId(resealed), wrappedKeyId(info.wrappedKey!));
  // Already sealed with its own key: kept as it is.
  assert.deepEqual(await session.sealFileWith(info.wrappedKey!, new Uint8Array(raw.bytes)), new Uint8Array(raw.bytes));
  // An ordinary document whose file starts like a sealed one is saved as it is, readable.
  const ordinary = await local.saveSaved({ name: 'gde1.txt', bytes: lookalike });
  assert.equal(ordinary.encrypted, undefined);
  assert.deepEqual(new Uint8Array((await local.getSaved(ordinary.id))!.bytes), lookalike);
});

test('encrypting a document drops its thumbnail, search index and memory image here', async () => {
  await session.createKey();
  const info = await local.saveSaved({ name: 'Diary.docx', bytes: bytes(1) });
  await local.saveThumbnail(info.id, new Blob(['page']), info.updatedAt);
  await local.putSearchIndex(info.id, { stamp: 's', index: { v: 1 } as never });
  await local.saveImage(info.id, bytes(9, 10));
  assert.ok((await local.getThumbnail(info.id)) && (await local.getSearchIndex(info.id)) && (await local.getImage(info.id)));
  await convert.encryptDocument(entryOf(info), guest);
  assert.equal(await local.getThumbnail(info.id), null);
  assert.equal(await local.getSearchIndex(info.id), null);
  assert.equal(await local.getImage(info.id), null);
  await local.saveImage(info.id, bytes(9, 10));
  assert.equal(await local.getImage(info.id), null, 'none is kept for it afterwards');
});

test('a folder whose encryption was cut short is finished: what was left readable in it is encrypted, folders inside too', async () => {
  await session.createKey();
  const top = folder(uuid(), { name: 'Taxes' });
  const sub = folder(uuid(), { name: '2027', parentId: top.id });
  await local.putLocalFolder(top);
  await local.putLocalFolder(sub);
  session.knowFolders([top, sub]);
  const done = await local.saveSaved({ name: 'Done.docx', bytes: bytes(1), folderId: top.id });
  const left = await local.saveSaved({ name: 'Left.docx', bytes: bytes(2), folderId: sub.id });
  // Cut short: the folder was marked encrypted, and one document converted, before the tab closed.
  const key = await session.newKey();
  const marked = { ...top, encrypted: true, wrappedKey: key };
  await local.updateLocalFolder(top.id, { encrypted: true, wrappedKey: key }, now);
  session.knowFolders([marked, sub]);
  await convert.encryptDocument(entryOf(done), guest);
  const entries = [entryOf((await local.getSaved(done.id))!.info), entryOf(left)];
  assert.equal(await convert.finishEncrypting([marked, sub], entries, guest), true);
  assert.equal((await local.getSaved(left.id, { sealed: true }))!.info.encrypted, true);
  const storedSub = (await local.listLocalFolders()).find((f) => f.id === sub.id)!;
  assert.ok(storedSub.encrypted && isSealedName(storedSub.name));
  // Nothing left to do, and nothing at all while locked.
  session.knowFolders(await local.listLocalFolders());
  const after = (await local.listSaved()).filter((d) => d.folderId).map(entryOf);
  assert.equal(await convert.finishEncrypting(await local.listLocalFolders().then((all) => all.map((f) => (f.id === sub.id ? { ...f, name: '2027' } : f))), after, guest), false);
  session.lock();
  assert.equal(await convert.finishEncrypting([marked, sub], entries, guest), false);
});

test('what was deleted from a folder before it was encrypted is found in the trash, still readable, and can be deleted for good', async () => {
  await session.createKey();
  const top = folder(uuid(), { name: 'Taxes' });
  const sub = folder(uuid(), { name: '2027', parentId: top.id });
  for (const f of [top, sub]) await local.putLocalFolder(f);
  session.knowFolders([top, sub]);
  const fromTop = await local.saveSaved({ name: 'Old.docx', bytes: bytes(1), folderId: top.id });
  const fromSub = await local.saveSaved({ name: 'Older.docx', bytes: bytes(2), folderId: sub.id });
  const elsewhere = await local.saveSaved({ name: 'Elsewhere.docx', bytes: bytes(3) });
  for (const d of [fromTop, fromSub, elsewhere]) await local.trashSaved(d.id);
  await convert.encryptFolder(top, [top, sub], [], guest);
  const found = await convert.readableTrashIn(top, [top, sub], guest);
  assert.deepEqual(found.cloud, []);
  assert.deepEqual(new Set(found.local), new Set([fromTop.id, fromSub.id]), 'what was in its tree, not what was elsewhere');
  await convert.purgeReadableTrash(found);
  const left = (await local.listTrashedSaved()).map((r) => r.info.id);
  assert.deepEqual(left, [elsewhere.id]);
});

test('a save or an upload in an unlocked folder never shows a sealed name, nor loses the padlock of what is locked', async () => {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  const saved = await local.saveSaved({ name: 'Return.docx', bytes: bytes(1), owner: 'u1', folderId: taxes.id });
  const user = { id: 'u1', email: 'u@example.com', name: 'U' } as never;
  const inAccount = { id: 'c1', name: (await local.listSaved())[0]!.name, size: 1, createdAt: now, updatedAt: now, thumbAt: null, folderId: taxes.id, encrypted: true, wrappedKey: saved.wrappedKey! };
  assert.ok(isSealedName(inAccount.name));
  globalThis.fetch = (async (input: unknown) => {
    const answer = { '/api/documents': [], '/api/folders': [taxes], '/api/shared': [] }[String(input)];
    return new Response(JSON.stringify(answer ?? {}), { status: answer ? 200 : 404, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const library = new LibraryStore({ account: () => user, signedIn: () => user });
  await library.refresh();
  const shown: string[] = [];
  library.subscribe(() => shown.push(...library.entries.map((e) => `${e.name}${e.locked ? ' (locked)' : ''}${e.encrypted ? ' (encrypted)' : ''}`)));
  const stored = await local.saveSaved({ id: saved.id, name: 'Return.docx', bytes: bytes(2), owner: 'u1' });
  library.putLocal(stored);
  await local.markSynced(saved.id, { cloudId: 'c1', syncedAt: stored.updatedAt, cloudUpdatedAt: now });
  await library.reloadLocal();
  library.putCloud(inAccount);
  assert.deepEqual([...new Set(shown)], ['Return.docx (encrypted)']);
  assert.ok(shown.length >= 3);
  // Renamed on another device: a sealed name this browser has not opened. The name shown stays until it has.
  shown.length = 0;
  const keys = (await unwrapItemKey(await openPersonalKey(key), saved.wrappedKey!))!;
  library.putCloud({ ...inAccount, name: await sealName(keys, 'Return 2027.docx'), updatedAt: now + 1 });
  for (let i = 0; i < 100 && shown.at(-1) !== 'Return 2027.docx (encrypted)'; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual([...new Set(shown)], ['Return.docx (encrypted)', 'Return 2027.docx (encrypted)']);
  // Locked: a placeholder with a padlock, whatever is put in.
  session.lock();
  shown.length = 0;
  library.putCloud(inAccount);
  assert.deepEqual(shown, ['Encrypted document (locked) (encrypted)']);
});

/**
 * A library with locked documents, one of each kind: in the account with a copy here (`copy`), in the account only (`far`), encrypted by itself
 * at the top level (`single`), never uploaded (`unsent`), in the trash (`trashed`), and one that is not encrypted (`note`). `rows` is each time
 * the list was shown: where every document was, and whether it had its padlock. `account.hold` holds the account's answer, `account.down` refuses.
 */
async function lockedLibrary() {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  const owner = 'u1';
  const inAccount = async (id: string, folderId: string | null) => {
    const wrappedKey = await session.newKey();
    const file = await session.sealFileWith(wrappedKey, bytes(1));
    return { doc: { id, name: await session.sealNameWith(wrappedKey, `${id}.docx`), size: file.length, createdAt: now, updatedAt: now, thumbAt: null, folderId, encrypted: true, wrappedKey }, file };
  };
  const [copied, far, single] = [await inAccount('copied', taxes.id), await inAccount('far', taxes.id), await inAccount('single', null)];
  const copyOf = ({ doc, file }: typeof copied) => local.saveFromCloud({ name: doc.name, bytes: file, owner, cloudId: doc.id, cloudUpdatedAt: now, wrappedKey: doc.wrappedKey });
  const copy = await copyOf(copied);
  const alone = await copyOf(single);
  const unsent = await local.saveSaved({ name: 'Unsent.docx', bytes: bytes(2), owner, folderId: taxes.id });
  const trashed = await local.saveSaved({ name: 'Trashed.docx', bytes: bytes(3), owner, folderId: taxes.id });
  await local.trashSaved(trashed.id);
  const note = await local.saveSaved({ name: 'Note.md', bytes: bytes(4), owner });
  session.lock();
  const account = { hold: null as Promise<void> | null, down: false, documents: [copied.doc, far.doc, single.doc] as unknown[] };
  const shared = { id: 'theirs', name: 'Theirs.docx', size: 1, createdAt: now, updatedAt: now, thumbAt: null, folderId: null, role: 'editor' };
  globalThis.fetch = (async (input: unknown) => {
    const answer = { '/api/documents': account.documents, '/api/folders': [taxes], '/api/shared': [shared] }[String(input)];
    if (account.hold) await account.hold;
    if (account.down) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(answer ?? {}), { status: answer ? 200 : 404, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const user = { id: owner, email: 'u@example.com', name: 'U' } as never;
  const library = new LibraryStore({ account: () => user, signedIn: () => user });
  const called = new Map([[copy.id, 'copy'], [alone.id, 'single'], [unsent.id, 'unsent'], [trashed.id, 'trashed'], [note.id, 'note']]);
  const list = () => library.entries.map((e) => `${called.get(e.key) ?? e.key}${e.locked ? ' locked' : ''} ${e.folderId === taxes.id ? 'in Taxes' : 'at the top'}`).sort();
  await library.refresh();
  const rows: string[][] = [];
  library.subscribe(() => rows.push(list()));
  return { library, account, taxes, key, note, owner, rows, list };
}
const LOCKED_ROWS = ['copy locked in Taxes', 'far locked in Taxes', 'note at the top', 'single locked at the top', 'unsent locked in Taxes'];

test('a note saved while the account is asked for its list never takes locked documents out of their folders, or off the list', async () => {
  const { library, account, note, owner, rows, list } = await lockedLibrary();
  assert.deepEqual(list(), LOCKED_ROWS);
  for (const save of ['putLocal', 'reloadLocal'] as const) {
    let release!: () => void;
    account.hold = new Promise((resolve) => (release = resolve));
    const listing = library.refresh();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const saved = await local.saveSaved({ id: note.id, name: 'Note.md', bytes: bytes(5), owner });
    if (save === 'putLocal') library.putLocal(saved);
    else await library.reloadLocal();
    release();
    await listing;
    // The next save is shown from the list that listing left.
    library.putLocal(saved);
  }
  assert.ok(rows.length >= 6);
  for (const shown of rows) assert.deepEqual(shown, LOCKED_ROWS);
  assert.ok(session.encryptedDocumentKey('copied'), 'still known to be encrypted in the account');
  assert.deepEqual(library.shared.map((d) => d.id), ['theirs']);
});

test('with the account out of reach, locked documents stay listed as they were: in their folders, with their copies here', async () => {
  const { library, account, note, owner, rows } = await lockedLibrary();
  const copies = () => library.local.map((l) => l.id).sort();
  const before = copies();
  account.down = true;
  await library.refresh();
  assert.ok(library.problem);
  assert.deepEqual(copies(), before);
  // And with a note saved meanwhile.
  let release!: () => void;
  account.hold = new Promise((resolve) => (release = resolve));
  const listing = library.refresh();
  await new Promise((resolve) => setTimeout(resolve, 10));
  library.putLocal(await local.saveSaved({ id: note.id, name: 'Note.md', bytes: bytes(5), owner }));
  release();
  await listing;
  assert.deepEqual(copies(), before);
  for (const shown of rows) assert.deepEqual(shown, LOCKED_ROWS);
});

test('unlocked, a note saved while the account is asked for its list leaves encrypted documents where they are, with their names', async () => {
  const { library, account, note, owner, key, taxes } = await lockedLibrary();
  await session.unlock(key);
  await library.refresh();
  const names = () => library.entries.map((e) => `${e.name} ${e.folderId === taxes.id}`).sort();
  const before = names();
  assert.deepEqual(before, ['Note.md false', 'Unsent.docx true', 'copied.docx true', 'far.docx true', 'single.docx false']);
  let release!: () => void;
  account.hold = new Promise((resolve) => (release = resolve));
  const listing = library.refresh();
  await new Promise((resolve) => setTimeout(resolve, 10));
  library.putLocal(await local.saveSaved({ id: note.id, name: 'Note.md', bytes: bytes(5), owner }));
  release();
  await listing;
  assert.deepEqual(names(), before);
});

test('once all that was encrypted is deleted for good, nothing counts as encrypted and a new key can be set up; until then it does', async () => {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  for (const f of await local.listLocalFolders()) await local.removeLocalFolderRecord(f.id); // other tests' folders
  const saved = await local.saveSaved({ name: 'Return.docx', bytes: bytes(1), folderId: taxes.id });
  session.lock();
  await convert.learnEncrypted(guest); // the folder is gone (this browser has none), its document is not
  assert.equal(session.hasEncrypted(), true);
  await local.trashSaved(saved.id);
  await convert.learnEncrypted(guest);
  assert.equal(session.hasEncrypted(), true, 'one in the trash still needs its key');
  await local.purgeTrashedSaved();
  await convert.learnEncrypted(guest);
  assert.equal(session.hasEncrypted(), false);
  assert.equal(session.anyLocked(), false);
  await session.createKey();
  assert.ok(session.currentKey(), 'a new key encrypts from here');
});

test('signed in, what counts as encrypted is what the account has now, even deleted here, and never another account’s copies', async () => {
  const { taxes, key } = await encryptedFolder();
  await session.unlock(key);
  const other = await local.saveSaved({ name: 'Theirs.docx', bytes: bytes(1), owner: 'u2', folderId: taxes.id });
  session.lock();
  const has: Record<string, unknown[]> = { '/api/documents': [], '/api/folders': [], '/api/trash': [] };
  globalThis.fetch = (async (input: unknown, init?: RequestInit) =>
    new Response(JSON.stringify(init?.method === 'DELETE' ? { ok: ['c9'], failed: [] } : has[String(input)]), { headers: { 'content-type': 'application/json' } })) as typeof fetch;
  await convert.learnEncrypted({ owner: 'u1', cloud: true });
  assert.equal(session.hasEncrypted(), false, 'another account’s copy');
  await convert.learnEncrypted({ owner: 'u2', cloud: true });
  assert.equal(session.hasEncrypted(), true, 'their own');
  // Deleted here, then restored on another device: left out of the lists shown, but still encrypted with the key.
  await local.deleteSaved(other.id);
  const cloud = await import('../src/cloud.ts');
  await cloud.deleteDocuments(['c9']);
  has['/api/documents'] = [{ id: 'c9', name: other.name, size: 1, createdAt: now, updatedAt: now, thumbAt: null, encrypted: true, wrappedKey: other.wrappedKey }];
  assert.deepEqual(await cloud.listDocuments(), []);
  await convert.learnEncrypted({ owner: 'u1', cloud: true });
  assert.equal(session.hasEncrypted(), true);
});
