// While encrypted documents are locked, none of their names show, and no readable file of theirs is taken for a new document
// (docs/encrypted-folders.md). Two ways round the placeholders: this browser's copy of a document encrypted on another device, which stays readable
// until it is sealed, once the key is entered; and the files of a folder decrypted into the vault that a quit left there.

import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { isSealed, isSealedName } from '@golemdocs/ops';
import { fakeIndexedDB } from './fakeIndexedDB.ts';
import type { VaultCodec, VaultDisk } from '../src/desktop/vaultSync.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB({ serial: true });
const kept = new Map<string, string>();
(globalThis as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
const local = await import('../src/storage/local.ts');
const session = await import('../src/encryption/session.ts');
const { LibraryStore } = await import('../src/libraryStore.ts');
const { forgetCatalogue } = await import('../src/sync.ts');
const { keepAsConflictCopy, sealAllLeft, sealLeft, uploadToCloud } = await import('../src/library.ts');
const { searchableDocuments } = await import('../src/search/sources.ts');
const { accountCloud } = await import('../src/desktop/vaultHost.ts');
const { syncVault } = await import('../src/desktop/vaultSync.ts');

const owner = 'u1';
const user = { id: owner, email: 'u@example.com', name: 'U' } as never;
const text = (s: string) => new TextEncoder().encode(s);
interface Doc { id: string; name: string; size: number; createdAt: number; updatedAt: number; thumbAt: null; folderId: string | null; encrypted?: boolean; wrappedKey?: string }
interface Fold { id: string; name: string; parentId: string | null; createdAt: number; updatedAt: number; encrypted?: boolean; wrappedKey?: string }

/** The account, as the server keeps it: its documents (with their files) and folders. `hold` holds the list of documents; `down`: no network. */
const account = { docs: [] as Doc[], files: new Map<string, Uint8Array>(), folders: [] as Fold[], hold: null as Promise<void> | null, down: false, posted: [] as string[], trash: [] as Doc[] };
let clock = 1000;
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  if (account.down) throw new TypeError('fetch failed');
  const url = new URL(String(input), 'http://x');
  const method = init?.method ?? 'GET';
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const id = /^\/api\/documents\/([^/]+)$/.exec(url.pathname)?.[1];
  if (method === 'GET' && url.pathname === '/api/documents') {
    const docs = structuredClone(account.docs);
    if (account.hold) await account.hold;
    return json(docs);
  }
  if (method === 'GET' && url.pathname === '/api/folders') return json(account.folders);
  if (method === 'GET' && id) return new Response(account.files.get(id)!.slice() as BodyInit);
  if (method === 'POST' && url.pathname === '/api/documents') {
    const at = ++clock;
    const wrappedKey = url.searchParams.get('key') ?? undefined;
    const doc: Doc = { id: crypto.randomUUID(), name: url.searchParams.get('name')!, size: 1, createdAt: at, updatedAt: at, thumbAt: null, folderId: url.searchParams.get('folder'), ...(wrappedKey && { encrypted: true, wrappedKey }) };
    account.docs.push(doc);
    account.files.set(doc.id, new Uint8Array(init!.body as Uint8Array));
    account.posted.push(doc.name);
    return json(doc, 201);
  }
  if (method === 'PUT' && url.pathname === '/api/folders') {
    const { folders } = JSON.parse(init!.body as string) as { folders: Fold[] };
    for (const f of folders) account.folders.push({ ...f, parentId: f.parentId ?? null, createdAt: 1, updatedAt: 1 });
    return json({ ok: folders, failed: [] });
  }
  if (method === 'GET' && url.pathname === '/api/trash') return json(account.trash);
  // (Nothing here is based on the version the account has: it was encrypted since.)
  if (method === 'PUT' && id) return account.docs.some((d) => d.id === id) ? json({ error: 'changed' }, 409) : json({ error: 'not found' }, 404);
  if (method === 'DELETE' || method === 'PATCH') return json({ ok: (JSON.parse(init!.body as string) as { ids?: string[] }).ids ?? [], failed: [] });
  return json([]);
}) as typeof fetch;

const { text: personalKey } = await session.createKey();

after(() => session.lock()); // (its idle timer would keep the process going)

