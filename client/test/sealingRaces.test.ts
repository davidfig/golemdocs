// A document turned from readable to sealed, or back, or given another key, while a save of it is on its way (docs/encrypted-folders.md):
// whichever is written last, the copy is whole in one form. Each race is run at many offsets, since only a few of them ever went wrong.

import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { after, before, test } from 'node:test';
import { isSealed, isSealedName } from '@golemdocs/ops';
import { fakeIndexedDB } from './fakeIndexedDB.ts';

/** Work whose `at`th reading transaction gets its answers only once something else has been done from start to end (`during`). */
interface Hold {
  at: number;
  count: number;
  reached: () => void;
  until: Promise<unknown>;
}
const holding = new AsyncLocalStorage<Hold>();
type Request = { result?: unknown; onsuccess?: () => void };
type Db = { transaction(names: string | string[], mode?: string): { objectStore(name: string): Record<string, (...given: unknown[]) => Request> } };

const fake = fakeIndexedDB({ serial: true }) as { open(name: string): { result: Db } };
const open = fake.open.bind(fake);
fake.open = (name) => {
  const opening = open(name);
  const db = opening.result;
  const transaction = db.transaction.bind(db);
  db.transaction = (names, mode) => {
    const tx = transaction(names, mode);
    const hold = holding.getStore();
    if (!hold || mode === 'readwrite' || ++hold.count !== hold.at) return tx;
    return {
      objectStore(name) {
        const store = tx.objectStore(name);
        const held = (call: string) => (...given: unknown[]) => {
          const asked = store[call]!(...given);
          const answer: Request = {};
          asked.onsuccess = () => {
            answer.result = asked.result;
            hold.reached();
            void hold.until.then(() => answer.onsuccess?.());
          };
          return answer;
        };
        return { get: held('get'), getAll: held('getAll'), getAllKeys: held('getAllKeys') };
      },
    };
  };
  return opening;
};

/** Does `work`, and all of `other` just after `work`'s `at`th read. False when `work` reads less often than that. */
async function during(work: () => Promise<unknown>, at: number, other: () => Promise<unknown>): Promise<boolean> {
  let release!: () => void;
  let was = false;
  let reached!: () => void;
  const there = new Promise<void>((resolve) => (reached = resolve));
  const until = new Promise<void>((resolve) => (release = resolve));
  const working = holding.run({ at, count: 0, reached: () => ((was = true), reached()), until }, work);
  await Promise.race([there, working]);
  if (was) await other();
  release();
  await working;
  return was;
}

(globalThis as { indexedDB: unknown }).indexedDB = fake;
const local = await import('../src/storage/local.ts');
const session = await import('../src/encryption/session.ts');
const { sealAllLeft, sealLeft } = await import('../src/library.ts');

const text = (s: string) => new TextEncoder().encode(s);
const read = (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);
const BIG = Array.from({ length: 1_200_000 }, (_, i) => String.fromCharCode(65 + ((i * 7919 + (i >> 9)) % 23))).join('');

let personalKey = '';
before(async () => {
  personalKey = (await session.createKey()).text;
  await session.confirmKeys();
});
after(() => session.lock()); // (its idle timer would keep the process going)

/** What is wrong with a copy as it is stored, versions and all: null when it is whole, in one form, and reads as `want`. */
async function wrong(id: string, want: string): Promise<string | null> {
  const stored = (await local.getSaved(id, { sealed: true }))!;
  const { encrypted = false, wrappedKey, name } = stored.info;
  const sealed = isSealed(new Uint8Array(stored.bytes));
  if (encrypted !== sealed || encrypted !== isSealedName(name) || encrypted !== !!wrappedKey) return `marked ${encrypted ? 'encrypted' : 'ordinary'}: file ${sealed ? 'sealed' : 'readable'}, name ${isSealedName(name) ? 'sealed' : 'readable'}`;
  const opened = await local.getSaved(id).catch((e: Error) => e);
  if (opened instanceof Error) return `can't be opened: ${opened.name}`;
  if (read(opened!.bytes) !== want || opened!.info.name !== 'Plan.txt') return `reads as something else`;
  if (encrypted && (await local.getUndo(stored.info))) return 'readable undo steps beside a sealed copy';
  return null;
}

