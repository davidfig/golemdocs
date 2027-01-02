// Readable files that an encrypted folder decrypted into the vault leaves there (docs/encrypted-folders.md, "Held files"): none is made an
// ordinary, readable document unless the person says so. With the real account side (vaultHost.ts) and keys, against a server in memory.

import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { isSealed, isSealedName } from '@golemdocs/ops';
import { fakeIndexedDB } from './fakeIndexedDB.ts';
import type { SyncReport, VaultCodec, VaultDisk } from '../src/desktop/vaultSync.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB({ serial: true });
const kept = new Map<string, string>();
(globalThis as { localStorage: unknown }).localStorage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
const session = await import('../src/encryption/session.ts');
const { accountCloud } = await import('../src/desktop/vaultHost.ts');
const { GUEST_ACCOUNT, readableIn, syncVault } = await import('../src/desktop/vaultSync.ts');

const owner = 'u1';
const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);
interface Doc { id: string; name: string; size: number; createdAt: number; updatedAt: number; thumbAt: null; folderId: string | null; encrypted?: boolean; wrappedKey?: string }
interface Fold { id: string; name: string; parentId: string | null; createdAt: number; updatedAt: number; encrypted?: boolean; wrappedKey?: string }

const account = { docs: [] as Doc[], files: new Map<string, Uint8Array>(), folders: [] as Fold[], down: false, trashed: [] as string[], requests: [] as string[] };
let clock = 1000;
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  if (account.down) throw new TypeError('fetch failed');
  account.requests.push(String(input));
  const url = new URL(String(input), 'http://x');
  const method = init?.method ?? 'GET';
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const id = /^\/api\/documents\/([^/]+)$/.exec(url.pathname)?.[1];
  const doc = account.docs.find((d) => d.id === id);
  if (method === 'GET' && url.pathname === '/api/documents') return json(account.docs);
  if (method === 'GET' && url.pathname === '/api/folders') return json(account.folders);
  if (method === 'GET' && id) return account.files.has(id) ? new Response(account.files.get(id)!.slice() as BodyInit) : json({ error: 'not found' }, 404);
  if (method === 'POST' && url.pathname === '/api/documents') {
    const at = ++clock;
    const wrappedKey = url.searchParams.get('key') ?? undefined;
    const made: Doc = { id: crypto.randomUUID(), name: url.searchParams.get('name')!, size: 1, createdAt: at, updatedAt: at, thumbAt: null, folderId: url.searchParams.get('folder'), ...(wrappedKey && { encrypted: true, wrappedKey }) };
    account.docs.push(made);
    account.files.set(made.id, new Uint8Array(init!.body as Uint8Array));
    return json(made, 201);
  }
  if (method === 'PUT' && url.pathname === '/api/folders') {
    const { folders } = JSON.parse(init!.body as string) as { folders: Fold[] };
    for (const f of folders) account.folders = [...account.folders.filter((x) => x.id !== f.id), { ...f, parentId: f.parentId ?? null, createdAt: 1, updatedAt: 1 }];
    return json({ ok: folders, failed: [] });
  }
  if (method === 'PUT' && doc) {
    account.files.set(doc.id, new Uint8Array(init!.body as Uint8Array));
    doc.updatedAt = ++clock;
    return json(doc);
  }
  const { ids = [], name, folderId } = init?.body ? (JSON.parse(init.body as string) as { ids?: string[]; name?: string; folderId?: string | null }) : {};
  if (method === 'PATCH' && doc && name !== undefined) return (doc.name = name), json(doc);
  if (method === 'DELETE' && url.pathname === '/api/documents') {
    account.trashed.push(...ids);
    account.docs = account.docs.filter((d) => !ids.includes(d.id));
  } else if (folderId !== undefined) for (const d of account.docs) if (ids.includes(d.id)) d.folderId = folderId;
  if (method === 'DELETE' && url.pathname === '/api/folders') account.folders = account.folders.filter((f) => !ids.includes(f.id));
  return json({ ok: ids, failed: [] });
}) as typeof fetch;

const { text: personalKey } = await session.createKey();
after(() => session.lock()); // (its idle timer would keep the process going)
beforeEach(async () => {
  session.lock();
  session.knowDocuments([]);
  session.knowFolders([]);
  session.knowOnlyKeys([]);
  await session.unlock(personalKey);
  await session.confirmKeys();
  Object.assign(account, { docs: [], files: new Map(), folders: [], down: false, trashed: [] });
});

type Options = Parameters<typeof syncVault>[1];

/**
 * A vault with an ordinary `Plan.md`, and `Taxes`, encrypted, decrypted into it and synced. `caseless`: on a disk that ignores case. `ordinary`:
 * `Taxes` is not encrypted yet when it is synced: another device encrypts it after (`encryptElsewhere`).
 */