beforeEach(async () => {
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
  session.lock();
  session.knowDocuments([]);
  session.knowFolders([]);
  session.knowOnlyKeys([]);
  await session.unlock(personalKey);
  await session.confirmKeys();
  forgetCatalogue();
  Object.assign(account, { docs: [], files: new Map(), folders: [], hold: null, down: false, posted: [], trash: [] });
});

/** An encrypted folder with one document in it, whose copy in this browser is from before it was encrypted (on another device); locked. */
async function encryptedElsewhere() {
  const folder: Fold = { id: crypto.randomUUID(), name: 'Taxes', parentId: null, createdAt: 1, updatedAt: 1, encrypted: true, wrappedKey: await session.newKey() };
  const copy = await local.saveFromCloud({ name: 'Real name.docx', bytes: text('one'), owner, cloudId: 'c1', cloudUpdatedAt: 5 });
  const wrappedKey = await session.newKey();
  account.folders = [folder];
  account.docs = [{ id: 'c1', name: await session.sealNameWith(wrappedKey, 'Real name.docx'), size: 9, createdAt: 1, updatedAt: 6, thumbAt: null, folderId: folder.id, encrypted: true, wrappedKey }];
  const note = await local.saveSaved({ name: 'Note.md', bytes: text('note'), owner });
  session.lock();
  assert.equal(copy.encrypted, undefined);
  return { folder, note };
}

/** A library, and every row it has shown: `name | locked or open | in Taxes or at the top`. */
function watchedLibrary(folder: Fold) {
  const library = new LibraryStore({ account: () => user, signedIn: () => user });
  const rows = new Set<string>();
  const note = () => library.entries.forEach((e) => rows.add(`${e.name} | ${e.locked ? 'locked' : 'open'} | ${e.folderId === folder.id ? 'in Taxes' : 'at the top'}`));
  library.subscribe(note);
  return { library, rows };
}
const HIDDEN = ['Encrypted document | locked | in Taxes', 'Note.md | open | at the top'];

test('encrypted on another device, locked: a note saved while the account is asked never shows the real name, nor at the top level', async () => {
  const { folder, note } = await encryptedElsewhere();
  const { library, rows } = watchedLibrary(folder);
  await library.refresh();
  rows.clear(); // (what the first listing shows before the account answers: below)
  let release!: () => void;
  account.hold = new Promise((resolve) => (release = resolve));
  const listing = library.refresh();
  await new Promise((resolve) => setTimeout(resolve, 10));
  library.putLocal(await local.saveSaved({ id: note.id, name: 'Note.md', bytes: text('more'), owner }));
  release();
  await listing;
  assert.deepEqual([...rows].sort(), HIDDEN);
});

test('encrypted on another device, locked: with the account out of reach, the list as last seen still hides the name', async () => {
  const { folder } = await encryptedElsewhere();
  await new LibraryStore({ account: () => user, signedIn: () => user }).refresh();
  account.down = true;
  const { library, rows } = watchedLibrary(folder); // (the app started again)
  await library.refresh();
  assert.deepEqual([...rows].sort(), HIDDEN);
});

test('encrypted on another device, locked: the app starts with no list kept from before, and the real name does not show until the account answers', async () => {
  const { folder } = await encryptedElsewhere();
  const { library, rows } = watchedLibrary(folder);
  await library.refresh();
  assert.deepEqual([...rows].filter((r) => r.includes('Real name')), []);
});

test('encrypted on another device, locked: with the account out of reach and no list kept from before, the real name does not show', async () => {
  const { folder } = await encryptedElsewhere();
  await new LibraryStore({ account: () => user, signedIn: () => user }).refresh();
  forgetCatalogue(); // (signed out and in again, or no room to keep it)
  account.down = true;
  const { library, rows } = watchedLibrary(folder);
  await library.refresh();
  assert.deepEqual([...rows].filter((r) => r.includes('Real name')), []);
});

/** The copy here of the document that was encrypted elsewhere, as stored. */
const copyHere = async () => (await local.listSaved()).find((d) => d.cloudId === 'c1')!;
const read = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);