/** The turns a document can take. Each reads the copy and writes it in the other form, again if it was saved meanwhile, as the app does. */
const turns = {
  /** Sealed as it is, encrypted on another device (`sealLeft`). */
  async seal(id: string) {
    for (;;) {
      const saved = (await local.getSaved(id, { sealed: true }))!;
      if (saved.info.encrypted || (await local.sealSaved(saved.info, saved.bytes))) return;
    }
  },
  /** Encrypted with a key of its own (`keepEncrypted`, which the app has always done so). */
  async encrypt(id: string) {
    const wrappedKey = await session.newKey();
    for (;;) {
      const saved = (await local.getSaved(id))!;
      if (saved.info.encrypted || (await local.saveSavedOver({ id, name: saved.info.name, bytes: new Uint8Array(saved.bytes), wrappedKey }, saved.info))) return;
    }
  },
  async decrypt(id: string) {
    for (;;) {
      const stored = (await local.getSavedInfo(id))!;
      const saved = (await local.getSaved(id))!;
      if (!saved.info.encrypted || (await local.decryptSaved(id, { updatedAt: saved.info.updatedAt, name: stored.name }, { name: saved.info.name, bytes: new Uint8Array(saved.bytes) }))) return;
    }
  },
  /** Encrypted again with another key. */
  async rekey(id: string) {
    const wrappedKey = await session.newKey();
    for (;;) {
      const stored = (await local.getSavedInfo(id))!;
      const saved = (await local.getSaved(id))!;
      if (await local.saveSavedOver({ id, name: saved.info.name, bytes: new Uint8Array(saved.bytes), wrappedKey }, { updatedAt: saved.info.updatedAt, name: stored.name })) return wrappedKey;
    }
  },
};
const FORM = { seal: true, encrypt: true, decrypt: false, rekey: true };

async function start(turn: keyof typeof turns, body: string): Promise<string> {
  const sealedNow = turn === 'decrypt' || turn === 'rekey';
  const { id } = await local.saveSaved({ name: 'Plan.txt', bytes: text(body), ...(sealedNow && { wrappedKey: await session.newKey() }) });
  if (turn === 'seal') {
    await local.markSynced(id, { cloudId: `c-${id}`, syncedAt: 0 });
    await local.noteEncrypted((await local.getSavedInfo(id))!, await session.newKey());
  }
  return id;
}

/** `n` turns of the event loop: finer than a timer, and the same number of steps every time. */
const steps = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** Every offset at which the race went wrong, and how. */
async function race(turn: keyof typeof turns, body: string, offsets: number): Promise<string[]> {
  const bad: string[] = [];
  for (const saveFirst of [false, true]) {
    for (let d = 0; d < offsets; d++) {
      const id = await start(turn, body);
      const typed = `typed ${d} ${body}`;
      const save = () => local.saveSaved({ id, name: 'Plan.txt', bytes: text(typed), undo: '{"steps":1}' });
      const first = saveFirst ? save() : turns[turn](id);
      await steps(d);
      const [a, b] = await Promise.all([first, saveFirst ? turns[turn](id) : save()]);
      const now = (await local.getSavedInfo(id))!;
      const rekeyed = saveFirst ? b : a;
      const problem = (await wrong(id, typed)) ?? (!!now.encrypted !== FORM[turn] || (turn === 'rekey' && now.wrappedKey !== rekeyed) ? 'back in the form it was in' : null);
      if (problem) bad.push(`${saveFirst ? 'save first' : `${turn} first`}, ${d}: ${problem}`);
      await local.deleteSaved(id);
    }
  }
  return bad;
}

for (const turn of ['seal', 'encrypt', 'decrypt', 'rekey'] as const) {
  for (const [held, body] of [['a line', 'a line'], ['chunks', BIG]] as const) {
    test(`${turn}, wholly within a save, and the other way round (${held})`, async () => {
      const bad: string[] = [];
      let tried = 0;
      for (const saveOutside of [true, false]) {
        for (let at = 1; ; at++) {
          const id = await start(turn, body);
          const typed = `typed ${at} ${body}`;
          let key: string | void;
          const save = () => local.saveSaved({ id, name: 'Plan.txt', bytes: text(typed), undo: '{"steps":1}' });
          const turning = async () => void (key = await turns[turn](id));
          const reached = await (saveOutside ? during(save, at, turning) : during(turning, at, save));
          const now = (await local.getSavedInfo(id))!;
          const problem = (await wrong(id, typed)) ?? (!!now.encrypted !== FORM[turn] || (turn === 'rekey' && now.wrappedKey !== key!) ? 'back in the form it was in' : null);
          if (reached) tried++;
          if (reached && problem) bad.push(`${saveOutside ? `${turn} within a save` : `a save within ${turn}`}, after read ${at}: ${problem}`);
          await local.deleteSaved(id);
          if (!reached) break;
        }
      }
      if (process.env.RACES) console.log(`${turn} (${held}), step by step: ${bad.length} of ${tried} wrong`, bad);
      assert.ok(tried > 2);
      assert.deepEqual(bad, []);
    });
  }
  test(`a save while the copy is turned (${turn}) leaves it whole, with what was typed, at any moment`, async () => {
    const bad = await race(turn, 'a line', 60);
    if (process.env.RACES) console.log(`${turn}: ${bad.length} of 120 wrong`, bad.slice(0, 3));
    assert.deepEqual(bad, []);
  });
  test(`the same for a document kept as chunks (${turn})`, async () => {
    const bad = await race(turn, BIG, 12);
    if (process.env.RACES) console.log(`${turn}, chunked: ${bad.length} of 24 wrong`, bad.slice(0, 3));
    assert.deepEqual(bad, []);
  });
}

