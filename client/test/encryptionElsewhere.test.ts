// A document encrypted or decrypted on another device while its copy here has a name the account hasn't got (docs/encrypted-folders.md):
// the copy follows the account's version, and keeps that name in the form that goes with it.

import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { isSealed, isSealedName, sealedNameKeyId, wrappedKeyId } from '@golemdocs/ops';
import { fakeIndexedDB } from './fakeIndexedDB.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB({ serial: true });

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
  if (method === 'GET' && String(input).endsWith('/versions')) return answer([]);
  if (method === 'GET' && /\/api\/documents$/.test(String(input).split('?')[0]!)) {
    return answer([{ id: 'c1', name: inAccount, size: 1, createdAt: 1, updatedAt: accountAt || 9, thumbAt: null, folderId: null, encrypted }]);
  }
  return new Response(file.slice() as BodyInit);
}) as typeof fetch;

const local = await import('../src/storage/local.ts');
const session = await import('../src/encryption/session.ts');
const { sendName } = await import('../src/names.ts');
const { keepSyncedCopy, openFromCloud, readableCopies, uploadToCloud } = await import('../src/library.ts');
const { text: personalKey } = await session.createKey();
after(() => session.lock());

beforeEach(async () => {
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
  session.lock();
  session.knowDocuments([]);
  session.knowFolders([]);
  session.knowOnlyKeys([]);
  await session.unlock(personalKey);
  await session.confirmKeys();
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

test('changed here while decrypted on another device: what it showed of documents that stay encrypted is not sent readable', async () => {
  const { clean } = readableCopies;
  readableCopies.clean = async (_key, _name, bytes) => words(new TextDecoder().decode(bytes).replace('+secret', ''));
  try {
    const key = await session.newKey();
    const copy = await local.saveFromCloud({ name: 'Tax.md', bytes: await session.sealFileWith(key, words('one')), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 5, wrappedKey: key });
    await local.saveSaved({ id: copy.id, name: 'Tax.md', bytes: words('older+secret') });
    await local.keepVersion(copy.id, 'Draft');
    await local.saveSaved({ id: copy.id, name: 'Tax.md', bytes: words('one more+secret') });
    [file, accountAt] = [words('one'), 5];
    await uploadToCloud(copy.id);
    assert.equal(new TextDecoder().decode(puts.at(-1)!.bytes), 'one more');
    assert.equal(new TextDecoder().decode((await local.getSaved(copy.id, { sealed: true }))!.bytes), 'one more');
    const versions = await Promise.all((await local.listVersions(copy.id)).map(async (v) => new TextDecoder().decode((await local.getVersion(copy.id, v.version))!)));
    assert.ok(versions.includes('older') && !versions.some((v) => v.includes('secret')), versions.join());
  } finally {
    readableCopies.clean = clean;
  }
});

test('an ordinary copy goes to the account without what it showed of documents encrypted since, and not at all when that can’t be told', async () => {
  const { toSend } = readableCopies;
  const stale: boolean[] = [];
  try {
    const copy = await local.saveFromCloud({ name: 'Tax.md', bytes: words('one'), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 5 });
    [file, accountAt] = [words('one'), 5];
    readableCopies.toSend = async (_note, bytes, old) => {
      stale.push(old);
      return words(new TextDecoder().decode(await bytes()).replace('+secret', ''));
    };
    await local.saveSaved({ id: copy.id, name: 'Tax.md', bytes: words('two+secret') });
    await uploadToCloud(copy.id);
    assert.equal(new TextDecoder().decode(puts.at(-1)!.bytes), 'two');
    assert.equal(new TextDecoder().decode((await local.getSyncedBase(copy.id))!.bytes), 'two', 'what the next merge starts from');
    assert.deepEqual(stale, [false], 'saved just now: the account is not asked');
    const sentBefore = puts.length;
    readableCopies.toSend = async () => Promise.reject(new Error('can’t be read'));
    await local.saveSaved({ id: copy.id, name: 'Tax.md', bytes: words('three+secret') });
    await assert.rejects(uploadToCloud(copy.id), /can’t be read/);
    assert.equal(puts.length, sentBefore);
    assert.equal(new TextDecoder().decode((await local.getSaved(copy.id))!.bytes), 'three+secret');
  } finally {
    readableCopies.toSend = toSend;
  }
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

/** What a restarted app knows of the keys: those kept with the copies here, and none in memory. */
async function restarted(): Promise<void> {
  session.lock();
  session.knowDocuments([]);
  session.knowOnlyKeys((await local.listSaved()).map((d) => d.wrappedKey));
}

for (const [how, take] of [
  ['the vault’s sync', (cloud: Parameters<typeof openFromCloud>[0] & { updatedAt: number }) => keepSyncedCopy(cloud, file, 'u')],
  ['opening it', (cloud: Parameters<typeof openFromCloud>[0]) => openFromCloud(cloud, 'u')],
] as const) {
  for (const again of [false, true]) {
    test(`with only a new personal key here, the versions kept under the old one still open with it (${how}, ${again ? 'encrypted again' : 'decrypted'})`, async () => {
      const id = await decryptedElsewhere();
      session.lock();
      const { text: newPersonal } = await session.createKey();
      const key = await session.newKey();
      if (again) {
        file = await session.sealFileWith(key, new Uint8Array([4]));
        session.knowDocuments([{ id: 'c1', encrypted: true, wrappedKey: key }]);
      }
      await take({ id: 'c1', name: again ? await session.sealNameWith(key, 'Tax.docx') : 'Tax.docx', updatedAt: 6, ...(again && { wrappedKey: key }) });
      assert.equal((await local.getSavedInfo(id))!.wrappedKey, again ? key : undefined, 'the account’s version was taken');
      await restarted();
      const [version] = await local.listVersions(id);
      assert.ok(version);
      // The new key alone doesn't open it: it says so, rather than giving sealed bytes.
      if (again) assert.ok((await session.unlock(newPersonal)) > 0);
      await assert.rejects(local.getVersion(id, version.version), session.LockedError);
      assert.equal(await session.unlockVersions(newPersonal), 0);
      assert.ok((await session.unlockVersions(personalKey)) > 0, 'the old key is taken');
      assert.deepEqual([...new Uint8Array((await local.getVersion(id, version.version))!)], [1]);
      // It opens versions only: nothing else counts as unlocked with it, and nothing new is encrypted with it.
      assert.equal(session.isUnlocked(), again);
      if (again) {
        const made = await session.newKey();
        session.lock();
        await session.unlock(newPersonal);
        assert.ok(await session.opens(made));
      } else await assert.rejects(session.newKey(), session.LockedError);
      session.lock();
    });
  }
}

test('versions kept under an old personal key are not what the person has encrypted: a new key can still be set up, or used', async () => {
  const id = await decryptedElsewhere();
  session.lock();
  const { text: newPersonal } = await session.createKey();
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 6 }, file, 'u');
  await restarted();
  await assert.rejects(local.getVersion(id, (await local.listVersions(id))[0]!.version), session.LockedError);
  assert.equal(session.hasEncrypted(), false);
  assert.ok((await session.unlock(newPersonal)) > 0);
  assert.ok(await session.confirmKeys());
  session.lock();
});

test('a version kept under an old personal key stays as it is when the document is encrypted or decrypted here', async () => {
  const id = await decryptedElsewhere();
  session.lock();
  await session.createKey();
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 6 }, file, 'u');
  const { encryptDocument, decryptDocument } = await import('../src/encryption/convert.ts');
  const host = { owner: 'u', cloud: false } as never;
  const entry = async () => {
    const info = (await local.getSavedInfo(id))!;
    return { key: id, name: info.name, size: 1, updatedAt: info.updatedAt, local: info, cloud: null, state: 'local', folderId: null, encrypted: info.encrypted } as never;
  };
  await local.releaseToGuest('u'); // only in this browser from here on: no account to convert first
  await encryptDocument(await entry(), host);
  await decryptDocument(await entry(), host);
  await restarted();
  const oldest = (await local.listVersions(id)).at(-1)!;
  await assert.rejects(local.getVersion(id, oldest.version), session.LockedError);
  await session.unlockVersions(personalKey);
  assert.deepEqual([...new Uint8Array((await local.getVersion(id, oldest.version))!)], [1]);
  session.lock();
});