test('encrypted on another device: once unlocked, no copy here is left readable, and none of it is lost', async () => {
  const { folder } = await encryptedElsewhere();
  const before = await copyHere();
  await local.keepVersion(before.id, 'First try');
  await local.saveThumbnail(before.id, new Blob(['page']), before.updatedAt);
  await local.putSearchIndex('c1', { stamp: '1', index: {} as never });
  const { library } = watchedLibrary(folder);
  await library.refresh();
  assert.equal(await local.getThumbnail(before.id), null);
  assert.equal((await local.listSearchIndexes()).size, 0);
  assert.deepEqual(searchableDocuments(library.entries, [], {} as never).map((d) => d.name), ['Note.md']);
  await assert.rejects(local.getSaved(before.id), session.LockedError);
  assert.deepEqual(await sealAllLeft(owner), [], 'locked: it waits');

  await session.unlock(personalKey);
  assert.deepEqual((await sealAllLeft(owner)).map((d) => d.id), [before.id]);
  const copy = await copyHere();
  assert.ok(copy.encrypted && !copy.encryptedThere && isSealedName(copy.name));
  assert.ok(isSealed(new Uint8Array((await local.getSaved(copy.id, { sealed: true }))!.bytes)));
  const [version] = await local.listVersions(copy.id);
  assert.ok(isSealedName(version!.name!));
  assert.deepEqual([copy.updatedAt, copy.cloudSyncedAt, copy.cloudUpdatedAt], [before.updatedAt, before.cloudSyncedAt, before.cloudUpdatedAt], 'as much in step with the account as it was');
  const open = (await local.getSaved(copy.id))!;
  assert.deepEqual([open.info.name, read(open.bytes), read((await local.getVersion(copy.id, version!.version))!), await session.openSealedName(version!.name!)], ['Real name.docx', 'one', 'one', 'First try']);
  session.lock();
  await assert.rejects(local.getVersion(copy.id, version!.version), session.LockedError);
});

test('sealing a copy that was cut short goes on where it stopped', async () => {
  const { folder } = await encryptedElsewhere();
  const id = (await copyHere()).id;
  await local.keepVersion(id, 'First try');
  await watchedLibrary(folder).library.refresh();
  await session.unlock(personalKey);
  await local.sealSaved((await copyHere()), (await local.getSaved(id, { sealed: true }))!.bytes); // (then the tab closed)
  assert.equal((await local.listVersions(id))[0]!.name, 'First try');
  assert.equal((await sealAllLeft(owner)).length, 1);
  assert.ok(isSealedName((await local.listVersions(id))[0]!.name!));
  assert.deepEqual(await sealAllLeft(owner), []);
});

test('a copy saved while it is being sealed keeps what was saved', async () => {
  const { folder } = await encryptedElsewhere();
  await watchedLibrary(folder).library.refresh();
  await session.unlock(personalKey);
  const { id } = await copyHere();
  await Promise.all([sealLeft(id), local.saveSaved({ id, name: 'Real name.docx', bytes: text('typed meanwhile'), owner })]);
  assert.ok(await sealLeft(id));
  assert.ok((await copyHere()).encrypted);
  assert.equal(read((await local.getSaved(id))!.bytes), 'typed meanwhile');
});

test('encrypted on another device, with changes here not sent yet: they wait while locked, then go as an encrypted conflicted copy', async () => {
  const { folder } = await encryptedElsewhere();
  const { id } = await copyHere();
  await local.saveSaved({ id, name: 'Real name.docx', bytes: text('changed offline'), owner });
  await watchedLibrary(folder).library.refresh();
  await assert.rejects(uploadToCloud(id), /Unlock/);
  assert.equal(read((await local.getSaved(id, { sealed: true }))!.bytes), 'changed offline');
  assert.deepEqual(account.posted, []);
  await session.unlock(personalKey);
  await sealAllLeft(owner);
  const { doc, conflictCopy } = await uploadToCloud(id);
  assert.ok(conflictCopy && doc.encrypted);
  assert.equal(doc.folderId, folder.id);
  assert.equal(await session.openSealedName(account.posted[0]!), 'Real name (conflicted copy).docx');
  assert.equal(new TextDecoder().decode(await session.openSealedFile(account.files.get(doc.id)!)), 'changed offline');
});

test('decrypted again on the other device before it was sealed here: it is an ordinary document again', async () => {
  const { folder } = await encryptedElsewhere();
  const { library } = watchedLibrary(folder);
  await library.refresh();
  assert.ok((await copyHere()).encryptedThere);
  account.docs = [{ id: 'c1', name: 'Real name.docx', size: 3, createdAt: 1, updatedAt: 7, thumbAt: null, folderId: null }];
  await library.refresh();
  assert.equal((await copyHere()).encryptedThere, undefined);
  assert.deepEqual(library.entries.map((e) => e.name).sort(), ['Note.md', 'Real name.docx']);
  assert.equal(read((await local.getSaved((await copyHere()).id))!.bytes), 'one');
});