const keeping: Record<string, (id: string, version: number) => Promise<unknown>> = {
  'the version a save replaces': (id) => local.saveSaved({ id, name: 'Plan.txt', bytes: text('typed') }),
  'a version kept with a name': (id) => local.keepVersion(id, 'Final draft'),
  'a version added': (id) => local.addVersion(id, text('something'), 'Final draft'),
  'a name given to a version': (id, version) => local.nameVersion(id, version, 'Final draft'),
};
for (const [what, keep] of Object.entries(keeping)) {
  test(`${what}, while the copy is sealed with its versions, is not left readable`, async () => {
    const bad: string[] = [];
    let kept = 0;
    for (let at = 1; ; at++) {
      const id = await start('seal', 'a line');
      // (An older one, for the name, but not when a save is to keep the copy as it is.)
      const version = keep === keeping['the version a save replaces'] ? 0 : (await local.addVersion(id, text('older')))!.version;
      const reached = await during(() => keep(id, version), at, () => sealLeft(id));
      if (reached) assert.ok((await local.getSavedInfo(id))!.encrypted);
      else await sealLeft(id);
      const versions = await local.listVersions(id);
      kept += versions.length;
      const copy = (await local.getSavedInfo(id))!;
      for (const v of versions) {
        const opened = (await local.getVersion(id, v.version))!;
        // (A sealed file is longer than what it holds.)
        if (v.size === opened.byteLength || (v.name !== null && !isSealedName(v.name))) bad.push(`after read ${at}: ${v.size === opened.byteLength ? 'readable file' : 'readable name'}`);
      }
      assert.ok(copy.encrypted && !copy.encryptedThere);
      await local.deleteSaved(id);
      if (!reached) break;
    }
    assert.ok(kept > 0);
    assert.deepEqual(bad, []);
  });
}

// --- Encrypt and Decrypt themselves (convert.ts): the account first, for seconds, then the copy here ---

/** The account's document c1, as the server converts it and its one version. `asked`: called once each request has been answered for. */
const account = { doc: {} as { updatedAt: number; name: string; encrypted?: true; wrappedKey?: string }, file: new Uint8Array(), version: { bytes: new Uint8Array(), sealed: false }, asked: null as (() => Promise<void>) | null };
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  const url = new URL(String(input), 'http://x');
  const put = init?.method === 'PUT';
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const listed = () => ({ id: 'c1', size: 1, createdAt: 1, thumbAt: null, folderId: null, ...account.doc });
  const version = () => ({ version: 1, name: null, size: 1, createdAt: 1, sealed: account.version.sealed });
  let answer: Response;
  if (url.pathname === '/api/documents') answer = json([listed()]);
  else if (url.pathname === '/api/documents/c1' && put) {
    if (url.searchParams.get('base') !== String(account.doc.updatedAt)) answer = json({ error: 'x', code: 'conflict' }, 409);
    else {
      const wrappedKey = url.searchParams.get('encrypt') ?? undefined;
      account.file = new Uint8Array(init!.body as Uint8Array);
      account.doc = { updatedAt: account.doc.updatedAt + 1, name: url.searchParams.get('name')!, ...(wrappedKey && { encrypted: true as const, wrappedKey }) };
      answer = json(listed());
    }
  } else if (url.pathname === '/api/documents/c1') answer = new Response(account.file.slice() as BodyInit);
  else if (url.pathname === '/api/folders' && put) answer = json({ ok: ['taxes'], failed: [] });
  else if (url.pathname.endsWith('/versions')) answer = json([version()]);
  else if (url.pathname.endsWith('/versions/1')) {
    if (put) {
      const bytes = new Uint8Array(init!.body as Uint8Array);
      if (isSealed(bytes) !== !!account.doc.encrypted) answer = json({ error: 'the wrong form' }, 400);
      else {
        account.version = { bytes, sealed: isSealed(bytes) };
        answer = json(version());
      }
    } else answer = new Response(account.version.bytes.slice() as BodyInit);
  } else answer = json([]);
  await account.asked?.();
  return answer;
}) as typeof fetch;
const { encryptDocument, decryptDocument, encryptFolder } = await import('../src/encryption/convert.ts');