test('an earlier key entered for a version, in the same session, is not taken for the person’s key', async () => {
  const id = await decryptedElsewhere();
  session.lock();
  const { text: newPersonal } = await session.createKey();
  const other = await local.saveSaved({ name: 'Other.docx', bytes: new Uint8Array([3]), wrappedKey: await session.newKey() });
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 6 }, file, 'u');
  session.lock(); // the idle lock: what the page knows of the keys stays
  const [version] = await local.listVersions(id);
  await assert.rejects(local.getVersion(id, version!.version), session.LockedError);
  assert.equal(await session.unlock(personalKey), 0, 'it opens nothing the person has encrypted now');
  assert.ok((await session.unlockVersions(personalKey)) > 0);
  assert.equal(session.currentKey(), null);
  await session.unlock(newPersonal);
  assert.ok(await session.opens((await local.getSavedInfo(other.id))!.wrappedKey));
  const made = await session.newKey();
  session.lock();
  await session.unlock(newPersonal);
  assert.ok(await session.opens(made), 'new things are encrypted with the key the person has now');
  session.lock();
});

test('naming a version kept under an earlier key: the name goes with the document, sealed and opened, though the version can’t be', async () => {
  const id = await decryptedElsewhere();
  session.lock();
  await session.createKey();
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 6 }, file, 'u');
  const { convertLocalVersions } = local;
  const oldest = (await local.listVersions(id)).at(-1)!;
  await local.nameVersion(id, oldest.version, 'Layoffs');
  const key = await session.newKey();
  await local.saveSaved({ id, name: 'Tax.docx', bytes: new Uint8Array([7]), wrappedKey: key });
  await convertLocalVersions(id, async (old, name) => ({ bytes: await session.sealFileWith(key, old), name: name === null ? null : await session.sealNameWith(key, name) }));
  const named = async () => (await local.listVersions(id)).find((v) => v.version === oldest.version)!.name!;
  assert.ok(isSealedName(await named()), 'not left readable in an encrypted document');
  await local.saveSaved({ id, name: 'Tax.docx', bytes: new Uint8Array([7]), decrypt: true });
  await convertLocalVersions(id, async (old, name) => ({ bytes: old, name: name === null ? null : await session.openSealedName(name) }));
  assert.equal(await named(), 'Layoffs');
  await session.unlockVersions(personalKey);
  assert.deepEqual([...new Uint8Array((await local.getVersion(id, oldest.version))!)], [1]);
  session.lock();
});

