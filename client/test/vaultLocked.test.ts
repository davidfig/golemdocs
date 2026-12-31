// An encrypted folder decrypted into the vault that is locked while a sync is still running (it goes on past the minute that
// `putAway` gives it): the folders inside it are never stored, here or in the account, under readable names, and nothing is lost.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, beforeEach, test } from 'node:test';
import { isSealed, isSealedName } from '@golemdocs/ops';
import { fakeIndexedDB } from './fakeIndexedDB.ts';
import { GUEST_ACCOUNT, syncVault, type VaultCloud, type VaultCodec, type VaultDisk, type VaultHost, type VaultMemory } from '../src/desktop/vaultSync.ts';

globalThis.indexedDB = fakeIndexedDB();
const local = await import('../src/storage/local.ts');
const session = await import('../src/encryption/session.ts');
const { guestCloud } = await import('../src/desktop/vaultGuest.ts');
const { accountCloud } = await import('../src/desktop/vaultHost.ts');
const { putAway } = await import('../src/desktop/vaultEnding.ts');
const { EncryptedFolders } = await import('../src/desktop/vaultEncrypted.ts');

const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array | ArrayBuffer) => new TextDecoder().decode(b);

// --- A disk that keeps folders ---------------------------------------------------------------------------------------------------

const files = new Map<string, { bytes: Uint8Array; mtimeMs: number }>();
const dirs = new Set<string>();
let clock = 5000;
const above = (path: string): string[] => path.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'));
const disk: VaultDisk = {
  scan: async () => [...files].filter(([p]) => !p.startsWith('.')).map(([path, f]) => ({ path, size: f.bytes.byteLength, mtimeMs: f.mtimeMs })),
  async read(path) {
    const f = files.get(path);
    if (!f) throw new Error(`no ${path} (os error 2)`);
    return f.bytes;
  },
  async write(path, bytes) {
    put(path, bytes);
    return clock;
  },
  remove: async (path) => void files.delete(path),
  folders: async () => [...dirs].filter((p) => !p.startsWith('.')),
  makeFolder: async (path) => void [...above(path), path].forEach((p) => dirs.add(p)),
  removeFolder: async (path) => ![...files.keys(), ...dirs].some((p) => p.startsWith(`${path}/`)) && dirs.delete(path),
};
function put(path: string, content: string | Uint8Array): void {
  files.set(path, { bytes: typeof content === 'string' ? text(content) : content, mtimeMs: ++clock });
  for (const dir of above(path)) dirs.add(dir);
}
const codec: VaultCodec = { toFile: async (b) => b, fromFile: async (b) => b, kept: () => true };

// --- An account's server ---------------------------------------------------------------------------------------------------------

interface ServerFolder { id: string; name: string; parentId: string | null; createdAt: number; updatedAt: number; encrypted?: boolean; wrappedKey?: string }
interface ServerDoc { id: string; name: string; folderId: string | null; size: number; createdAt: number; updatedAt: number; encrypted?: boolean; wrappedKey?: string; bytes: Uint8Array }
const server = { folders: [] as ServerFolder[], docs: [] as ServerDoc[], sent: [] as string[] };
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: unknown }) => {
  const url = new URL(String(input), 'http://here');
  const method = init?.method ?? 'GET';
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const shown = ({ bytes: _, ...doc }: ServerDoc) => doc;
  if (url.pathname === '/api/folders' && method === 'GET') return json(server.folders);
  if (url.pathname === '/api/folders' && method === 'PUT') {
    const { folders } = JSON.parse(String(init!.body)) as { folders: ServerFolder[] };
    for (const f of folders) {
      server.sent.push(f.name);
      // As the server does (server/src/folders.ts): a folder in an encrypted one is encrypted, its name sealed.
      if (server.folders.find((p) => p.id === f.parentId)?.encrypted && !(f.encrypted && isSealedName(f.name))) return json({ ok: [], failed: [{ id: f.id, error: 'not encrypted' }] });
      server.folders.push({ ...f, createdAt: ++clock, updatedAt: clock });
    }
    return json({ ok: folders, failed: [] });
  }
  if (url.pathname === '/api/documents' && method === 'GET') return json(server.docs.map(shown));
  if (url.pathname === '/api/documents' && method === 'POST') {
    const key = url.searchParams.get('key') ?? undefined;
    const bytes = new Uint8Array(init!.body as Uint8Array);
    server.sent.push(url.searchParams.get('name')!);
    const doc: ServerDoc = { id: crypto.randomUUID(), name: url.searchParams.get('name')!, folderId: url.searchParams.get('folder'), size: bytes.byteLength, createdAt: ++clock, updatedAt: clock, ...(key && { encrypted: true, wrappedKey: key }), bytes };
    server.docs.push(doc);
    return json(shown(doc), 201);
  }
  const doc = server.docs.find((d) => url.pathname === `/api/documents/${d.id}`);
  if (doc && method === 'GET') return new Response(doc.bytes as Uint8Array<ArrayBuffer>);
  return json({ error: `no ${method} ${url.pathname}` }, 404);
}) as typeof fetch;