/** A document to convert, with a version, only in this browser or in the account too; and the library's row for it. */
async function toConvert(way: 'encrypt' | 'decrypt', signedIn: boolean) {
  const wrappedKey = way === 'decrypt' ? await session.newKey() : undefined;
  const first = { name: 'Plan.txt', bytes: text('first'), ...(wrappedKey && { wrappedKey }) };
  const { id } = signedIn ? await local.saveFromCloud({ ...first, owner: 'u', cloudId: 'c1', cloudUpdatedAt: 5 }) : await local.saveSaved(first);
  await local.keepVersion(id, 'Draft');
  const info = (await local.getSavedInfo(id))!;
  if (signedIn) {
    account.doc = { updatedAt: 5, name: info.name, ...(wrappedKey && { encrypted: true as const, wrappedKey }) };
    const older = wrappedKey ? await session.sealFileWith(wrappedKey, text('older')) : text('older');
    account.version = { bytes: older, sealed: !!wrappedKey };
  }
  const cloud = signedIn ? { id: 'c1', size: 1, createdAt: 1, thumbAt: null, folderId: null, ...account.doc } : null;
  const entry = { key: id, name: 'Plan.txt', size: 1, updatedAt: info.updatedAt, local: info, cloud, state: signedIn ? 'synced' : 'local-only', folderId: null, encrypted: !!wrappedKey };
  const convert = () => (way === 'encrypt' ? encryptDocument : decryptDocument)(entry as never, { owner: signedIn ? 'u' : undefined, cloud: signedIn });
  return { id, convert };
}

const meanwhile: Record<string, { does: (id: string) => Promise<unknown>; text: string; name: string }> = {
  'a save': { does: (id) => local.saveSaved({ id, name: 'Plan.txt', bytes: text('typed') }), text: 'typed', name: 'Plan.txt' },
  'a rename': { does: (id) => local.setSavedName(id, 'New plan.txt', { unsent: true }), text: 'first', name: 'New plan.txt' },
  'a save with a new name': { does: (id) => local.saveSaved({ id, name: 'New plan.txt', bytes: text('typed') }), text: 'typed', name: 'New plan.txt' },
};
for (const way of ['encrypt', 'decrypt'] as const) {
  for (const signedIn of [false, true]) {
    for (const [what, change] of Object.entries(meanwhile)) {
      test(`${what} (another pane's, or tab's) while the document is ${way}ed ${signedIn ? 'in the account and here' : 'here'} is kept, in the document's new form`, async () => {
        const bad: string[] = [];
        let tried = 0;
        const check = async (id: string, when: string) => {
          tried++;
          const stored = (await local.getSaved(id, { sealed: true }))!;
          const sealed = isSealed(new Uint8Array(stored.bytes));
          const now = (await local.getSaved(id))!;
          const problems: string[] = [];
          if (read(now.bytes) !== change.text) problems.push(`its text is gone (${(await local.listVersions(id)).length} versions)`);
          if (now.info.name !== change.name) problems.push('its name is gone');
          if (sealed !== (way === 'encrypt') || !!stored.info.encrypted !== sealed || isSealedName(stored.info.name) !== sealed || stored.info.encryptedThere) problems.push('in the wrong form');
          for (const v of await local.listVersions(id)) if ((v.name !== null && isSealedName(v.name) !== sealed) || (v.size !== (await local.getVersion(id, v.version))!.byteLength) !== sealed) problems.push('a version in the wrong form');
          if (signedIn) {
            const unsent = stored.info.updatedAt > (stored.info.cloudSyncedAt ?? 0) || !!stored.info.nameUnsent;
            const has = read((isSealed(account.file) ? await session.openSealedFile(account.file) : account.file).slice().buffer as ArrayBuffer);
            if (!unsent && (has !== change.text || (await session.openSealedName(account.doc.name)) !== change.name)) problems.push('counted as sent');
            if (stored.info.cloudUpdatedAt !== account.doc.updatedAt) problems.push('would go as a conflicted copy');
          }
          if (problems.length) bad.push(`${when}: ${problems.join(', ')}`);
        };
        for (let at = 1; ; at++) {
          const { id, convert } = await toConvert(way, signedIn);
          const reached = await during(convert, at, () => change.does(id));
          if (reached) await check(id, `after read ${at}`);
          await local.deleteSaved(id);
          if (!reached) break;
        }
        for (let at = 1; signedIn; at++) {
          const { id, convert } = await toConvert(way, signedIn);
          let asked = 0;
          account.asked = async () => void (++asked === at && (await change.does(id)));
          await convert();
          account.asked = null;
          if (asked >= at) await check(id, `at request ${at}`);
          await local.deleteSaved(id);
          if (asked < at) break;
        }
        for (let d = 0; d < 40; d++) {
          const { id, convert } = await toConvert(way, signedIn);
          const converting = convert();
          await steps(d);
          await change.does(id);
          await converting;
          await check(id, `after ${d} steps`);
          await local.deleteSaved(id);
        }
        if (process.env.RACES) console.log(`${way}, ${signedIn ? 'account' : 'guest'}, ${what}: ${bad.length} of ${tried} wrong`, bad.slice(0, 4));
        assert.deepEqual(bad, []);
      });
    }
  }
}