/** The copy as `encryptDocument` leaves it at the account's version 6, with a version kept, while something older was on its way here. */
async function justEncrypted(id?: string): Promise<{ id: string; key: string }> {
  const key = await session.newKey();
  const copy = await local.saveFromCloud({ ...(id && { id }), name: 'Tax.docx', bytes: new Uint8Array([7]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 6, wrappedKey: key, noVersion: true });
  await local.keepVersion(copy.id, 'Draft');
  return { id: copy.id, key };
}

const assertStillSealed = async (id: string) => {
  const info = (await local.getSavedInfo(id))!;
  assert.equal(info.encrypted, true);
  assert.equal(info.cloudUpdatedAt, 6);
  assert.ok(isSealedName(info.name));
  assert.ok(isSealed(new Uint8Array((await local.getSaved(id, { sealed: true }))!.bytes)));
  session.lock();
  for (const v of await local.listVersions(id)) await assert.rejects(local.getVersion(id, v.version), session.LockedError, 'no version was left readable');
};

test('a readable download that lands after the document was encrypted here is not kept over it', async () => {
  const { id } = await justEncrypted();
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, new Uint8Array([7]), 'u');
  await assertStillSealed(id);
});

test('the write itself refuses an older version over a newer one, for a copy encrypted since it was looked at', async () => {
  const { id } = await justEncrypted();
  const older = { id, name: 'Tax.docx', bytes: new Uint8Array([7]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 5, decrypt: true as const };
  assert.equal(await local.saveFromCloudIfSent(older), null);
  assert.equal(await local.saveFromCloudIfNewer(older), null);
  await assertStillSealed(id);
});

for (const early of [true, false]) {
  test(`opened from an older listing just after it was encrypted here, the encrypted copy is what opens (${early ? 'early' : 'once stored'})`, async () => {
    const { id } = await justEncrypted();
    const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early });
    await opened.stored;
    assert.equal(opened.info.name, 'Tax.docx');
    assert.deepEqual([...new Uint8Array(opened.bytes)], [7]);
    await assertStillSealed(id);
  });
  test(`encrypted here while it was being downloaded to open, the copy stays encrypted (${early ? 'early' : 'once stored'})`, async () => {
    const copy = await local.saveFromCloud({ name: 'Tax.docx', bytes: new Uint8Array([6]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 4 });
    const answered = globalThis.fetch;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const response = await answered(...args);
      await justEncrypted(copy.id);
      return response;
    }) as typeof fetch;
    try {
      const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early });
      await opened.stored;
      assert.deepEqual([...new Uint8Array(opened.bytes)], [7]);
    } finally {
      globalThis.fetch = answered;
    }
    await assertStillSealed(copy.id);
  });
}