// --- Each place documents are kept, the same way -----------------------------------------------------------------------------------

interface Kept { name: string; encrypted: boolean; inside: string | null }
interface Side {
  name: string;
  cloud(): VaultCloud;
  account: string;
  addTop(top: ServerFolder): Promise<void>;
  /** As stored. */
  folders(): Promise<Kept[]>;
  docs(): Promise<{ sealed: boolean }[]>;
}
const kept = (all: readonly { name: string; encrypted?: boolean; parentId: string | null }[]): Kept[] => all.map((f) => ({ name: f.name, encrypted: !!f.encrypted, inside: f.parentId }));
const guest: Side = {
  name: 'signed out',
  cloud: guestCloud,
  account: GUEST_ACCOUNT,
  addTop: (top) => local.putLocalFolder(top),
  folders: async () => kept(await local.listLocalFolders()),
  docs: async () => (await local.listSaved()).map((d) => ({ sealed: !!d.encrypted && isSealedName(d.name) })),
};
const account: Side = {
  name: 'signed in',
  cloud: () => accountCloud(),
  account: 'someone',
  addTop: async (top) => void server.folders.push(top),
  folders: async () => kept(server.folders),
  docs: async () => server.docs.map((d) => ({ sealed: !!d.encrypted && isSealedName(d.name) && isSealed(d.bytes) })),
};

let memoryText: string | null = null;
const memory: VaultMemory = { load: async () => memoryText, save: async (t) => void (memoryText = t) };
const host = (side: Side): VaultHost => ({ disk, memory, cloud: side.cloud(), codec, hash: async (b) => createHash('sha256').update(b).digest('hex'), account: side.account });

beforeEach(async () => {
  files.clear();
  dirs.clear();
  memoryText = null;
  server.folders = [];
  server.docs = [];
  server.sent = [];
  session.lock();
  for (const d of await local.listSaved()) await local.deleteSaved(d.id);
  await local.purgeTrashedSaved();
  for (const f of await local.listLocalFolders()) await local.removeLocalFolderRecord(f.id);
});

after(() => session.lock()); // (its idle timer would keep the run going)

let tops = 0;
/** An encrypted folder "Papers", decrypted into the vault, which has synced it; the recovery key to unlock it again. */
async function papers(side: Side): Promise<{ id: string; key: string }> {
  const { text: key } = await session.createKey();
  const id = `papers-${++tops}`;
  const top = { id, name: 'Papers', parentId: null, encrypted: true, wrappedKey: await session.newKey(), createdAt: 1, updatedAt: 1 };
  await side.addTop(top);
  session.knowFolders([top]);
  session.setDecryptedInVault(id, true);
  await syncVault(host(side));
  assert.ok(dirs.has('Papers'));
  return { id, key };
}

/** A sync that something happens in the middle of: `then` runs once the first new document is made. */
function syncWith(side: Side, then: () => unknown): Promise<unknown> {
  const h = host(side);
  const { create } = h.cloud;
  let first = true;
  h.cloud.create = async (...args) => {
    const made = await create(...args);
    if (first) await then();
    first = false;
    return made;
  };
  return syncVault(h, { settle: true });
}

/** Nothing readable is stored or was sent: the only folder with a readable name is the encrypted one itself. */
async function nothingReadable(side: Side, id: string): Promise<void> {
  const folders = await side.folders();
  assert.deepEqual(folders.filter((f) => !f.encrypted), [], 'no ordinary folder');
  assert.deepEqual(folders.filter((f) => !isSealedName(f.name)).map((f) => f.name), ['Papers']);
  assert.ok((await side.docs()).every((d) => d.sealed));
  assert.deepEqual(server.sent.filter((name) => !isSealedName(name)), [], 'no readable name sent');
  assert.ok(folders.every((f) => f.name === 'Papers' || f.inside !== null), `all in it (${id})`);
}