async function vault({ caseless = false, name = 'Taxes', ordinary = false } = {}) {
  if (!session.isUnlocked()) await session.unlock(personalKey);
  account.trashed = [];
  const plain = crypto.randomUUID();
  const folder: Fold = { id: crypto.randomUUID(), name, parentId: null, createdAt: 1, updatedAt: 1, encrypted: true, wrappedKey: await session.newKey() };
  const wrappedKey = await session.newKey();
  account.folders = [folder];
  account.docs = [
    { id: 'c1', name: await session.sealNameWith(wrappedKey, 'Real name.md'), size: 9, createdAt: 1, updatedAt: 6, thumbAt: null, folderId: folder.id, encrypted: true, wrappedKey },
    { id: plain, name: 'Plan.md', size: 4, createdAt: 2, updatedAt: 6, thumbAt: null, folderId: null },
  ];
  account.files.set('c1', await session.sealFileWith(wrappedKey, text('secret')));
  account.files.set(plain, text('the plan'));
  const sealed = { folders: account.folders, docs: account.docs, file: account.files.get('c1')! };
  if (ordinary) {
    account.folders = [{ ...folder, encrypted: undefined, wrappedKey: undefined }];
    account.docs = [{ ...account.docs[0]!, name: 'Real name.md', encrypted: undefined, wrappedKey: undefined }, account.docs[1]!];
    account.files.set('c1', text('secret'));
  }
  const files = new Map<string, { bytes: Uint8Array; mtimeMs: number }>();
  const made = new Set<string>();
  let at = 1;
  const same = (p: string) => (caseless ? p.toLowerCase() : p);
  const find = (path: string) => [...files.keys()].find((p) => same(p) === same(path));
  const folders = () => [...new Set([...made, ...[...files.keys()].filter((p) => !p.startsWith('.')).flatMap((p) => p.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/')))])].sort();
  const disk: VaultDisk = {
    scan: async () => [...files].filter(([p]) => !p.startsWith('.')).map(([path, f]) => ({ path, size: f.bytes.byteLength, mtimeMs: f.mtimeMs })),
    async read(path) {
      const found = find(path);
      if (!found) throw new Error(`no ${path} (os error 2)`);
      return files.get(found)!.bytes;
    },
    write: async (path, bytes) => {
      for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) made.add(folders().find((f) => same(f) === same(path.slice(0, cut))) ?? path.slice(0, cut));
      files.set(find(path) ?? path, { bytes, mtimeMs: ++at });
      return at;
    },
    remove: async (path) => void files.delete(find(path) ?? path),
    folders: async () => folders().filter((f) => !f.startsWith('.')),
    makeFolder: async (path) => void made.add(folders().find((f) => same(f) === same(path)) ?? path),
    removeFolder: async (path) => {
      if ([...files.keys(), ...made].some((p) => p.startsWith(`${path}/`))) return false;
      made.delete(path);
      return true;
    },
  };
  const codec: VaultCodec = { toFile: async (b) => b, fromFile: async (b) => b, kept: (n) => n.endsWith('.md') };
  let memory: string | null = null;
  let run = 1;
  let report!: SyncReport;
  /** The app has ended: nothing more is written, and the memory stays as it was. */
  let stopped = false;
  const sync = async (options: Options = {}, outside?: VaultHost['outside']) => {
    report = await syncVault({ disk, outside, codec, cloud: accountCloud(undefined, owner), memory: { load: async () => memory, save: async (t) => { if (stopped) throw ended(); memory = t; } }, hash: async (b) => `h:${read(b)}`, account: owner }, { run: `r${run}`, ...options } as Options);
    return report;
  };
  session.knowFolders(account.folders);
  if (!ordinary) session.setDecryptedInVault(folder.id, true);
  await sync();
  assert.deepEqual([...files.keys()].filter((p) => !p.startsWith('.')).sort(), ['Plan.md', `${name}/Real name.md`].sort());
  const known = new Set(account.docs.map((d) => d.id));
  return {
    folder,
    plain,
    files,
    disk,
    sync,
    report: () => report,
    memory: () => JSON.parse(memory!) as Record<string, unknown>,
    /** Another account, with nothing in it, signs in on this computer (null: nobody does). `forgotten`: with this browser's memory of the vault gone. */
    async asOther(who: string | null, forgotten = false) {
      Object.assign(account, { docs: [], files: new Map(), folders: [] });
      session.knowFolders([]);
      session.knowDocuments([]);
      if (forgotten) memory = null;
      return (report = await syncVault({ disk, codec, cloud: accountCloud(undefined, who ?? owner), memory: { load: async () => memory, save: async (t) => void (memory = t) }, hash: async (b) => `h:${read(b)}`, account: who ?? GUEST_ACCOUNT }, { run: `r${run}` } as Options));
    },
    remember: (state: object) => void (memory = JSON.stringify(state)),
    /** Another device encrypts `Taxes`; this one is locked, and hasn't synced since. */
    encryptElsewhere() {
      Object.assign(account, { folders: sealed.folders, docs: sealed.docs.map((d) => (d.id === 'c1' ? { ...d, updatedAt: ++clock } : d)) });
      account.files.set('c1', sealed.file);
      session.lock();
    },
    /** The app ends in the middle of a sync, until `quit`. */
    stop() {
      stopped = true;
      return ended();
    },
    /** The app ends without locking, and starts again, locked. */
    quit() {
      stopped = false;
      session.lock();
      run++;
    },
    put: (path: string, content: string) => void files.set(path, { bytes: text(content), mtimeMs: ++at }),
    /** Moves a file, or a folder with what is in it, as Finder does. */
    move(from: string, to: string) {
      for (const [path, file] of [...files]) {
        if (path !== from && !path.startsWith(`${from}/`)) continue;
        files.delete(path);
        files.set(to + path.slice(from.length), file);
      }
      for (const dir of [...made]) if (dir === from || dir.startsWith(`${from}/`)) made.delete(dir), made.add(to + dir.slice(from.length));
    },
    paths: () => [...files.keys()].filter((p) => !p.startsWith('.')).sort(),
    folders: () => folders().filter((f) => !f.startsWith('.')),
    /** The readable documents and folders made in the account since: none may be, unless the person said so. */
    readable: () => [...account.docs.filter((d) => !known.has(d.id) && !d.encrypted).map((d) => d.name), ...account.folders.filter((f) => !f.encrypted).map((f) => `${f.name}/`)],
    /** What was made in it, opened. */
    async sealed() {
      const out: string[] = [];
      for (const d of account.docs.filter((x) => !known.has(x.id) && x.encrypted)) {
        const bytes = account.files.get(d.id)!;
        assert.ok(isSealed(bytes) && isSealedName(d.name));
        session.knowKey(d.wrappedKey);
        out.push(`${account.folders.find((f) => f.id === d.folderId)?.name}/${await session.openSealedName(d.name)}: ${read(await session.openSealedFile(bytes))}`);
      }
      return out.sort();
    },
  };
}

test('D: a file moved out of the folder after a quit is put away as its document, and not made a readable one', async () => {
  const v = await vault();
  v.quit();
  v.move('Taxes/Real name.md', 'Real name.md');
  await v.sync();
  assert.deepEqual(v.readable(), []);
  assert.deepEqual(v.paths(), ['Plan.md', 'Taxes (encrypted).md']);
});

test('E: with the folder renamed on disk after a quit, no readable document or folder is made of it', async () => {
  const v = await vault();
  v.quit();
  v.put('Taxes/Just made.md', 'new');
  v.move('Taxes', 'Taxes old');
  await v.sync();
  await v.sync();
  assert.deepEqual(v.readable(), []);
  assert.deepEqual(v.paths(), ['Plan.md', 'Taxes (encrypted).md', 'Taxes old/Just made.md']);
});

test('E: with the folder renamed in the account after a quit, a file just made in it is not made a readable document', async () => {
  const v = await vault();
  v.quit();
  v.put('Taxes/Just made.md', 'new');
  account.folders[0]!.name = 'Taxes 2026';
  await v.sync();
  await v.sync();
  assert.deepEqual(v.readable(), []);
  assert.ok(v.paths().includes('Taxes/Just made.md'));
});

for (const [what, disk, renamed, caseless] of [
  ['its name in other capitals', 'Taxes', 'taxes', true],
  ['another name', 'Taxes', 'Taxes 2026', false],
  ['its accents written another way', 'Impo\u0302ts', 'Imp\u00f4ts', false],
] as const) {
  test(`F: a document put in what is left of the folder, which has ${what} in the account, is not sent readable`, async () => {
    const v = await vault({ caseless, name: disk });
    v.put(`${disk}/data.zip`, 'zip');
    await v.sync({ settle: true });
    session.setDecryptedInVault(v.folder.id, false);
    await v.sync({ settle: true });
    session.lock();
    account.folders[0]!.name = renamed;
    await v.sync();
    v.put(`${disk}/Late.md`, 'late');
    await v.sync();
    await v.sync();
    assert.deepEqual(v.readable(), []);
    assert.ok(v.paths().includes(`${disk}/Late.md`));
  });
}

/** Locks as the app does (vaultEnding.ts): a sync while the folder is still decrypted, then one that takes it out. */
async function lock(v: Awaited<ReturnType<typeof vault>>) {
  await v.sync({ settle: true });
  session.setDecryptedInVault(v.folder.id, false);
  await v.sync({ settle: true });
  session.lock();
}

for (const forgotten of [false, true]) {
  test(`files left readable at a sign-out are not made another account’s documents, nor a guest’s${forgotten ? ', with this computer’s memory of the vault gone' : ''}`, async () => {
    const v = await vault();
    v.quit();
    v.put('Taxes/Just made.md', 'new');
    v.put('Loose.md', 'loose');
    const before = v.paths();
    for (const who of ['u2', null]) {
      assert.equal((await v.asOther(who, forgotten)).wrongAccount, true);
      assert.deepEqual([account.docs, account.folders, v.paths()], [[], [], before]);
    }
  });
}

test('a guest’s files left readable are held when an account signs in, and not made its documents without asking', async () => {
  const v = await vault();
  v.quit();
  v.put('Taxes/Just made.md', 'new');
  v.put('Loose.md', 'loose');
  v.remember({ ...v.memory(), account: GUEST_ACCOUNT });
  v.files.delete('.golemdocs/state.json');
  const before = v.paths();
  await v.asOther('u2');
  const { held } = v.report();
  assert.deepEqual([...held!.files, ...held!.locked].sort(), ['Loose.md', 'Plan.md', 'Taxes/Just made.md', 'Taxes/Real name.md']);
  assert.deepEqual([account.docs, account.folders, v.paths()], [[], [], before]);
});

test('after a guest clears this browser’s data, the encrypted folder’s files, the only copies by then, are held and asked about', async () => {
  const v = await vault();
  v.quit();
  v.remember({ ...v.memory(), account: GUEST_ACCOUNT });
  v.files.delete('.golemdocs/state.json');
  const before = v.paths();
  await v.asOther(null);
  assert.ok(v.report().held!.ask.includes('Taxes/Real name.md'));
  assert.deepEqual([account.docs, account.folders, v.paths()], [[], [], before]);
});

test('which files are readable ones of encrypted folders is known from the memory alone, whoever is signed in', async () => {
  const v = await vault();
  const readable = async () => readableIn(JSON.stringify(v.memory()), await v.disk.scan());
  v.put('Taxes/Just made.md', 'new');
  v.put('Loose.md', 'loose');
  assert.deepEqual(await readable(), { account: owner, any: true, open: ['Taxes/Just made.md', 'Taxes/Real name.md'], other: [] });
  v.quit();
  await v.sync();
  assert.deepEqual(await readable(), { account: owner, any: true, open: [], other: ['Loose.md', 'Taxes/Just made.md'] });
  v.files.delete('Loose.md');
  v.files.delete('Taxes/Just made.md');
  await v.sync();
  assert.deepEqual(await readable(), { account: owner, any: false, open: [], other: [] });
  assert.deepEqual(readableIn(null, await v.disk.scan()), { account: null, any: false, open: [], other: [] });
});

test('after a quit, a new file is held and asked about, until the person says later; then it is only listed, and asked about at the next start', async () => {
  const v = await vault();
  v.quit();
  v.put('Loose.md', 'loose');
  await v.sync();
  assert.deepEqual(v.report().held, { files: ['Loose.md'], ask: ['Loose.md'], locked: [] });
  await v.sync();
  assert.deepEqual(v.report().held?.ask, ['Loose.md'], 'not answered: asked again, after a restart too');
  await v.sync({ putOff: ['Loose.md'] });
  await v.sync();
  assert.deepEqual(v.report().held, { files: ['Loose.md'], ask: [], locked: [] });
  v.quit();
  await v.sync();
  assert.deepEqual(v.report().held, { files: ['Loose.md'], ask: ['Loose.md'], locked: [] });
  // One made since is an ordinary one; the held one, moved or copied, is still held, and edited in place too.
  v.put('Later.md', 'made later');
  v.move('Loose.md', 'Moved.md');
  await v.sync();
  v.put('Copy.md', 'loose');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.files], [['Later.md'], ['Copy.md', 'Moved.md']]);
  v.put('Moved.md', 'loose, edited');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.files], [['Later.md'], ['Copy.md', 'Moved.md']]);
  assert.equal(read(v.files.get('Moved.md')!.bytes), 'loose, edited');
});