test('renamed again while an encrypted copy is being made an ordinary one, the last name is the one that stays', async () => {
  // At every point of the work: before it, in the middle, and after.
  for (let turns = 0; turns < 80; turns += 2) {
    const id = await decryptedElsewhere();
    accountAt = 5;
    const sending = uploadToCloud(id, false, { merge: async () => null } as never).catch(() => undefined);
    for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
    await local.setSavedName(id, 'Taxes final.docx', { unsent: true });
    await sending;
    const info = (await local.getSavedInfo(id))!;
    assert.equal(await session.openSealedName(info.name), 'Taxes final.docx', `after ${turns} turns`);
    assert.equal(isSealedName(info.name), !!info.encrypted, `after ${turns} turns`);
    await local.deleteSaved(id);
  }
});

test('renamed again while a readable copy is being encrypted, the last name is the one that stays', async () => {
  for (let turns = 0; turns < 80; turns += 2) {
    const { id } = await encryptedElsewhere();
    const sending = uploadToCloud(id).catch(() => undefined);
    for (let i = 0; i < turns; i++) await new Promise((resolve) => setImmediate(resolve));
    await local.setSavedName(id, 'Final plan.docx', { unsent: true });
    await sending;
    const info = (await local.getSavedInfo(id))!;
    const name = await session.openSealedName(info.name);
    // (Sent before the rename, it is a conflicted copy; renamed after that, it has the name given.)
    assert.ok(name.startsWith('Final plan'), `after ${turns} turns: ${name}`);
    assert.equal(isSealedName(info.name), !!info.encrypted, `after ${turns} turns`);
    await local.deleteSaved(id);
  }
});