test('someone who encrypts nothing sees their own documents: signed out, and offline with no list kept', async () => {
  session.lock();
  session.knowOnlyKeys([]);
  await local.saveSaved({ name: 'Guest.md', bytes: text('g') });
  const guest = new LibraryStore({ account: () => null, signedIn: () => null });
  await guest.refresh();
  assert.deepEqual(guest.entries.map((e) => [e.name, e.locked]), [['Guest.md', undefined]]);

  await local.saveFromCloud({ name: 'Mine.docx', bytes: text('m'), owner, cloudId: 'c9', cloudUpdatedAt: 5 });
  account.down = true;
  const library = new LibraryStore({ account: () => user, signedIn: () => user });
  await library.refresh();
  assert.deepEqual(library.entries.map((e) => [e.name, e.locked]), [['Mine.docx', undefined]]);
});

test('a document left readable in an encrypted folder (its encryption was cut short) hides its name while locked', async () => {
  const { folder } = await encryptedElsewhere();
  account.docs.push({ id: 'c2', name: 'Not yet.md', size: 3, createdAt: 1, updatedAt: 6, thumbAt: null, folderId: folder.id });
  account.folders.push({ id: 'inside', name: 'Not yet either', parentId: folder.id, createdAt: 1, updatedAt: 1 });
  const { library } = watchedLibrary(folder);
  await library.refresh();
  assert.deepEqual([library.entries.map((e) => e.name).sort(), library.folders.map((f) => f.name)], [['Encrypted document', 'Encrypted document', 'Note.md'], ['Taxes', 'Encrypted folder']]);
  await session.unlock(personalKey);
  await library.refresh();
  assert.deepEqual([library.entries.map((e) => e.name).sort(), library.folders.map((f) => f.name)], [['Not yet.md', 'Note.md', 'Real name.docx'], ['Taxes', 'Not yet either']]);
});

test('a big audio or video file of an encrypted folder decrypted into the vault is not listed once locked', async () => {
  const { folder } = await encryptedElsewhere();
  await session.unlock(personalKey);
  const { library } = watchedLibrary(folder);
  await library.refresh();
  library.setVaultEntries([{ key: 'vault:Taxes/Clip.mp4', name: 'Clip.mp4', size: 1, updatedAt: 1, local: null, cloud: null, state: 'local-only', folderId: folder.id, vault: { path: 'Taxes/Clip.mp4' } }]);
  assert.ok(library.entries.some((e) => e.name === 'Clip.mp4'));
  session.lock();
  library.lock();
  assert.ok(!library.entries.some((e) => e.name === 'Clip.mp4'));
  assert.ok(library.hidden('vault:Taxes/Clip.mp4'));
});

test('locked while the account is out of reach: a folder inside an encrypted one no longer shows its name', async () => {
  const { folder } = await encryptedElsewhere();
  await session.unlock(personalKey);
  const wrappedKey = await session.newKey();
  account.folders.push({ id: 'inside', name: await session.sealNameWith(wrappedKey, 'Real folder'), parentId: folder.id, createdAt: 1, updatedAt: 1, encrypted: true, wrappedKey });
  const { library } = watchedLibrary(folder);
  await library.refresh();
  assert.deepEqual(library.folders.map((f) => f.name), ['Taxes', 'Real folder']);
  account.down = true;
  session.lock();
  library.lock(); // (as the app does when the session locks)
  await library.refresh();
  assert.deepEqual(library.folders.map((f) => [f.name, f.locked]), [['Taxes', true], ['Encrypted folder', true]]);
  await session.unlock(personalKey);
  await library.refresh();
  assert.deepEqual(library.folders.map((f) => [f.name, f.locked]), [['Taxes', false], ['Real folder', false]], 'and has it again, still out of reach');
});

test('locked while the account is slow: the names go at once, not when it answers', async () => {
  const { folder } = await encryptedElsewhere();
  await session.unlock(personalKey);
  const { library, rows } = watchedLibrary(folder);
  await library.refresh();
  assert.ok([...rows].some((r) => r.startsWith('Real name.docx | open | in Taxes')));
  let release!: () => void;
  account.hold = new Promise((resolve) => (release = resolve));
  session.lock();
  library.lock(); // (as the app does when the session locks)
  const listing = library.refresh();
  const shown = library.entries.map((e) => e.name).sort();
  release();
  await listing;
  assert.deepEqual(shown, ['Encrypted document', 'Note.md']);
});