test('a held file said to be an ordinary one is made a document, and one said to be the encrypted folder’s is encrypted into it, then goes', async () => {
  const v = await vault();
  v.quit();
  v.put('Taxes/One.md', 'one');
  v.put('Two.md', 'two');
  v.move('Taxes', 'Taxes old');
  await v.sync();
  const files = ['Taxes old/One.md', 'Two.md'];
  assert.deepEqual(v.report().held?.ask, files);
  // Locked: it can't be encrypted, so it stays held.
  await v.sync({ answers: new Map([['Taxes old/One.md', { folder: v.folder.id }]]) });
  assert.equal(v.report().errors.length, 1);
  assert.deepEqual([v.report().held?.files, await v.sealed(), v.readable()], [files, [], []]);
  await session.unlock(personalKey);
  await v.sync({ answers: new Map<string, 'upload' | { folder: string }>([['Taxes old/One.md', { folder: v.folder.id }], ['Two.md', 'upload']]) });
  await v.sync();
  assert.deepEqual([v.report().held, await v.sealed(), v.readable()], [undefined, ['Taxes/One.md: one'], ['Two.md']]);
  assert.deepEqual([v.paths(), v.folders()], [['Plan.md', 'Taxes (encrypted).md', 'Two.md'], []], 'the renamed folder, empty now, is gone too');
});

