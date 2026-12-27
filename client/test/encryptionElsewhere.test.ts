// A document encrypted or decrypted on another device while its copy here has a name the account hasn't got (docs/encrypted-folders.md):
// the copy follows the account's version, and keeps that name in the form that goes with it.

import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { isSealed, isSealedName, sealedNameKeyId, wrappedKeyId } from '@golemdocs/ops';
import { fakeIndexedDB } from './fakeIndexedDB.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB();

/** The account's document c1: whether it is encrypted, its file, and its name. */
let encrypted = false;
let file: Uint8Array = new Uint8Array([7]);
let inAccount = 'Tax.docx';
/** When the account's document was last saved: a PUT on top of another version is refused. 0: every PUT goes in. */
let accountAt = 0;
let sent: string[] = [];
let puts: { name: string | null; bytes: Uint8Array }[] = [];
const answer = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  const method = init?.method ?? 'GET';
  const described = () => answer({ id: 'c1', name: inAccount, size: 1, createdAt: 1, updatedAt: 9, thumbAt: null, folderId: null });
  if (method === 'PATCH') {
    const { name } = JSON.parse(init!.body as string) as { name: string };
    sent.push(name);
    // As the server answers (documents.ts, sealed.ts).
    if (encrypted !== isSealedName(name)) return encrypted ? answer({ error: 'x', code: 'not-sealed' }, 400) : answer({ error: 'x', code: 'sealed' }, 409);
    inAccount = name;
    return described();
  }
  if (method === 'PUT') {
    const base = new URL(String(input), 'http://x').searchParams.get('base');
    if (accountAt && base !== String(accountAt)) return answer({ error: 'x', code: 'conflict' }, 409);
    puts.push({ name: new URL(String(input), 'http://x').searchParams.get('name'), bytes: new Uint8Array(init!.body as Uint8Array) });
    return described();
  }
  if (method === 'GET' && /\/api\/documents$/.test(String(input).split('?')[0]!)) {
    return answer([{ id: 'c1', name: inAccount, size: 1, createdAt: 1, updatedAt: accountAt || 9, thumbAt: null, folderId: null, encrypted }]);
  }
  return new Response(file.slice() as BodyInit);
}) as typeof fetch;

const local = await import('../src/storage/local.ts');
const session = await import('../src/encryption/session.ts');
const { sendName } = await import('../src/names.ts');
const { keepSyncedCopy, openFromCloud, uploadToCloud } = await import('../src/library.ts');
const { text: personalKey } = await session.createKey();
after(() => session.lock());

beforeEach(async () => {
  await session.unlock(personalKey);
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
  session.knowDocuments([]);
  session.knowFolders([]);
  accountAt = 0;
  [encrypted, file, inAccount, sent, puts] = [false, new Uint8Array([7]), 'Tax.docx', [], []];
});

/** An encrypted copy here, in step with the account, then renamed while the account can't be reached; then decrypted on another device. */
async function decryptedElsewhere(): Promise<string> {
  const key = await session.newKey();
  const copy = await local.saveFromCloud({ name: 'Tax.docx', bytes: new Uint8Array([1]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 1, wrappedKey: key });
  session.knowDocuments([{ id: 'c1', encrypted: true, wrappedKey: key }]);
  await local.keepVersion(copy.id, 'Draft');
  await local.setSavedName(copy.id, 'Taxes 2026.docx', { unsent: true });
  assert.ok(isSealedName((await local.getSavedInfo(copy.id))!.name));
  return copy.id;
}

for (const early of [true, false]) {
  test(`decrypted on another device, a name given here meanwhile stays, readable (${early ? 'opened as it arrives' : 'opened once stored'})`, async () => {
    const id = await decryptedElsewhere();
    const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early });
    await opened.stored;
    assert.equal(opened.info.name, 'Taxes 2026.docx');
    const stored = (await local.getSavedInfo(id))!;
    assert.equal(stored.name, 'Taxes 2026.docx');
    assert.equal(stored.encrypted, undefined, 'an ordinary document, as in the account');
    assert.equal(stored.nameUnsent, true, 'still to be sent');
    assert.deepEqual([...new Uint8Array((await local.getSaved(id))!.bytes)], [7]);
    // Changed next, it goes to the account readable, file and name.
    await local.saveSaved({ id, name: stored.name, bytes: new Uint8Array([8]) });
    await uploadToCloud(id);
    assert.equal(puts.at(-1)!.name, 'Taxes 2026.docx');
    assert.equal(isSealed(puts.at(-1)!.bytes), false);
    // The versions kept here open without a key, too.
    session.lock();
    const draft = (await local.listVersions(id)).find((v) => v.name === 'Draft');
    assert.ok(draft);
    assert.deepEqual([...new Uint8Array((await local.getVersion(id, draft.version))!)], [1]);
  });
}