/** A vault with `Taxes` decrypted into it, synced; then the app quits: the files are still there, and the next start is locked. */
async function leftInVault() {
  const folder: Fold = { id: crypto.randomUUID(), name: 'Taxes', parentId: null, createdAt: 1, updatedAt: 1, encrypted: true, wrappedKey: await session.newKey() };
  const wrappedKey = await session.newKey();
  account.folders = [folder];
  account.docs = [{ id: 'c1', name: await session.sealNameWith(wrappedKey, 'Real name.md'), size: 9, createdAt: 1, updatedAt: 6, thumbAt: null, folderId: folder.id, encrypted: true, wrappedKey }];
  account.files.set('c1', await session.sealFileWith(wrappedKey, text('secret')));
  const files = new Map<string, { bytes: Uint8Array; mtimeMs: number }>();
  let at = 1;
  const disk: VaultDisk = {
    scan: async () => [...files].filter(([p]) => !p.startsWith('.')).map(([path, f]) => ({ path, size: f.bytes.byteLength, mtimeMs: f.mtimeMs })),
    async read(path) {
      const f = files.get(path);
      if (!f) throw new Error(`no ${path} (os error 2)`);
      return f.bytes;
    },
    write: async (path, bytes) => (files.set(path, { bytes, mtimeMs: ++at }), at),
    remove: async (path) => void files.delete(path),
  };
  const codec: VaultCodec = { toFile: async (b) => b, fromFile: async (b) => b, kept: (name) => name.endsWith('.md') };
  let memory: string | null = null;
  const sync = () => syncVault({ disk, codec, cloud: accountCloud(undefined, owner), memory: { load: async () => memory, save: async (t) => void (memory = t) }, hash: async (b) => new TextDecoder().decode(b), account: owner });
  session.knowFolders(account.folders);
  session.setDecryptedInVault(folder.id, true);
  await sync();
  assert.ok(files.has('Taxes/Real name.md'));
  account.posted = [];
  session.lock();
  const move = (from: string, to: string) => {
    files.set(to, files.get(from)!);
    files.delete(from);
  };
  return { sync, files, move, folder, paths: () => [...files.keys()].filter((p) => !p.startsWith('.')).sort() };
}

test('the app quit with a folder decrypted into the vault: the next start, locked, takes its files out and makes no document of them', async () => {
  const { sync, files, paths } = await leftInVault();
  files.set('Taxes/Just made.md', { bytes: text('new'), mtimeMs: 99 });
  account.down = true;
  await assert.rejects(sync());
  assert.deepEqual([paths(), account.posted], [['Taxes/Just made.md', 'Taxes/Real name.md'], []], 'offline: nothing is done');
  account.down = false;
  await sync();
  assert.deepEqual(account.posted, []);
  assert.deepEqual(paths(), ['Taxes (encrypted).md', 'Taxes/Just made.md'], 'one made just before waits for the key');
});

// The files a quit left in the vault, moved or renamed before the next start: still to be fixed (on top of the unsent files work in vaultSync.ts).
const FIX_4 = { todo: 'files left in the vault by a quit' };

test('the same, with a file moved out of the folder before the next start: it is not made a readable document', FIX_4, async () => {
  const { sync, move } = await leftInVault();
  move('Taxes/Real name.md', 'Real name.md');
  await sync();
  assert.deepEqual(account.posted, []);
});

test('the same, with the folder renamed on disk before the next start: what is in it is not made a readable document', FIX_4, async () => {
  const { sync, move } = await leftInVault();
  move('Taxes/Real name.md', 'Taxes old/Real name.md');
  await sync();
  assert.deepEqual(account.posted, []);
});

test('the same, with the folder renamed in the account before the next start: a file just made in it is not made a readable document', FIX_4, async () => {
  const { sync, files } = await leftInVault();
  files.set('Taxes/Just made.md', { bytes: text('new'), mtimeMs: 99 });
  account.folders[0]!.name = 'Taxes 2026';
  await sync();
  assert.deepEqual(account.posted, []);
});