for (const side of [guest, account]) {
  for (const how of ['stopped', 'locked', 'locked after the minute it had'] as const) {
    test(`${side.name}: ${how} in the middle of a sync, the folders inside an encrypted folder are not stored readable`, async () => {
      const { id, key } = await papers(side);
      put('Papers/Plans/Deep/One.md', 'one');
      put('Papers/Trips/Two.md', 'two');
      dirs.add('Papers/Empty');
      if (how === 'locked after the minute it had') {
        let running: Promise<unknown> = Promise.resolve();
        const slow = () => (running = syncWith(side, () => new Promise((resolve) => setTimeout(resolve, 60)))) as Promise<null>;
        assert.equal(await putAway(slow, () => session.setDecryptedInVault(id, false), 20), null);
        session.lock();
        await running;
      } else await syncWith(side, () => (how === 'stopped' ? session.setDecryptedInVault(id, false) : session.lock()));
      await nothingReadable(side, id);

      // The sync after takes out what reached its document, and keeps the rest, still not making anything readable of it.
      await syncVault(host(side));
      await syncVault(host(side));
      await nothingReadable(side, id);
      const there = [...files.keys()].filter((p) => p.endsWith('/One.md') || p.endsWith('/Two.md')).length;
      assert.equal((await side.docs()).length + there >= 2, true, 'each is a document, or still a file');

      // Unlocked and decrypted again, all of it is in the encrypted folder, encrypted, and back in the vault.
      if (how !== 'stopped') await session.unlock(key);
      session.setDecryptedInVault(id, true);
      await syncVault(host(side));
      await syncVault(host(side));
      await nothingReadable(side, id);
      assert.deepEqual([...files].filter(([p]) => p.endsWith('/One.md') || p.endsWith('/Two.md')).map(([p, f]) => `${p}: ${read(f.bytes)}`).sort(), ['Papers/Plans/Deep/One.md: one', 'Papers/Trips/Two.md: two']);
      assert.equal((await side.folders()).length, 5, 'Papers, Plans, Deep, Trips and Empty, each once');
      assert.equal((await side.docs()).length, 2);
    });
  }

  test(`${side.name}: the folders of documents that were put away leave the vault with them, though it was locked in the middle of the sync`, async () => {
    const { id } = await papers(side);
    put('Papers/Plans/One.md', 'one');
    await syncWith(side, () => session.setDecryptedInVault(id, false));
    for (let n = 0; n < 3; n++) await syncVault(host(side));
    assert.equal((await side.docs()).length, 1);
    assert.deepEqual([...dirs].filter((d) => d.startsWith('Papers')), []);
  });

  test(`${side.name}: a folder is not made readable where a hidden encrypted one is, and with an ordinary one of the same name there, goes into the encrypted one`, async () => {
    const { id } = await papers(side);
    session.setDecryptedInVault(id, false);
    const cloud = side.cloud();
    await cloud.list();
    await assert.rejects(cloud.makeFolder!(['Papers', 'Plans']));
    await assert.rejects(cloud.create(['Papers'], 'One.md', text('one')));
    await nothingReadable(side, id);

    // What 0.71.2 left: an ordinary folder of that name beside it.
    await side.addTop({ id: `left-${id}`, name: 'Papers', parentId: null, createdAt: 0, updatedAt: 0 });
    session.setDecryptedInVault(id, true);
    const again = side.cloud();
    await again.list();
    await again.create(['Papers', 'Plans'], 'One.md', text('one'));
    assert.ok((await side.docs()).every((d) => d.sealed));
    assert.ok((await side.folders()).filter((f) => f.name !== 'Papers').every((f) => f.encrypted && f.inside === id && isSealedName(f.name)));
  });

  test(`${side.name}: a folder encrypted since the vault listed it takes only encrypted folders`, async () => {
    await session.createKey();
    const top: ServerFolder = { id: `since-${++tops}`, name: 'Papers', parentId: null, createdAt: 1, updatedAt: 1 };
    await side.addTop(top);
    const cloud = side.cloud();
    await cloud.list();
    const now = { ...top, encrypted: true, wrappedKey: await session.newKey() };
    session.noteFolder(now);
    if (side === account) server.folders[0] = now;
    else await local.putLocalFolder(now);
    await cloud.makeFolder!(['Papers', 'Plans', 'Deep']);
    await nothingReadable(side, top.id);
    assert.equal((await side.folders()).length, 3);
  });
}

test('a folder being encrypted here while the vault lists is not taken for one decrypted elsewhere', async () => {
  await session.createKey();
  const folder = { id: 'being-encrypted', name: 'Papers', parentId: null };
  const folders = new EncryptedFolders();
  session.noteFolder({ ...folder, encrypted: true, wrappedKey: await session.newKey() });
  let accepted!: () => void;
  const sent = session.whileChanging(folder.id, new Promise<void>((resolve) => (accepted = resolve)));
  const listed = folders.listing();
  accepted();
  await sent;
  listed([folder]); // as it was before the account had the change
  assert.equal(folders.has(folder.id), true);
  folders.listing()([folder]); // and by a listing asked for since: decrypted elsewhere
  assert.equal(folders.has(folder.id), false);
});