test('a name sent before this page hears the document was decrypted reaches the account readable', async () => {
  const id = await decryptedElsewhere();
  await sendName(id, 'c1', () => {});
  assert.equal(sent.length, 2);
  assert.equal(inAccount, 'Taxes 2026.docx');
  assert.equal((await local.getSavedInfo(id))!.nameUnsent, undefined);
});

test('decrypted on another device while locked here: the copy waits, with its name and versions, until it is unlocked', async () => {
  const id = await decryptedElsewhere();
  const before = await local.getSavedInfo(id);
  session.lock();
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, new Uint8Array([7]), 'u');
  await assert.rejects(openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early: true }), session.LockedError);
  assert.deepEqual(await local.getSavedInfo(id), before);
  await session.unlock(personalKey);
  const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early: true });
  await opened.stored;
  assert.equal((await local.getSavedInfo(id))!.name, 'Taxes 2026.docx');
  assert.ok((await local.listVersions(id)).some((v) => v.name === 'Draft'));
});

test('moved out of its encrypted folder and decrypted on another device: the copy leaves that folder, and its changes can be sent', async () => {
  const id = await decryptedElsewhere();
  session.knowFolders([{ id: 'taxes', parentId: null, encrypted: true, wrappedKey: await session.newKey() } as never]);
  await local.setSavedFolder(id, 'taxes');
  await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u');
  assert.equal((await local.getSavedInfo(id))!.folderId, undefined);
  await local.saveSaved({ id, name: 'Taxes 2026.docx', bytes: new Uint8Array([8]) });
  await uploadToCloud(id);
  assert.equal(isSealed(puts.at(-1)!.bytes), false);
});

test('the vault’s sync makes the copy an ordinary one too', async () => {
  const id = await decryptedElsewhere();
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, new Uint8Array([7]), 'u');
  const stored = (await local.getSavedInfo(id))!;
  assert.deepEqual([stored.name, stored.nameUnsent, stored.encrypted], ['Taxes 2026.docx', true, undefined]);
});