test('a held page from a downloaded file is said to be from outside as it is encrypted into the folder', async () => {
  const v = await vault();
  v.quit();
  v.put('Taxes/Got.html', '<p>got</p>');
  v.move('Taxes', 'Taxes old');
  await v.sync();
  await session.unlock(personalKey);
  const asked: string[] = [];
  await v.sync({ answers: new Map([['Taxes old/Got.html', { folder: v.folder.id }]]) }, async (path) => (asked.push(path), true));
  assert.deepEqual(asked, ['Taxes old/Got.html']);
  assert.ok(account.requests.some((r) => r.includes('/api/documents?') && r.includes('outside=1')));
});

test('a held file that changes while it is encrypted is not removed', async () => {
  const v = await vault();
  v.quit();
  v.put('Two.md', 'two');
  await v.sync();
  await session.unlock(personalKey);
  const { read: readFile } = v.disk;
  let reads = 0;
  v.disk.read = async (path) => {
    if (path === 'Two.md' && ++reads === 2) v.put(path, 'two, and more');
    return readFile(path);
  };
  await v.sync({ answers: new Map([['Two.md', { folder: v.folder.id }]]) });
  assert.equal(read(v.files.get('Two.md')!.bytes), 'two, and more');
  assert.deepEqual(v.readable(), []);
});