for (const early of [true, false]) {
  test(`only in the account when it was opened, and encrypted here while it was downloaded: one copy, sealed (${early ? 'early' : 'once stored'})`, async () => {
    const answered = globalThis.fetch;
    let made: string | undefined;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const response = await answered(...args);
      made ??= (await justEncrypted()).id;
      return response;
    }) as typeof fetch;
    try {
      const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early });
      await opened.stored;
      assert.deepEqual([...new Uint8Array(opened.bytes)], [7]);
    } finally {
      globalThis.fetch = answered;
    }
    assert.deepEqual((await local.listSaved()).map((d) => d.id), [made]);
    await assertStillSealed(made!);
  });
  test(`changed here while it was being downloaded, the change is what opens, and stays (${early ? 'early' : 'once stored'})`, async () => {
    const copy = await local.saveFromCloud({ name: 'Tax.docx', bytes: new Uint8Array([1]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 4 });
    const answered = globalThis.fetch;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const response = await answered(...args);
      await local.saveSaved({ id: copy.id, name: 'Tax.docx', bytes: new Uint8Array([9]) });
      return response;
    }) as typeof fetch;
    try {
      const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early });
      await opened.stored;
      assert.deepEqual([opened.usedBrowserCopy, ...new Uint8Array(opened.bytes)], [true, 9]);
    } finally {
      globalThis.fetch = answered;
    }
    assert.deepEqual([...new Uint8Array((await local.getSaved(copy.id))!.bytes)], [9]);
  });
}

for (const [what, kept] of [['a newer version', false], ['the encrypted one', true]] as const)
  test(`already on screen when ${what} lands in the copy: the copy is what is on screen, so the next save meets the newer one in the account`, async () => {
    const copy = await local.saveFromCloud({ name: 'Tax.docx', bytes: new Uint8Array([4]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 4 });
    file = new Uint8Array(3 << 20).fill(7); // big: stored in pieces, which are hashed first: held there until the other is written
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let written!: () => void;
    const other = new Promise<void>((resolve) => (written = resolve));
    crypto.subtle.digest = (algorithm, data) => other.then(() => digest(algorithm, data));
    try {
      const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early: true });
      assert.equal(opened.bytes.byteLength, file.length);
      if (kept) await justEncrypted(copy.id);
      else await local.saveFromCloud({ id: copy.id, name: 'Tax.docx', bytes: new Uint8Array([6]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 6 });
      written();
      await opened.stored;
    } finally {
      crypto.subtle.digest = digest;
    }
    const saved = (await local.getSaved(copy.id))!;
    assert.deepEqual([saved.info.cloudUpdatedAt, saved.bytes.byteLength, new Uint8Array(saved.bytes)[0]], [5, file.length, 7]);
    assert.equal(!!saved.info.encrypted, kept);
    assert.equal(isSealed(new Uint8Array((await local.getSaved(copy.id, { sealed: true }))!.bytes)), kept, 'never readable over a sealed one');
  });

/** Two documents of the account with one item key, as one made from a version of the other has: c1, whose copy here is under an earlier personal key, and c2, not here. */
async function sharedKey(): Promise<{ id: string; key: string }> {
  const id = await decryptedElsewhere();
  const key = (await local.getSavedInfo(id))!.wrappedKey!;
  session.knowDocuments([
    { id: 'c1', encrypted: true, wrappedKey: key },
    { id: 'c2', encrypted: true, wrappedKey: key },
  ]);
  session.lock();
  await session.createKey();
  await keepSyncedCopy({ id: 'c1', name: 'Tax.docx', updatedAt: 6 }, file, 'u');
  session.lock();
  const [version] = await local.listVersions(id);
  await assert.rejects(local.getVersion(id, version!.version), session.LockedError);
  assert.ok((await session.unlockVersions(personalKey)) > 0);
  assert.ok(await local.getVersion(id, version!.version));
  return { id, key };
}

test('a version read with an earlier key: another document with the same item key still opens, sealed here, and unlocks with that key', async () => {
  const { key } = await sharedKey();
  assert.ok(session.hasEncrypted());
  assert.ok((await session.unlock(personalKey)) > 0, 'the right key, though a version was opened with it');
  file = await session.sealFileWith(key, new Uint8Array([3]));
  const opened = await openFromCloud({ id: 'c2', name: await session.sealNameWith(key, 'Other.docx'), updatedAt: 2 }, 'u', { early: true });
  assert.deepEqual([...new Uint8Array(opened.bytes)], [3]);
  assert.equal((await local.getSavedInfo(opened.info.id))!.encrypted, true);
});