test('encrypted on another device, then deleted there: changes made here before are sent only as an encrypted document, once unlocked', async () => {
  for (const listed of [true, false]) {
    const { folder } = await encryptedElsewhere();
    const { id } = await copyHere();
    await local.saveSaved({ id, name: 'Real name.docx', bytes: text('changed offline'), owner });
    // Heard of from a list before it was deleted, or only from the account's trash.
    if (listed) await watchedLibrary(folder).library.refresh();
    account.trash = account.docs;
    account.docs = [];
    session.knowDocuments([]);
    await assert.rejects(uploadToCloud(id), /Unlock/);
    assert.deepEqual(account.posted, []);
    await session.unlock(personalKey);
    const { doc } = await uploadToCloud(id);
    assert.ok(doc.encrypted);
    assert.equal(await session.openSealedName(account.posted.pop()!), 'Real name.docx');
    assert.equal(new TextDecoder().decode(await session.openSealedFile(account.files.get(doc.id)!)), 'changed offline');
    await local.deleteSaved(id);
  }
});

/** Every version kept here of a copy, as it is stored: `readable` or `sealed` file and name. */
async function versionForms(id: string): Promise<string[]> {
  const copy = (await local.getSavedInfo(id))!;
  return Promise.all(
    (await local.listVersions(id)).map(async (v) => {
      const bytes = new Uint8Array((await local.getVersion(id, v.version))!);
      return `${read(bytes.buffer as ArrayBuffer)}: ${v.size === bytes.byteLength ? 'readable' : 'sealed'} file, ${v.name === null ? 'no' : isSealedName(v.name) ? 'sealed' : 'readable'} name, ${copy.encrypted ? 'encrypted' : 'ordinary'} copy`;
    }),
  );
}

/** A copy as a version of the app before this could leave it: marked encrypted, and written over readable, name and all. */
async function tornCopy(): Promise<string> {
  const { id } = await local.saveSaved({ name: 'Real name.docx', bytes: text('typed that moment'), owner, wrappedKey: await session.newKey() });
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = (globalThis.indexedDB as IDBFactory).open('word');
    request.onsuccess = () => resolve(request.result);
  });
  const tx = db.transaction(['meta', 'bytes'], 'readwrite');
  await new Promise<void>((resolve) => {
    const meta = tx.objectStore('meta');
    const got = meta.get(id);
    got.onsuccess = () => {
      meta.put({ ...got.result, name: 'Real name.docx', size: text('typed that moment').byteLength });
      tx.objectStore('bytes').put(text('typed that moment').buffer, id);
      tx.oncomplete = () => resolve();
    };
  });
  return id;
}

test('a copy an earlier version left marked encrypted but readable opens again, and is sealed at the next unlock', async () => {
  const id = await tornCopy();
  assert.equal(isSealed(new Uint8Array((await local.getSaved(id, { sealed: true }))!.bytes)), false);
  session.lock();
  await assert.rejects(local.getSaved(id), session.LockedError);
  assert.deepEqual(await sealAllLeft(owner), []); // nothing without the key
  await session.unlock(personalKey);
  const opened = (await local.getSaved(id))!;
  assert.deepEqual([read(opened.bytes), opened.info.name], ['typed that moment', 'Real name.docx']);

  assert.deepEqual((await sealAllLeft(owner)).map((i) => i.id), [id]);
  const stored = (await local.getSaved(id, { sealed: true }))!;
  assert.ok(isSealed(new Uint8Array(stored.bytes)));
  assert.ok(isSealedName(stored.info.name));
  const again = (await local.getSaved(id))!;
  assert.deepEqual([read(again.bytes), again.info.name, again.info.updatedAt], ['typed that moment', 'Real name.docx', opened.info.updatedAt]);
  assert.deepEqual(await sealAllLeft(owner), []); // once
});

test('such a copy is never sent as it is: it goes sealed', async () => {
  const id = await tornCopy();
  await uploadToCloud(id);
  assert.equal(account.posted.length, 1);
  assert.ok(isSealedName(account.posted[0]!));
  assert.ok(isSealed([...account.files.values()][0]!));
});