test('nothing is held or asked after a lock, a clean quit, a sleep, or a quit after which nothing is new', async () => {
  const v = await vault();
  v.put('While open.md', 'x');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held], [['While open.md'], undefined], 'the same page, for however long');
  await lock(v);
  v.put('After.md', 'y');
  await v.sync();
  v.quit();
  v.put('After a quit.md', 'z');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held], [['While open.md', 'After.md', 'After a quit.md'], undefined]);
  const w = await vault();
  w.quit();
  await w.sync();
  assert.deepEqual([w.readable(), w.report().held, w.paths()], [[], undefined, ['Plan.md', 'Taxes (encrypted).md']]);
  w.put('Next.md', 'n');
  await w.sync();
  assert.deepEqual(w.readable(), ['Next.md'], 'only what was new at the start is held');
});

test('a quit does not hold up ordinary documents: a rename, a change and a copy of one go on', async () => {
  const v = await vault();
  v.quit();
  v.put('Plan copy.md', 'the plan');
  await v.sync();
  assert.deepEqual([v.report().held, v.readable()], [undefined, ['Plan copy.md']]);
  const w = await vault();
  w.quit();
  w.move('Plan.md', 'Work/Plan 2.md');
  await w.sync();
  assert.deepEqual([w.report().held, account.trashed, account.docs.find((d) => d.id === w.plain)?.name], [undefined, [], 'Plan 2.md']);
  const x = await vault();
  x.quit();
  x.put('Plan.md', 'the plan, changed');
  await x.sync();
  assert.deepEqual([x.report().held, read(account.files.get(x.plain)!)], [undefined, 'the plan, changed']);
});

test('a lock that could not sync (offline) is not a clean end: what was moved out meanwhile is put away, and what is new is held', async () => {
  const v = await vault();
  account.down = true;
  await assert.rejects(v.sync({ settle: true }));
  session.setDecryptedInVault(v.folder.id, false);
  await assert.rejects(v.sync({ settle: true }));
  session.lock();
  account.down = false;
  v.move('Taxes/Real name.md', 'Out.md');
  v.put('New.md', 'new');
  await v.sync();
  assert.deepEqual([v.readable(), v.paths(), v.report().held?.ask], [[], ['New.md', 'Plan.md', 'Taxes (encrypted).md'], ['New.md']]);
});

test('a lock whose first sync failed is not a clean end either', async () => {
  const v = await vault();
  v.put('New.md', 'new');
  session.setDecryptedInVault(v.folder.id, false);
  await v.sync({ settle: true });
  assert.deepEqual([v.readable(), v.report().held?.ask], [[], ['New.md']]);
});

test('a quit while the folder is first written: the vault remembers it was decrypted before any of its files is there', async () => {
  const v = await vault();
  await lock(v);
  await session.unlock(personalKey);
  session.setDecryptedInVault(v.folder.id, true);
  const { write } = v.disk;
  v.disk.write = async (path, bytes) => {
    const at = await write(path, bytes);
    if (path.startsWith('Taxes/')) throw Object.assign(new Error('gone'), { name: 'SyncAbandoned' });
    return at;
  };
  v.disk.setTimes = async () => { throw new Error('gone'); };
  await v.sync().catch(() => undefined);
  assert.deepEqual(v.memory().decrypted, ['Taxes']);
  v.disk.write = write;
  delete v.disk.setTimes;
});