for (const early of [true, false])
  test(`encrypted here while a version not known by its date was being downloaded, the copy stays encrypted (${early ? 'early' : 'once stored'})`, async () => {
    const copy = await local.saveFromCloud({ name: 'Tax.docx', bytes: new Uint8Array([6]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 4 });
    const answered = globalThis.fetch;
    globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
      const response = await answered(...args);
      await justEncrypted(copy.id);
      return response;
    }) as typeof fetch;
    try {
      const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx' }, 'u', { early });
      await opened.stored;
      assert.deepEqual([...new Uint8Array(opened.bytes)], [7]);
    } finally {
      globalThis.fetch = answered;
    }
    await assertStillSealed(copy.id);
  });

test('a change saved here while an older version is on screen and being stored is kept, as a version', async () => {
  const copy = await local.saveFromCloud({ name: 'Tax.docx', bytes: new Uint8Array([4]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 4 });
  file = new Uint8Array(3 << 20).fill(7);
  const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early: true });
  await local.saveFromCloud({ id: copy.id, name: 'Tax.docx', bytes: new Uint8Array([6]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 6 });
  await local.saveSaved({ id: copy.id, name: 'Tax.docx', bytes: new Uint8Array([9]) });
  await opened.stored;
  const all = [...(await local.listVersions(copy.id)).map((v) => local.getVersion(copy.id, v.version)), local.getSaved(copy.id).then((s) => s!.bytes)];
  assert.ok((await Promise.all(all)).some((b) => b!.byteLength === 1 && new Uint8Array(b!)[0] === 9));
});

test('become a conflicted copy while an older version is on screen and being stored: it is stored all the same, and the conflicted copy kept as a version', async () => {
  const copy = await local.saveFromCloud({ name: 'Tax.docx', bytes: new Uint8Array([4]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 4 });
  file = new Uint8Array(3 << 20).map((_, i) => (i * 7919) >> 3); // no two chunks alike, so it takes a while to store
  // Its write is held until the newer version is in the copy, so it is refused; the one after that (the same pieces again) until the copy is the conflicted one.
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const seen = new Set<string>();
  const gate = () => {
    let open!: () => void;
    return { passed: new Promise<void>((resolve) => (open = resolve)), open };
  };
  const [first, again, second] = [gate(), gate(), gate()];
  crypto.subtle.digest = async (algorithm, data) => {
    const bytes = data as Uint8Array;
    const piece = `${bytes.length} ${bytes.subarray(0, 16).join()}`;
    if (seen.has(piece)) {
      again.open();
      await second.passed;
    } else {
      seen.add(piece);
      await first.passed;
    }
    return digest(algorithm, data);
  };
  try {
    const opened = await openFromCloud({ id: 'c1', name: 'Tax.docx', updatedAt: 5 }, 'u', { early: true });
    const newer = await local.saveFromCloud({ id: copy.id, name: 'Tax.docx', bytes: new Uint8Array([6]), owner: 'u', cloudId: 'c1', cloudUpdatedAt: 6 });
    first.open();
    await again.passed;
    await local.markSynced(copy.id, { cloudId: 'c9', syncedAt: newer.updatedAt, cloudUpdatedAt: 8, name: 'Tax (conflicted copy).docx' });
    second.open();
    const timer = new Promise<never>((_, reject) => setTimeout(() => reject(new Error('never stored')), 5000).unref());
    const stored = (await Promise.race([opened.stored!, timer]).catch(async (e) => {
      await local.deleteSaved(copy.id); // lets one that keeps trying end
      throw e;
    }))!;
    assert.deepEqual([stored.cloudId, stored.cloudUpdatedAt], ['c1', 5]);
  } finally {
    crypto.subtle.digest = digest;
  }
  const kept = await Promise.all((await local.listVersions(copy.id)).map((v) => local.getVersion(copy.id, v.version)));
  assert.ok(kept.some((b) => b!.byteLength === 1 && new Uint8Array(b!)[0] === 6));
});