test('what a note showed of documents that stay encrypted is taken out before it is readable, in the account and here, also when it is saved meanwhile', async () => {
  const { readableCopies } = await import('../src/library.ts');
  const { clean } = readableCopies;
  readableCopies.clean = async (key, name, bytes) => {
    assert.equal(name, 'Plan.txt');
    assert.ok((await local.getSavedInfo(key))!.encrypted, 'while it is still encrypted here');
    return text(read(bytes.slice().buffer as ArrayBuffer).replace('+secret', ''));
  };
  try {
    for (const signedIn of [false, true])
      for (const saved of [false, true]) {
        const { id, convert } = await toConvert('decrypt', signedIn);
        await local.saveSaved({ id, name: 'Plan.txt', bytes: text('first+secret') });
        if (signedIn) await local.markSynced(id, { cloudId: 'c1', syncedAt: (await local.getSavedInfo(id))!.updatedAt, cloudUpdatedAt: 5 });
        if (saved && signedIn) account.asked = async () => void (account.asked = null, await local.saveSaved({ id, name: 'Plan.txt', bytes: text('typed+secret') }));
        await convert();
        account.asked = null;
        if (signedIn) assert.equal(read(account.file.slice().buffer as ArrayBuffer), 'first');
        assert.equal(read((await local.getSaved(id, { sealed: true }))!.bytes), saved && signedIn ? 'typed' : 'first');
        await local.deleteSaved(id);
      }
  } finally {
    readableCopies.clean = clean;
  }
});

test('the earlier versions of a note lose what they showed of documents that stay encrypted too, in the account and here', async () => {
  const { readableCopies } = await import('../src/library.ts');
  const { clean } = readableCopies;
  readableCopies.clean = async (_key, _name, bytes) => text(read(bytes.slice().buffer as ArrayBuffer).replace('+secret', ''));
  const older = () => read(account.version.bytes.slice().buffer as ArrayBuffer);
  try {
    for (const signedIn of [false, true]) {
      const { id, convert } = await toConvert('decrypt', signedIn);
      await local.saveSaved({ id, name: 'Plan.txt', bytes: text('here+secret') });
      await local.keepVersion(id, 'Named');
      if (signedIn) await local.markSynced(id, { cloudId: 'c1', syncedAt: (await local.getSavedInfo(id))!.updatedAt, cloudUpdatedAt: 5 });
      if (signedIn) account.version = { bytes: await session.sealFileWith(account.doc.wrappedKey!, text('older+secret')), sealed: true };
      await convert();
      if (signedIn) assert.equal(older(), 'older');
      const kept = await Promise.all((await local.listVersions(id)).map(async (v) => read((await local.getVersion(id, v.version))!)));
      assert.ok(kept.includes('here'), 'kept, without it');
      assert.ok(!kept.some((v) => v.includes('secret')), kept.join());
      await local.deleteSaved(id);
    }
  } finally {
    readableCopies.clean = clean;
  }
});

test('a note, or a version of it in the account, that can’t be read to take that out: it says so, and all of it stays encrypted as it was', async () => {
  const { DamagedFile, readableCopies } = await import('../src/library.ts');
  const { clean } = readableCopies;
  for (const damaged of ['first', 'older']) {
    readableCopies.clean = async (_key, _name, bytes) => {
      if (read(bytes.slice().buffer as ArrayBuffer) === damaged) throw new DamagedFile();
      return bytes;
    };
    try {
      const { id, convert } = await toConvert('decrypt', true);
      const before = structuredClone({ doc: account.doc, version: account.version, file: account.file });
      await assert.rejects(convert(), damaged === 'first' ? /^Error: Plan\.txt couldn’t be read\.$/ : /^Error: An earlier version of “Plan\.txt” \(“[^”]*(1969|1970)[^”]*”\) can’t be read, so the document is still encrypted\. Delete that version/);
      assert.deepEqual({ doc: account.doc, version: account.version, file: account.file }, before, 'nothing was sent');
      const now = (await local.getSaved(id, { sealed: true }))!;
      assert.ok(now.info.encrypted && isSealed(new Uint8Array(now.bytes)));
      assert.equal(read((await local.getSaved(id))!.bytes), 'first');
      await local.deleteSaved(id);
    } finally {
      readableCopies.clean = clean;
    }
  }
});

test('a decryption cut short before the document is converted changes nothing, and works when it is tried again', async () => {
  let tried = 0;
  for (let at = 1; ; at++) {
    const { id, convert } = await toConvert('decrypt', true);
    const before = structuredClone({ doc: account.doc, version: account.version });
    let asked = 0;
    let after = false;
    account.asked = async () => {
      if (++asked !== at) return;
      after = !account.doc.encrypted;
      throw new TypeError('Failed to fetch');
    };
    await convert().catch(() => undefined);
    account.asked = null;
    if (!after) {
      if (asked >= at) {
        tried++;
        assert.deepEqual({ doc: account.doc, version: account.version }, before);
        await convert();
      }
      assert.ok(!account.doc.encrypted);
      assert.equal(read(account.version.bytes.slice().buffer as ArrayBuffer), 'older');
    }
    await local.deleteSaved(id);
    if (after || asked < at) break;
  }
  assert.ok(tried >= 2);
});