test('a state from 0.71.2 (no run, nothing guarded) is taken for an unclean end, and its folder is guarded', async () => {
  const v = await vault();
  const { run: _, guarded: __, held: ___, settled: ____, open: _____, ...old } = v.memory();
  v.remember(old);
  v.quit();
  v.put('Taxes/Just made.md', 'new');
  v.put('Loose.md', 'loose');
  account.folders[0]!.name = 'Taxes 2026';
  await v.sync();
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.files], [[], ['Loose.md', 'Taxes/Just made.md']]);
});

test('the place an encrypted folder had is free again once nothing is left there, and at once when the folder is decrypted for good', async () => {
  const v = await vault();
  v.put('Taxes/data.zip', 'zip');
  await lock(v);
  account.folders[0]!.name = 'Taxes 2026';
  await v.sync();
  v.put('Taxes/Late.md', 'late');
  await v.sync();
  assert.deepEqual(v.report().held, { files: ['Taxes/Late.md'], ask: ['Taxes/Late.md'], locked: [] });
  for (const path of ['Taxes/Late.md', 'Taxes/data.zip']) v.files.delete(path);
  await v.sync();
  v.put('Taxes/Ordinary.md', 'o');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held], [['Ordinary.md', 'Taxes/'], undefined]);

  const w = await vault();
  w.put('Taxes/data.zip', 'zip');
  await lock(w);
  w.put('Taxes/Late.md', 'late');
  await w.sync();
  assert.deepEqual(w.report().held, { files: [], ask: [], locked: ['Taxes/Late.md'] });
  const { encrypted: _, wrappedKey: __, ...plain } = w.folder;
  account.folders = [plain];
  account.docs = account.docs.filter((d) => d.id !== 'c1');
  await w.sync();
  assert.equal(w.report().held?.locked.length ?? 0, 0);
  w.put('Taxes/Ordinary.md', 'o');
  await w.sync();
  assert.ok(w.readable().includes('Ordinary.md'));
});

test('said to be an ordinary file, one at an old place of an encrypted folder frees that place, and the others there are asked about', async () => {
  const v = await vault();
  v.put('Taxes/data.zip', 'zip');
  await lock(v);
  account.folders[0]!.name = 'Taxes 2026';
  v.put('Taxes/A.md', 'a');
  v.put('Taxes/B.md', 'b');
  await v.sync();
  await v.sync({ answers: new Map([['Taxes/A.md', 'upload' as const]]) });
  assert.deepEqual([v.readable(), v.report().held?.ask], [['A.md', 'Taxes/'], ['Taxes/B.md']]);
  v.put('Taxes/C.md', 'c');
  await v.sync();
  assert.deepEqual(v.readable(), ['A.md', 'C.md', 'Taxes/']);
});

test('an ordinary document whose file is moved to a locked encrypted folder’s place is not trashed', async () => {
  const v = await vault();
  await lock(v);
  v.move('Plan.md', 'Taxes/Plan.md');
  await v.sync();
  await v.sync();
  assert.deepEqual([account.trashed, v.report().held?.locked], [[], ['Taxes/Plan.md']]);
  v.move('Taxes/Plan.md', 'Plan.md');
  await v.sync();
  assert.deepEqual([account.trashed, v.report().held, v.readable()], [[], undefined, []]);
});

// The other way such files come to be: another device encrypts a folder that this one's vault has as an ordinary one.
test('encrypted on another device: a file moved out of the folder before the next sync is put away, and one changed too is held and asked about', async () => {
  const v = await vault({ ordinary: true });
  v.encryptElsewhere();
  v.move('Taxes/Real name.md', 'Real name.md');
  await v.sync();
  assert.deepEqual([v.readable(), v.paths(), v.report().held], [[], ['Plan.md', 'Taxes (encrypted).md'], undefined]);

  const w = await vault({ ordinary: true });
  w.encryptElsewhere();
  w.files.delete('Taxes/Real name.md');
  w.put('Elsewhere/Real name.md', 'secret, and more');
  await w.sync();
  await w.sync();
  assert.deepEqual([w.readable(), w.paths(), w.report().held?.ask], [[], ['Elsewhere/Real name.md', 'Plan.md', 'Taxes (encrypted).md'], ['Elsewhere/Real name.md']]);
});

test('encrypted on another device: with the folder renamed on disk before the next sync, what is in it is put away or asked about', async () => {
  const v = await vault({ ordinary: true });
  v.encryptElsewhere();
  v.put('Taxes/Just made.md', 'new');
  v.move('Taxes', 'Taxes old');
  await v.sync();
  await v.sync();
  assert.deepEqual([v.readable(), v.paths(), v.report().held?.ask], [[], ['Plan.md', 'Taxes (encrypted).md', 'Taxes old/Just made.md'], ['Taxes old/Just made.md']]);
});