test('a merge of a copy sealed meanwhile is not written over it', async () => {
  const { folder } = await encryptedElsewhere();
  const { library } = watchedLibrary(folder);
  const id = (await local.listSaved()).find((d) => d.cloudId === 'c1')!.id;
  await local.saveSaved({ id, name: 'Real name.docx', bytes: text('mine'), owner });
  await library.refresh();
  const seen = (await local.getSavedInfo(id))!.updatedAt;
  await session.unlock(personalKey);
  assert.ok(await sealLeft(id));
  assert.equal(await local.rebaseSaved(id, { seenUpdatedAt: seen, bytes: text('merged'), base: text('theirs'), cloudUpdatedAt: 6 }), false);
  assert.equal(read((await local.getSaved(id))!.bytes), 'mine');
});

test('an upload that answers after the copy was sealed leaves nothing readable on it or beside it', async () => {
  const { folder } = await encryptedElsewhere();
  const id = (await local.listSaved()).find((d) => d.cloudId === 'c1')!.id;
  await watchedLibrary(folder).library.refresh();
  await session.unlock(personalKey);
  await sealLeft(id);
  const { updatedAt } = (await local.getSavedInfo(id))!;
  await local.markSynced(id, { cloudId: 'c1', syncedAt: updatedAt, cloudUpdatedAt: 7, name: 'Real name (conflicted copy).docx', base: text('readable') });
  assert.equal(await local.getSyncedBase(id), null);
  assert.ok(isSealedName((await local.getSavedInfo(id))!.name));
});

test('kept as a conflicted copy, a copy encrypted on another device waits while locked, and goes sealed', async () => {
  const { folder } = await encryptedElsewhere();
  const id = (await local.listSaved()).find((d) => d.cloudId === 'c1')!.id;
  await local.saveSaved({ id, name: 'Real name.docx', bytes: text('changed offline'), owner });
  await watchedLibrary(folder).library.refresh();
  account.posted = [];
  await assert.rejects(keepAsConflictCopy(id));
  assert.deepEqual(account.posted, []);
  await session.unlock(personalKey);
  const made = (await keepAsConflictCopy(id))!;
  assert.ok(isSealedName(account.posted[0]!));
  assert.ok(isSealed(account.files.get(made.id)!));
  assert.equal(read((await session.openSealedFile(account.files.get(made.id)!)).slice().buffer as ArrayBuffer), 'changed offline');
});

test('a version kept at any moment while the copy is sealed is sealed too', async () => {
  const bad = new Set<string>();
  for (let d = 0; d < 40; d++) {
    const { folder } = await encryptedElsewhere();
    await watchedLibrary(folder).library.refresh();
    await session.unlock(personalKey);
    const id = (await local.listSaved()).find((v) => v.cloudId === 'c1')!.id;
    await local.keepVersion(id, 'First');
    const sealing = sealLeft(id);
    await new Promise((resolve) => setTimeout(resolve, d));
    await Promise.all([local.addVersion(id, text('added'), 'Plain name'), local.keepVersion(id, 'Kept now')]);
    await sealing;
    for (const form of await versionForms(id)) if (!form.includes(': sealed file, sealed name')) bad.add(`${d}: ${form}`);
    await local.deleteSaved(id);
  }
  assert.deepEqual([...bad], []);
});

test('a copy in this browser’s trash of a document encrypted on another device is sealed there too, versions and all', async () => {
  const { folder } = await encryptedElsewhere();
  const id = (await local.listSaved()).find((d) => d.cloudId === 'c1')!.id;
  await local.keepVersion(id, 'First');
  await watchedLibrary(folder).library.refresh();
  await local.trashSaved(id);
  const before = (await local.listTrashedSaved())[0]!;
  assert.deepEqual(await sealAllLeft(owner), []);
  assert.equal((await local.listTrashedSaved())[0]!.info.encrypted, undefined); // locked: as it was
  await session.unlock(personalKey);
  assert.deepEqual(await sealAllLeft(owner), []);
  const [now] = await local.listTrashedSaved();
  assert.ok(isSealedName(now!.info.name) && now!.info.encrypted && !now!.info.encryptedThere);
  assert.deepEqual([now!.deletedAt, now!.info.updatedAt], [before.deletedAt, before.info.updatedAt]);
  assert.ok(isSealed(new Uint8Array((await local.getTrashedSaved(id, { sealed: true }))!.bytes)));
  assert.equal(read((await local.getTrashedSaved(id))!.bytes), 'one');
  await local.restoreTrashedSaved(id, owner);
  assert.equal((await local.getSaved(id))!.info.name, 'Real name.docx');
  assert.deepEqual(await versionForms(id), ['one: sealed file, sealed name, encrypted copy']);
});