test('a document changed elsewhere just as it is decrypted: its versions are encrypted still, if it is', async () => {
  for (let at = 1; at <= 5; at++) {
    const { id, convert } = await toConvert('decrypt', true);
    let asked = 0;
    account.asked = async () => void (++asked === at && (account.doc = { ...account.doc, updatedAt: 9 }));
    const failed = await convert().then(() => false, () => true);
    account.asked = null;
    assert.equal(isSealed(account.version.bytes), !!account.doc.encrypted, `changed at request ${at}`);
    assert.equal(failed, !!account.doc.encrypted);
    await local.deleteSaved(id);
  }
});

test('a version, or the note itself, whose encrypted bytes are damaged is told of the same way; one that only its key keeps closed is not', async () => {
  const { Unreadable } = await import('../src/library.ts');
  const spoil = (bytes: Uint8Array) => bytes.with(bytes.length - 1, bytes.at(-1)! ^ 1);
  {
    const { id, convert } = await toConvert('decrypt', true);
    account.version = { ...account.version, bytes: spoil(account.version.bytes) };
    await assert.rejects(convert(), (error: Error) => error instanceof Unreadable && /^An earlier version of “Plan\.txt”/.test(error.message));
    assert.ok(account.doc.encrypted && (await local.getSavedInfo(id))!.encrypted);
    await local.deleteSaved(id);
  }
  {
    // Not here: read from the account.
    const { id, convert } = await toConvert('decrypt', true);
    account.file = spoil(await session.sealFileWith(account.doc.wrappedKey!, text('first')));
    account.doc.updatedAt = 6;
    await local.deleteSaved(id);
    await assert.rejects(convert(), (error: Error) => error instanceof Unreadable && error.message === 'Plan.txt couldn’t be read.');
    assert.ok(account.doc.encrypted);
  }
  {
    const { id, convert } = await toConvert('decrypt', true);
    const seen: Error[] = [];
    account.asked = async () => session.lock();
    await convert().catch((error: Error) => seen.push(error));
    account.asked = null;
    await session.unlock(personalKey);
    assert.ok(seen[0] && !(seen[0] instanceof Unreadable), String(seen[0]));
    await local.deleteSaved(id);
  }
});

test('a failure that says nothing about the file is told as it is: no version is to be deleted for it', async () => {
  const { readableCopies, Unreadable } = await import('../src/library.ts');
  const { clean } = readableCopies;
  readableCopies.clean = async (_key, _name, bytes) => {
    if (read(bytes.slice().buffer as ArrayBuffer) === 'older') throw new Error('This document was saved by a newer version of the app.');
    return bytes;
  };
  try {
    const { id, convert } = await toConvert('decrypt', true);
    await assert.rejects(convert(), (error: Error) => !(error instanceof Unreadable) && error.message === 'This document was saved by a newer version of the app.');
    assert.ok(account.doc.encrypted && account.version.sealed && (await local.getSavedInfo(id))!.encrypted);
    await local.deleteSaved(id);
  } finally {
    readableCopies.clean = clean;
  }
});

test('those that can’t be read keep none of the others of a folder back, and are all told of after them', async () => {
  const { convertEach } = await import('../src/encryption/convert.ts');
  const { Unreadable } = await import('../src/library.ts');
  const done: string[] = [];
  const convert = (name: string) => {
    if (name === 'bad' || name === 'worse') throw new Unreadable(name, undefined, null);
    done.push(name);
  };
  const docs = (...names: string[]) => names.map((name) => ({ name }) as never);
  await assert.rejects(
    convertEach(docs('a', 'bad', 'c'), async ({ name }) => convert(name)),
    /^Error: bad couldn’t be read\.$/,
  );
  await assert.rejects(
    convertEach(docs('bad', 'd', 'worse'), async ({ name }) => convert(name)),
    (error: AggregateError) => error.errors.map((e: Error) => e.message).join(' ') === 'bad couldn’t be read. worse couldn’t be read.',
  );
  assert.deepEqual(done, ['a', 'c', 'd']);
});