test('encrypted on another device and renamed in the account: a new file in the folder is held and asked about, and so is one put there later', async () => {
  const v = await vault({ ordinary: true });
  v.encryptElsewhere();
  account.folders[0]!.name = 'Taxes 2026';
  v.put('Taxes/Just made.md', 'new');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.ask], [[], ['Taxes/Just made.md']]);
  v.put('Taxes/2024/Later.md', 'later');
  await v.sync({ putOff: ['Taxes/Just made.md'] });
  assert.deepEqual([v.readable(), v.report().held?.files], [[], ['Taxes/2024/Later.md', 'Taxes/Just made.md']]);
});

test('encrypted on another device, or here, with its files where they were: a new ordinary file is not held up', async () => {
  const v = await vault({ ordinary: true });
  v.encryptElsewhere();
  v.put('Shopping.md', 'milk');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held, v.paths()], [['Shopping.md'], undefined, ['Plan.md', 'Shopping.md', 'Taxes (encrypted).md']]);
});

test('a held file that is moved and changed before the next sync is not sent: every new file may be it', async () => {
  const v = await vault();
  v.quit();
  v.put('Loose.md', 'loose');
  await v.sync();
  await v.sync({ putOff: ['Loose.md'] });
  v.files.delete('Loose.md');
  v.put('Elsewhere.md', 'loose, and more');
  await v.sync();
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.ask], [[], ['Elsewhere.md']]);
  // One only moved is known, so another new file goes.
  v.move('Elsewhere.md', 'Again.md');
  v.put('New.md', 'new');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.files], [['New.md'], ['Again.md']]);
});

test('a file held at a locked folder’s place, moved out and changed, is not sent; nor is one changed in a folder that is renamed', async () => {
  const v = await vault();
  await lock(v);
  v.put('Taxes/Late.md', 'late');
  await v.sync();
  v.files.delete('Taxes/Late.md');
  v.put('Out.md', 'late, and more');
  await v.sync();
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.ask], [[], ['Out.md']]);

  const w = await vault();
  w.quit();
  w.put('Notes/Loose.md', 'loose');
  await w.sync();
  w.files.delete('Notes/Loose.md');
  w.put('Notes 2/Loose.md', 'loose, and more');
  await w.sync();
  await w.sync();
  assert.deepEqual([w.readable(), w.report().held?.ask], [[], ['Notes 2/Loose.md']]);
});

test('an encrypted document’s file put at an ordinary one’s place is not sent as that one, which is not lost', async () => {
  const v = await vault({ ordinary: true });
  v.encryptElsewhere();
  v.files.delete('Taxes/Real name.md');
  v.put('Plan.md', 'secret');
  await v.sync();
  await v.sync();
  assert.equal(read(account.files.get(v.plain)!), 'the plan');
  assert.deepEqual([account.trashed, v.report().held?.ask, read(v.files.get('Plan.md')!.bytes)], [[], ['Plan.md'], 'secret']);
  // The encrypted folder's: it goes in there, and the ordinary one is written at its place again.
  await session.unlock(personalKey);
  await v.sync({ answers: new Map([['Plan.md', { folder: v.folder.id }]]) });
  await v.sync();
  assert.deepEqual([account.trashed, v.report().held, read(account.files.get(v.plain)!), read(v.files.get('Plan.md')!.bytes)], [[], undefined, 'the plan', 'the plan']);
});

test('a copy of a document that another device encrypts is held', async () => {
  const v = await vault({ ordinary: true });
  v.encryptElsewhere();
  v.put('Copy.md', read(v.files.get('Taxes/Real name.md')!.bytes));
  await v.sync();
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.ask], [[], ['Copy.md']]);
});

test('an ordinary document renamed and changed while closed is not trashed while its file is held, and is once that is answered', async () => {
  const v = await vault();
  v.quit();
  v.files.delete('Plan.md');
  v.put('Plan 2.md', 'the plan, changed');
  await v.sync();
  await v.sync({ putOff: ['Plan 2.md'] });
  await v.sync();
  v.quit();
  await v.sync();
  assert.deepEqual([account.trashed, v.report().held?.files], [[], ['Plan 2.md']]);
  await v.sync({ answers: new Map([['Plan 2.md', 'upload' as const]]) });
  await v.sync();
  assert.deepEqual([account.trashed, v.readable(), v.paths()], [[v.plain], ['Plan 2.md'], ['Plan 2.md', 'Taxes (encrypted).md']]);
});

test('a new folder whose files were put off is no guarded place: what is made there later goes', async () => {
  const v = await vault();
  v.quit();
  v.put('Agent/One.md', 'one');
  await v.sync();
  await v.sync({ putOff: ['Agent/One.md'] });
  v.put('Agent/Two.md', 'two');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.files], [['Two.md', 'Agent/'], ['Agent/One.md']]);
});

test('an ordinary folder at the place an encrypted one had is ordinary', async () => {
  const v = await vault();
  v.put('Taxes/data.zip', 'zip');
  await lock(v);
  account.folders[0]!.name = 'Taxes 2026';
  await v.sync();
  const { encrypted: _, wrappedKey: __, ...plain } = v.folder;
  account.folders.push({ ...plain, id: 'other', name: 'Taxes' });
  v.put('Taxes/New.md', 'new');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held], [['New.md', 'Taxes/'], undefined]);
});