test('encrypted on another device, a name given here meanwhile stays, and is not left readable', async () => {
  const copy = await local.saveFromCloud({ name: 'Plan.docx', bytes: new Uint8Array([1]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 1 });
  await local.keepVersion(copy.id, 'Draft');
  await local.setSavedName(copy.id, 'Secret plan.docx', { unsent: true });
  const key = await session.newKey();
  encrypted = true;
  file = await session.sealFileWith(key, new Uint8Array([4, 5]));
  const opened = await openFromCloud({ id: 'c1', name: await session.sealNameWith(key, 'Plan.docx'), updatedAt: 5, wrappedKey: key }, 'u');
  assert.equal(opened.info.name, 'Secret plan.docx');
  const stored = (await local.getSavedInfo(copy.id))!;
  assert.ok(isSealedName(stored.name));
  assert.equal(stored.nameUnsent, true);
  const versions = await local.listVersions(copy.id);
  assert.ok(versions.length && versions.every((v) => v.name === null || isSealedName(v.name)), 'nor are the versions kept here');
  assert.deepEqual([...new Uint8Array((await local.getVersion(copy.id, versions.at(-1)!.version))!)], [1]);
  session.knowDocuments([{ id: 'c1', encrypted: true, wrappedKey: key }]);
  await sendName(copy.id, 'c1', () => {});
  assert.equal(await session.openSealedName(inAccount), 'Secret plan.docx');
});

test('decrypted and encrypted again on another device, a name given here goes under the new key', async () => {
  const id = await decryptedElsewhere();
  const key = await session.newKey();
  file = await session.sealFileWith(key, new Uint8Array([4]));
  await openFromCloud({ id: 'c1', name: await session.sealNameWith(key, 'Tax.docx'), updatedAt: 6, wrappedKey: key }, 'u');
  const stored = (await local.getSavedInfo(id))!;
  assert.equal(stored.name, await session.sealNameWith(key, stored.name), 'sealed with that key: left as it is');
  assert.equal(await session.openSealedName(stored.name), 'Taxes 2026.docx');
  await versionsSealed(id);
  assert.ok((await local.listVersions(id)).every((v) => v.name === null || sealedNameKeyId(v.name) === wrappedKeyId(key)), 'under the key that is kept');
});

const { WordDocument, paragraphsIn, paragraphText } = await import('@golemdocs/docx');
/** A .docx with one paragraph per text. */
async function docx(...texts: string[]): Promise<Uint8Array> {
  const doc = await WordDocument.create();
  doc.body = texts.map((text) => ({ kind: 'paragraph' as const, properties: {}, attrs: {}, children: [{ kind: 'run' as const, properties: {}, attrs: {}, content: [{ kind: 'text' as const, text }] }] }));
  return doc.write();
}
const words = (t: string) => new TextEncoder().encode(t);

for (const [kind, before, mine, theirs, check] of [
  ['a Word document changed there too', await docx('One.', 'Two.'), await docx('One.', 'Two, here.'), await docx('One, there.', 'Two.'), async (sentBytes: Uint8Array) => assert.deepEqual(paragraphsIn((await WordDocument.read(sentBytes)).body).map(paragraphText), ['One, there.', 'Two, here.'])],
  ['a text file only decrypted there', words('one'), words('one, here'), words('one'), async (sentBytes: Uint8Array) => assert.equal(new TextDecoder().decode(sentBytes), 'one, here')],
] as const)
  test(`changed and renamed here while decrypted on another device, ${kind}: one document has it all, not a scrambled copy beside it`, async () => {
    const ext = kind.startsWith('a Word') ? 'docx' : 'md';
    const key = await session.newKey();
    const copy = await local.saveFromCloud({ name: `Tax.${ext}`, bytes: await session.sealFileWith(key, before), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 1, wrappedKey: key });
    session.knowDocuments([{ id: 'c1', encrypted: true, wrappedKey: key }]);
    await local.saveSaved({ id: copy.id, name: `Taxes 2026.${ext}`, bytes: mine });
    assert.ok(isSealed(new Uint8Array((await local.getSyncedBase(copy.id))!.bytes)), 'what it was based on is kept, sealed');
    [file, accountAt, inAccount] = [theirs, 5, `Tax.${ext}`];
    session.lock();
    await assert.rejects(uploadToCloud(copy.id), session.LockedError);
    assert.equal((await local.getSavedInfo(copy.id))!.encrypted, true, 'while locked it waits, as it is');
    await session.unlock(personalKey);
    const { conflictCopy, merged } = await uploadToCloud(copy.id);
    assert.deepEqual([conflictCopy, merged], [false, true]);
    assert.equal(puts.at(-1)!.name, `Taxes 2026.${ext}`);
    await check(puts.at(-1)!.bytes);
    const stored = (await local.getSavedInfo(copy.id))!;
    assert.deepEqual([stored.name, stored.encrypted], [`Taxes 2026.${ext}`, undefined]);
  });

/** A readable copy here in step with the account, with a version, renamed while the account can't be reached; then encrypted on another device. */
async function encryptedElsewhere(): Promise<{ id: string; key: string }> {
  const copy = await local.saveFromCloud({ name: 'Plan.docx', bytes: new Uint8Array([1]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 1 });
  await local.keepVersion(copy.id, 'Draft');
  await local.setSavedName(copy.id, 'Secret plan.docx', { unsent: true });
  const key = await session.newKey();
  [encrypted, file, accountAt] = [true, await session.sealFileWith(key, new Uint8Array([2])), 5];
  return { id: copy.id, key };
}
/** The versions kept here, by name and bytes as stored, are all sealed; and open with the key. */
async function versionsSealed(id: string) {
  const versions = await local.listVersions(id);
  assert.ok(versions.length);
  const names = await Promise.all(versions.map((v) => (v.name === null ? null : session.openSealedName(v.name))));
  session.lock();
  for (const v of versions) await assert.rejects(local.getVersion(id, v.version), session.LockedError);
  await session.unlock(personalKey);
  assert.ok(names.includes('Draft'));
}

test('encrypted on another device while locked here: the copy waits, with its name, until it is unlocked, and its versions are sealed then', async () => {
  const { id, key } = await encryptedElsewhere();
  const cloud = { id: 'c1', name: await session.sealNameWith(key, 'Plan.docx'), updatedAt: 5, wrappedKey: key };
  const before = await local.getSavedInfo(id);
  session.lock();
  await assert.rejects(openFromCloud(cloud, 'u', { early: true }), session.LockedError);
  assert.deepEqual(await local.getSavedInfo(id), before);
  await session.unlock(personalKey);
  assert.equal((await openFromCloud(cloud, 'u', { early: true })).info.name, 'Secret plan.docx');
  await versionsSealed(id);
});

test('changed here while it was encrypted on another device: the copy kept beside it has its versions sealed too', async () => {
  const { id } = await encryptedElsewhere();
  await local.saveSaved({ id, name: 'Secret plan.docx', bytes: new Uint8Array([3]) });
  await uploadToCloud(id).catch(() => undefined); // (this account makes no second document)
  assert.equal((await local.getSavedInfo(id))!.encrypted, true);
  await versionsSealed(id);
});

test('a copy still sealed with the account’s latest version, now decrypted, sends its next change readable', async () => {
  // As an earlier version of the app left it: it sealed the decrypted file it had downloaded.
  const key = await session.newKey();
  const copy = await local.saveFromCloud({ name: 'Tax.md', bytes: await session.sealFileWith(key, words('one')), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 5, wrappedKey: key });
  await local.saveSaved({ id: copy.id, name: 'Tax.md', bytes: words('one more') });
  [file, accountAt] = [words('one'), 5];
  await uploadToCloud(copy.id);
  assert.deepEqual([puts.at(-1)!.name, new TextDecoder().decode(puts.at(-1)!.bytes)], ['Tax.md', 'one more']);
});

test('decrypted elsewhere since the list was read: the sealed name it was listed with is opened', async () => {
  const id = await decryptedElsewhere();
  const key = (await local.getSavedInfo(id))!.wrappedKey!;
  const info = (await local.getSavedInfo(id))!;
  await local.markSynced(id, { cloudId: 'c1', syncedAt: info.updatedAt, cloudUpdatedAt: 1, sentName: info.name });
  const opened = await openFromCloud({ id: 'c1', name: await session.sealNameWith(key, 'Tax.docx'), updatedAt: 5 }, 'u', { early: true });
  await opened.stored;
  assert.equal(opened.info.name, 'Tax.docx');
  assert.equal((await local.getSavedInfo(id))!.name, 'Tax.docx');
});

for (const again of [true, false])
  test(`a copy under a personal key no longer used doesn’t keep the account’s version from opening (${again ? 'encrypted again with the new one' : 'decrypted'})`, async () => {
    const id = await decryptedElsewhere();
    session.lock();
    const { text: newPersonal } = await session.createKey();
    await session.unlock(newPersonal);
    const key = await session.newKey();
    if (again) file = await session.sealFileWith(key, new Uint8Array([4]));
    const cloud = { id: 'c1', name: again ? await session.sealNameWith(key, 'Tax.docx') : 'Tax.docx', updatedAt: 6, ...(again && { wrappedKey: key }) };
    const opened = await openFromCloud(cloud, 'u', { early: true });
    await opened.stored;
    assert.equal(opened.info.name, 'Tax.docx');
    assert.deepEqual([...new Uint8Array((await local.getSaved(id))!.bytes)], [again ? 4 : 7]);
    session.lock();
  });