test('a folder’s conversion goes on past what is one document’s own trouble, stops for what is not, and names every one it could not do', async () => {
  const { convertEach } = await import('../src/encryption/convert.ts');
  const { NotConverted, Unreadable } = await import('../src/library.ts');
  const { CloudError } = await import('../src/cloud.ts');
  const { LockedError } = await import('../src/encryption/session.ts');
  const failures: Record<string, Error> = {
    bad: new Unreadable('bad', undefined, null),
    newer: new NotConverted('Saved by a newer version.'),
    busy: new CloudError(423, 'Being edited.'),
    offline: new TypeError('No connection.'),
    locked: new LockedError(),
  };
  const run = async (...names: string[]) => {
    const done: string[] = [];
    const error = await convertEach(names.map((name) => ({ name }) as never), async ({ name }) => {
      if (failures[name]) throw failures[name];
      done.push(name);
    }).then(() => null, (e: Error) => e);
    return { done, told: error instanceof AggregateError ? error.errors.map((e: Error) => e.message) : [error?.message] };
  };
  assert.deepEqual(await run('bad', 'a', 'newer', 'busy', 'b'), { done: ['a', 'b'], told: ['bad couldn’t be read.', 'newer: Saved by a newer version.', 'busy: Being edited.'] });
  assert.deepEqual(await run('bad', 'a', 'offline', 'b'), { done: ['a'], told: ['bad couldn’t be read.', 'offline: No connection.'] });
  assert.deepEqual(await run('locked', 'b'), { done: [], told: ['locked: it is encrypted, and locked'] });
  assert.deepEqual(await run('newer'), { done: [], told: ['Saved by a newer version.'] });
});

test('a document deleted here while it is encrypted or decrypted stays deleted', async () => {
  for (const way of ['encrypt', 'decrypt'] as const) {
    const { id, convert } = await toConvert(way, true);
    account.asked = async () => void (account.asked = null, await local.deleteSaved(id));
    await convert();
    assert.equal(await local.getSavedInfo(id), null);
  }
});

/** A document changed here and, since, in the account: this browser's row for it. */
async function inConflict(way: 'encrypt' | 'decrypt', folderId: string | null = null) {
  const { id } = await toConvert(way, true);
  await local.saveSaved({ id, name: 'Plan.txt', bytes: text('mine') });
  account.doc.updatedAt = 7;
  account.file = account.doc.wrappedKey ? await session.sealFileWith(account.doc.wrappedKey, text('theirs')) : text('theirs');
  const entry = async () => {
    const info = (await local.getSavedInfo(id))!;
    return { key: id, name: 'Plan.txt', size: 1, updatedAt: info.updatedAt, local: info, cloud: { id: 'c1', size: 1, createdAt: 1, thumbAt: null, folderId, ...account.doc }, state: info.cloudUpdatedAt === account.doc.updatedAt ? 'synced' : 'conflict', folderId, encrypted: way === 'decrypt' } as never;
  };
  return { id, entry };
}
const inAccount = async () => read((isSealed(account.file) ? await session.openSealedFile(account.file) : account.file).slice().buffer as ArrayBuffer);

for (const way of ['encrypt', 'decrypt'] as const) {
  const convert = async (entry: never) => (way === 'encrypt' ? encryptDocument : decryptDocument)(entry, { owner: 'u', cloud: true });
  test(`a document changed here and on another device is not ${way}ed over the account's text: both stay, and it works once they are settled`, async () => {
    const { id, entry } = await inConflict(way);
    await assert.rejects(convert(await entry()), /“Plan.txt” was changed on another device too/);
    assert.equal(await inAccount(), 'theirs');
    assert.equal(read((await local.getSaved(id))!.bytes), 'mine');
    assert.equal(!!(await local.getSavedInfo(id))!.encrypted, way === 'decrypt');
    assert.equal((await local.getSavedInfo(id))!.encryptedThere, undefined);
    // Put together, as its upload does.
    const { wrappedKey } = account.doc;
    await local.saveFromCloud({ id, name: 'Plan.txt', bytes: text('mine and theirs'), cloudId: 'c1', cloudUpdatedAt: 7, ...(wrappedKey && { wrappedKey }) });
    await convert(await entry());
    assert.equal(await inAccount(), 'mine and theirs');
    assert.equal(!!(await local.getSavedInfo(id))!.encrypted, way === 'encrypt');
    await local.deleteSaved(id);
  });
}

test('an older copy opened because the download failed is not sent as the account’s newest', async () => {
  const { id } = await toConvert('encrypt', true);
  account.doc.updatedAt = 7;
  account.file = text('theirs');
  const info = (await local.getSavedInfo(id))!;
  const fetching = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
    if (String(input).endsWith('/api/documents/c1') && !init?.method) throw new TypeError('fetch failed');
    return fetching(input as string, init);
  }) as typeof fetch;
  const entry = { key: id, name: 'Plan.txt', size: 1, updatedAt: 1, local: info, cloud: { id: 'c1', ...account.doc }, state: 'cloud-ahead', folderId: null };
  await assert.rejects(encryptDocument(entry as never, { owner: 'u', cloud: true })).finally(() => (globalThis.fetch = fetching));
  assert.equal(await inAccount(), 'theirs');
  await local.deleteSaved(id);
});