test('an encrypted folder deleted while it is decrypted here is no unclean end; a file moved out of it and changed is held all the same', async () => {
  const v = await vault();
  await v.sync();
  const remove = () => {
    account.docs = account.docs.filter((d) => d.folderId !== v.folder.id);
    account.folders = account.folders.filter((f) => f.id !== v.folder.id);
    session.setDecryptedInVault(v.folder.id, false);
  };
  remove();
  v.put('Next.md', 'n');
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held], [['Next.md'], undefined]);

  const w = await vault();
  await w.sync();
  account.docs = account.docs.filter((d) => d.folderId !== w.folder.id);
  account.folders = account.folders.filter((f) => f.id !== w.folder.id);
  w.files.delete('Taxes/Real name.md');
  w.put('Out.md', 'secret, and more');
  await w.sync();
  await w.sync();
  assert.deepEqual([w.readable(), w.report().held?.ask], [[], ['Out.md']]);
});

test('a file that can’t be encrypted into the folder is named with the reason', async () => {
  const v = await vault();
  v.quit();
  v.put('Loose.md', 'loose');
  await v.sync();
  await v.sync({ answers: new Map([['Loose.md', { folder: v.folder.id }]]) });
  assert.deepEqual(v.report().notEncrypted?.map((f) => f.path), ['Loose.md']);
  assert.ok(v.report().notEncrypted![0]!.message);
});

test('5,000 held files are looked through quickly', async () => {
  const v = await vault();
  v.quit();
  for (let i = 0; i < 5000; i++) v.put(`Research/${i % 50}/Note ${i}.md`, `n${i}`);
  await v.sync();
  const start = performance.now();
  await v.sync();
  assert.equal(v.report().held?.files.length, 5000);
  const took = performance.now() - start;
  assert.ok(took < 1500, `${took} ms`);
});

/** The app ends in the middle of a sync, right after (or before) a change to the disk. */
const ended = () => Object.assign(new Error('gone'), { name: 'SyncAbandoned' });

test('what a sync holds is remembered at once: the app ending in the middle of it, twice, does not lose sight of a file', async () => {
  const v = await vault({ ordinary: true });
  v.encryptElsewhere();
  v.files.delete('Taxes/Real name.md');
  v.put('Plan.md', 'secret');
  await v.sync();
  await session.unlock(personalKey);
  const { remove, write } = v.disk;
  v.disk.remove = async () => { throw v.stop(); };
  await assert.rejects(v.sync({ answers: new Map([['Plan.md', { folder: v.folder.id }]]) }));
  v.disk.remove = remove;
  v.quit();
  v.files.delete('Plan.md');
  v.put('Fresh.md', 'secret, and more');
  v.disk.write = async (path, bytes) => {
    const at = await write(path, bytes);
    if (path === 'Plan.md') throw v.stop();
    return at;
  };
  await assert.rejects(v.sync());
  assert.equal(read(v.files.get('Plan.md')!.bytes), 'the plan');
  v.disk.write = write;
  v.quit();
  v.put('Fresh.md', 'secret, and more still');
  await v.sync();
  await v.sync();
  assert.deepEqual([v.readable(), v.report().held?.ask], [[], ['Fresh.md']]);
});

test('an encrypted document’s file changed while locked, then put at an ordinary one’s place, is not sent as that one', async () => {
  const v = await vault();
  v.quit();
  v.put('Taxes/Real name.md', 'secret, changed');
  await v.sync();
  v.files.delete('Taxes/Real name.md');
  v.put('Plan.md', 'secret, changed');
  await v.sync();
  await v.sync();
  assert.deepEqual([read(account.files.get(v.plain)!), account.trashed, v.report().held?.ask], ['the plan', [], ['Plan.md']]);
});

test('files where a locked folder goes, which are never asked about, keep no deleted document from the trash', async () => {
  const v = await vault();
  await lock(v);
  v.put('Taxes/Late.md', 'late');
  v.files.delete('Plan.md');
  await v.sync();
  assert.deepEqual([account.trashed, v.report().held], [[v.plain], { files: [], ask: [], locked: ['Taxes/Late.md'] }]);

  // One kept back for a file that was asked about goes once only such files are left.
  const w = await vault();
  w.quit();
  w.put('Taxes/Late.md', 'late');
  w.put('Plan 2.md', 'the plan, changed');
  w.files.delete('Plan.md');
  await w.sync();
  assert.deepEqual([account.trashed, w.report().held?.ask], [[], ['Plan 2.md']]);
  await w.sync({ answers: new Map([['Plan 2.md', 'upload' as const]]) });
  await w.sync();
  assert.deepEqual([account.trashed, w.report().held?.locked], [[w.plain], ['Taxes/Late.md']]);
});