test('text of any length is sealed and opened whole', async () => {
  const long = 'é漢 and words '.repeat(60_000);
  const sealedText = await session.sealTextWith(await session.newKey(), long);
  assert.ok(!sealedText.includes('words'));
  assert.equal(await session.openSealedText(sealedText), long);
  session.lock();
  await assert.rejects(session.openSealedText(sealedText), session.LockedError);
});

test('the account never answers and no list was kept: names wait for it only so long, and are then as they are offline', async () => {
  await local.saveFromCloud({ name: 'Letter.docx', bytes: text('one'), owner, cloudId: 'c9', cloudUpdatedAt: 5 });
  session.lock();
  session.knowOnlyKeys([]);
  let answer!: () => void;
  account.hold = new Promise((resolve) => (answer = resolve));
  account.docs = [{ id: 'c9', name: 'Letter.docx', size: 1, createdAt: 1, updatedAt: 5, thumbAt: null, folderId: null }];
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((run: () => void, ms?: number) => real(run, (ms ?? 0) >= 5000 ? 60 : ms)) as typeof setTimeout;
  try {
    const library = new LibraryStore({ account: () => user, signedIn: () => user });
    const listing = library.refresh();
    await new Promise((resolve) => real(resolve, 40));
    assert.deepEqual(library.entries.map((e) => [e.name === 'Letter.docx', !!e.unsure]), [[false, true]]);
    await new Promise((resolve) => real(resolve, 80));
    assert.deepEqual(library.entries.map((e) => [e.name, !!e.unsure]), [['Letter.docx', false]]);
    answer();
    await listing;
    assert.deepEqual(library.entries.map((e) => e.name), ['Letter.docx']);
  } finally {
    globalThis.setTimeout = real;
    answer();
  }
});

test('an encrypted document with a very long name is whole, and isn’t sealed again at every look', async () => {
  const id = (await local.saveSaved({ name: 'x'.repeat(1600) + '.docx', bytes: text('hello'), owner, wrappedKey: await session.newKey() })).id;
  const before = (await local.getSavedInfo(id))!;
  assert.ok(before.name.length > 2048);
  assert.equal(local.isTorn(before), false);
  assert.deepEqual(await sealAllLeft(owner), []);
  assert.deepEqual(await local.getSavedInfo(id), before);
});

for (const renamed of [false, true]) {
  test(`a damaged copy${renamed ? ' renamed since' : ''} in this browser’s trash is sealed there at the next unlock, versions and all`, async () => {
    const id = await tornCopy();
    if (renamed) await local.setSavedName(id, 'Real name 2.docx');
    await local.keepVersion(id, 'Draft');
    await local.trashSaved(id);
    const before = (await local.listTrashedSaved())[0]!;
    session.lock();
    await sealAllLeft(owner);
    assert.deepEqual((await local.listTrashedSaved())[0], before); // locked: as it was
    await session.unlock(personalKey);
    await sealAllLeft(owner);
    const [now] = await local.listTrashedSaved();
    assert.ok(isSealedName(now!.info.name) && now!.info.encrypted);
    assert.deepEqual([now!.deletedAt, now!.info.updatedAt, now!.info.wrappedKey], [before.deletedAt, before.info.updatedAt, before.info.wrappedKey]);
    assert.ok(isSealed(new Uint8Array((await local.getTrashedSaved(id, { sealed: true }))!.bytes)));
    assert.equal(read((await local.getTrashedSaved(id))!.bytes), 'typed that moment');
    await local.restoreTrashedSaved(id, owner);
    assert.equal((await local.getSaved(id))!.info.name, renamed ? 'Real name 2.docx' : 'Real name.docx');
    assert.deepEqual(await versionForms(id), ['typed that moment: sealed file, sealed name, encrypted copy']);
  });
}

test('a damaged copy renamed before it was sealed is sealed at the next unlock all the same', async () => {
  const id = await tornCopy();
  await local.setSavedName(id, 'Real name 2.docx');
  await sealAllLeft(owner);
  assert.ok(isSealed(new Uint8Array((await local.getSaved(id, { sealed: true }))!.bytes)));
  const now = (await local.getSaved(id))!;
  assert.deepEqual([read(now.bytes), now.info.name], ['typed that moment', 'Real name 2.docx']);
});