test('encrypting a folder with a document changed here and on another device: all of it is encrypted, and both texts are kept', async () => {
  const { id, entry } = await inConflict('encrypt', 'taxes');
  const other = await local.saveSaved({ name: 'Other.txt', bytes: text('other'), folderId: 'taxes' });
  const row = { key: other.id, name: 'Other.txt', size: 1, updatedAt: 1, local: other, cloud: null, state: 'local-only', folderId: 'taxes' } as never;
  const folder = { id: 'taxes', name: 'Taxes', parentId: null } as never;
  await encryptFolder(folder, [folder], [await entry(), row], { owner: 'u', cloud: true });
  assert.ok((await local.getSavedInfo(other.id))!.encrypted);
  assert.ok(account.doc.encrypted && isSealed(account.file));
  assert.equal(await inAccount(), 'theirs');
  const mine = (await local.getSavedInfo(id))!;
  assert.equal(read((await local.getSaved(id))!.bytes), 'mine');
  assert.ok(mine.encrypted && isSealedName(mine.name) && mine.updatedAt > mine.cloudSyncedAt!);
  assert.notEqual(mine.cloudUpdatedAt, account.doc.updatedAt, 'to go beside the account’s, not over it');
  for (const one of [id, other.id]) await local.deleteSaved(one);
  session.knowFolders([]);
});

test('one that still can’t be encrypted keeps none of the folder’s others back, and is told of', async () => {
  const { id, entry } = await inConflict('encrypt', 'taxes');
  const other = await local.saveSaved({ name: 'Other.txt', bytes: text('other'), folderId: 'taxes' });
  const row = { key: other.id, name: 'Other.txt', size: 1, updatedAt: 1, local: other, cloud: null, state: 'local-only', folderId: 'taxes' } as never;
  const folder = { id: 'taxes', name: 'Taxes', parentId: null } as never;
  account.asked = async () => void account.doc.updatedAt++; // being changed there all the time
  await assert.rejects(encryptFolder(folder, [folder], [await entry(), row], { owner: 'u', cloud: true }), /changed on another device too/).finally(() => (account.asked = null));
  assert.ok((await local.getSavedInfo(other.id))!.encrypted);
  assert.equal(await inAccount(), 'theirs');
  assert.equal(read((await local.getSaved(id))!.bytes), 'mine');
  for (const one of [id, other.id]) await local.deleteSaved(one);
  session.knowFolders([]);
});

for (const signedIn of [true, false]) {
  test(`moved to this browser's trash while it is encrypted ${signedIn ? 'in the account' : 'here'}, a document is sealed there, versions and all`, async () => {
    let tried = 0;
    for (let at = 1; ; at++) {
      const { id, convert } = await toConvert('encrypt', signedIn);
      const reached = await during(() => convert().catch((e: Error) => assert.match(e.message, /not here/)), at, () => local.trashSaved(id));
      if (reached) {
        tried++;
        const { info, bytes } = (await local.getTrashedSaved(id, { sealed: true }))!;
        // (Trashed before anything of it was read, there is nothing to encrypt for a guest.)
        if (at > 2) assert.ok(info.encrypted && !info.encryptedThere && isSealedName(info.name) && isSealed(new Uint8Array(bytes)), `after read ${at}`);
        if (at > 2) assert.equal(read((await local.getTrashedSaved(id))!.bytes), 'first');
        if (at > 2) for (const v of await local.listVersions(id)) assert.ok(isSealedName(v.name!) && v.size !== (await local.getVersion(id, v.version))!.byteLength, `a version, after read ${at}`);
      }
      await local.purgeTrashedSaved(id);
      await local.deleteSaved(id);
      if (!reached) break;
    }
    assert.ok(tried > 3);
  });
}

for (const trashed of [false, true]) {
  test(`locked while the account's document is encrypted, ${trashed ? 'and moved to the trash' : 'after another tab saved'}: the copy here is marked at once, and sealed at the next unlock`, async () => {
    session.lock();
    const { text: personalKey } = await session.createKey();
    for (const locksAt of [2, 3]) {
      const { id, convert } = await toConvert('encrypt', true);
      let asked = 0;
      account.asked = async () => {
        if (++asked !== locksAt) return;
        if (trashed) await local.trashSaved(id);
        else await local.saveSaved({ id, name: 'Plan.txt', bytes: text('typed') });
        session.lock();
      };
      await assert.rejects(convert()).finally(() => (account.asked = null));
      const now = async () => (trashed ? (await local.listTrashedSaved())[0]!.info : (await local.getSavedInfo(id))!);
      assert.equal((await now()).encryptedThere, account.doc.wrappedKey, `at request ${locksAt}`);
      await session.unlock(personalKey);
      await sealAllLeft('u');
      assert.ok((await now()).encrypted && isSealedName((await now()).name));
      await local.purgeTrashedSaved(id);
      await local.deleteSaved(id);
    }
  });
}
