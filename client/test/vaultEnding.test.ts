// An encrypted folder's time in the vault folder ends (client/src/desktop/vaultEnding.ts), in the order Lock does it: nothing readable stays
// that the account has, and nothing that it doesn't have is removed (vaultRemoval.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { putAway } from '../src/desktop/vaultEnding.ts';
import { fromVaultFile } from '../src/desktop/vaultCodec.ts';
import { text, world } from './vaultWorld.ts';

const FILE = 'Taxes/log.csv';
const NOTHING = { folders: [], unsaved: [], unsynced: [] };

/** An encrypted folder decrypted into the vault; its document and its file have both changed since they last agreed, the file just now. */
async function unlocked(disk: (own: ReturnType<typeof world>['ownDisk']) => Partial<ReturnType<typeof world>['ownDisk']> = () => ({})) {
  const w = world();
  w.set({ decrypted: ['Taxes'] });
  const id = w.add(FILE, await fromVaultFile(text('a,b\n'), 'log.csv'), true);
  const pc = w.computer(false, { ...w.ownDisk, ...disk(w.ownDisk) });
  await pc.settle();
  w.at(1e9);
  w.change(id, { content: await fromVaultFile(text('a,c\n'), 'log.csv') });
  w.put(FILE, 'a,b\n1,2\n');
  /** Lock: the keys go once the folder is put away. */
  const lock = async () => {
    const sync = () => pc.sync({ settle: true }).then(() => pc.report, () => null);
    const left = await putAway(sync, () => w.set({ decrypted: [] }));
    w.set({ locked: true });
    return left;
  };
  return { w, id, pc, lock };
}

test('Lock with a document changed in the account and its file changed just now: no readable file stays, and both texts are kept, encrypted', async () => {
  const { w, id, pc, lock } = await unlocked();
  assert.deepEqual(await lock(), NOTHING);
  assert.deepEqual(w.disk(), {});
  await pc.sync();
  assert.deepEqual(w.disk(), {});
  assert.deepEqual((await w.account()).map(([, t]) => t).sort(), ['a,b\n1,2\n', 'a,c\n']);
  assert.ok([...w.docs.values()].every((d) => d.encrypted), id);
});

test('a file written to while it is put away is put away with what was written too', async () => {
  let locking = false;
  let writes = 3;
  let content = 'a,b\n1,2\n';
  const { w, lock } = await unlocked((own) => ({
    async read(p) {
      const bytes = await own.read(p);
      if (locking && p === FILE && writes-- > 0) w.put(p, (content += '3,4\n'));
      return bytes;
    },
  }));
  locking = true;
  assert.deepEqual(await lock(), NOTHING);
  assert.deepEqual(w.disk(), {});
  assert.ok((await w.account()).some(([, t]) => t === content));
});

test('a file that can’t be put away is named, and so is one that no document has', async () => {
  const { w, lock } = await unlocked(() => ({ remove: () => Promise.reject(new Error('Operation not permitted (os error 1)')) }));
  assert.deepEqual((await lock())?.unsaved.sort(), ['Taxes/log (conflicted copy).csv', FILE]);
  const other = await unlocked();
  other.w.cloud.create = () => Promise.reject(new Error('refused'));
  other.w.put('Taxes/new.csv', '1\n');
  assert.deepEqual(await other.lock(), { folders: ['Taxes'], unsaved: ['Taxes/new.csv'], unsynced: [] });
  assert.ok(w);
});

test('when the vault can’t sync, or not in time, what is left isn’t known', async () => {
  const { w, lock } = await unlocked();
  w.cloud.list = () => Promise.reject(new TypeError('offline'));
  assert.equal(await lock(), null);
  assert.equal(await putAway(() => new Promise(() => {}), () => {}, 10), null);
});

test('when the vault is no longer this account’s (the sign-in ended), what is left isn’t known, rather than nothing', async () => {
  assert.equal(await putAway(async () => ({ wrongAccount: true }) as never, () => {}), null);
});

test('a file that isn’t encrypted still waits while a folder is put away: nothing is made of it at each try', async () => {
  const { w, pc, lock } = await unlocked((own) => ({ remove: (p) => (p === FILE ? Promise.reject(new Error('Operation not permitted (os error 1)')) : own.remove(p)) }));
  const open = w.add('open.csv', await fromVaultFile(text('a,b\n'), 'open.csv'));
  await pc.sync();
  w.change(open, { content: await fromVaultFile(text('a,c\n'), 'open.csv') });
  w.put('open.csv', 'a,b\n5,6\n');
  w.calls.length = 0;
  assert.deepEqual(await lock(), { folders: ['Taxes'], unsaved: [FILE], unsynced: [] });
  assert.deepEqual(w.calls.filter((c) => c.startsWith('copy open')), []);
  assert.deepEqual(pc.report!.waiting?.map((f) => f.name), ['open.csv']);
});

test('a sync that ends after the time limit does nothing more: the folder was stopped at the limit, once, and may be decrypted again by then', async () => {
  let end = (): void => {};
  let syncs = 0;
  let stops = 0;
  const sync = () => (syncs++, new Promise<null>((resolve) => (end = () => resolve(null))));
  assert.equal(await putAway(sync, () => void stops++, 10), null);
  assert.equal(stops, 1);
  end();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual([stops, syncs], [1, 1]);
});

test('Lock leaves every file that no document holds where it is, in subfolders too, and names it; the documents’ files go', async () => {
  const { w, pc, lock } = await unlocked();
  const mine = { 'Taxes/data.zip': 'zip', 'Taxes/Scans/2027/tool.exe': 'exe', 'Taxes/Scans/Makefile': 'all:' };
  for (const [path, content] of Object.entries(mine)) w.put(path, content);
  w.files.set('Taxes/call.mp4', { bytes: new Uint8Array(51 * 1024 * 1024), mtimeMs: 1 });
  let syncs = 0;
  const look = pc.look;
  pc.look = (options) => (syncs++, look(options));
  const names = ['Taxes/Scans/2027/tool.exe', 'Taxes/Scans/Makefile', 'Taxes/call.mp4', 'Taxes/data.zip'];
  assert.deepEqual(await lock(), { folders: ['Taxes'], unsaved: [], unsynced: names });
  assert.equal(syncs, 2, 'no further try for what no try can put away');
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(Object.keys(w.disk()).sort(), [...names].sort());
    for (const [path, content] of Object.entries(mine)) assert.equal(w.disk()[path], content);
    await pc.sync(); // locked, as after a restart
  }
  assert.ok(!w.calls.some((c) => c.startsWith('create')), 'and nothing of it is sent');
});

test('a document’s file that changed while it is locked, or that the account refuses (too large), is not removed', async () => {
  const { w, id, pc, lock } = await unlocked();
  w.cloud.replace = () => Promise.reject(Object.assign(new Error('too large'), { status: 413 }));
  w.cloud.createCopy = () => Promise.reject(Object.assign(new Error('too large'), { status: 413 }));
  assert.deepEqual(await lock(), { folders: ['Taxes'], unsaved: [FILE], unsynced: [] });
  assert.equal(w.disk()[FILE], 'a,b\n1,2\n');
  await pc.sync();
  assert.equal(w.disk()[FILE], 'a,b\n1,2\n', id);
});

test('files the shell doesn’t list (names starting with a dot) keep their folder, which is named', async () => {
  const hidden = new Set(['Taxes', 'Taxes/Work']);
  const { w, pc, lock } = await unlocked((own) => ({
    folders: async () => [...new Set([...(await own.scan()).flatMap((f) => (f.path.includes('/') ? [f.path.slice(0, f.path.lastIndexOf('/'))] : [])), ...hidden])].sort(),
    makeFolder: async () => {},
    removeFolder: async (p) => !hidden.has(p),
  }));
  // (The account has both folders while they are decrypted into the vault.)
  const list = w.cloud.list;
  w.cloud.list = async () => {
    const listed = await list();
    const shown = !!listed.decryptedPaths?.length;
    return { ...listed, folders: shown ? [{ id: 'Taxes', name: 'Taxes', parentId: null }, { id: 'w', name: 'Work', parentId: 'Taxes' }] : [] };
  };
  assert.deepEqual(await lock(), { folders: ['Taxes'], unsaved: [], unsynced: ['Taxes/Work/'] });
  await pc.sync();
  assert.deepEqual(pc.report!.left?.unsynced, ['Taxes/Work/'], 'until the person has been told');
  // The folders are looked at after the account is listed again: when that fails, nothing is known of them.
  const answers = w.cloud.list;
  let lists = 0;
  w.cloud.list = () => (++lists === 2 ? Promise.reject(new Error('500')) : answers());
  await pc.look();
  assert.deepEqual([pc.report!.left, pc.report!.leftUnsure], [undefined, true], 'not that nothing is left');
  w.cloud.list = answers;
  await pc.sync();
  assert.deepEqual([pc.report!.left?.unsynced, pc.report!.leftUnsure], [['Taxes/Work/'], undefined], 'and not forgotten');
});

test('a folder renamed in the app just before Lock: what the vault doesn’t sync stays under the old name, and is named', async () => {
  const { w, id, lock } = await unlocked();
  w.put('Taxes/data.zip', 'zip');
  w.change(id, { dir: 'Taxes 2027' });
  w.set({ decrypted: ['Taxes 2027'] });
  assert.deepEqual((await lock())?.unsynced, ['Taxes/data.zip']);
  assert.deepEqual(w.disk(), { 'Taxes/data.zip': 'zip' });
});

test('when putting away takes too long, what is left is told by the next sync', async () => {
  const { w, pc } = await unlocked();
  w.put('Taxes/data.zip', 'zip');
  let syncs = 0;
  let end = (): void => {};
  const slow = async () => {
    await pc.sync({ settle: true });
    if (++syncs === 2) await new Promise<void>((resolve) => (end = resolve));
    return pc.report;
  };
  assert.equal(await putAway(slow, () => w.set({ decrypted: [] }), 500), null);
  end();
  await pc.sync();
  assert.deepEqual(pc.report!.left, { folders: ['Taxes'], unsaved: [], unsynced: ['Taxes/data.zip'] });
});

test('a folder renamed on disk, its documents in an ordinary folder now: one that can’t be saved at Lock is tried again, and named until the person has been told', async () => {
  const { w, pc, id } = await unlocked();
  await pc.sync({ settle: true });
  // (Its documents are still encrypted, and shown until the session ends; no encrypted folder is in the vault any more.)
  let open = true;
  w.docs.get(id)!.dir = 'Private';
  for (const d of w.docs.values()) d.dir = 'Private';
  for (const path of Object.keys(w.disk())) w.move(path, path.replace('Taxes/', 'Private/'));
  const list = w.cloud.list;
  w.cloud.list = async () => {
    w.set({ decrypted: open ? ['Private'] : [] });
    return { ...(await list()), decryptedPaths: [], encryptedPaths: [] };
  };
  await pc.sync({ settle: true });
  w.put('Private/log.csv', 'a,b\n5,6\n');
  w.cloud.replace = w.cloud.createCopy = () => Promise.reject(new Error('refused'));
  let syncs = 0;
  const left = await putAway(async () => (syncs++, await pc.sync({ settle: true }), pc.report), () => (open = false));
  const named = { folders: ['Private/log.csv'], unsaved: ['Private/log.csv'], unsynced: [] };
  assert.deepEqual(left, named);
  assert.equal(syncs, 5, 'once before it stops, then every try');
  await pc.sync();
  assert.deepEqual(pc.report!.left, named, 'not told yet');
  await pc.sync({ told: left!.folders });
  assert.equal(pc.report!.left, undefined);
  await pc.sync();
  assert.equal(pc.report!.left, undefined, 'told once');
  assert.equal(w.disk()['Private/log.csv'], 'a,b\n5,6\n');
});

test('a document encrypted on its own whose file can’t be put away is named at the second sync in a row that is refused, not for one passing error', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('diary.csv', await fromVaultFile(text('a,b\n'), 'diary.csv'));
  await pc.settle();
  w.docs.get(id)!.encrypted = true;
  const { replace } = w.cloud;
  const refuse = () => Promise.reject(new Error('500'));
  w.put('diary.csv', 'a,b\n1,2\n');
  w.cloud.replace = refuse;
  await refusedOnce(pc);
  w.cloud.replace = replace;
  await pc.sync();
  assert.deepEqual([pc.report!.left, pc.report!.leftUnsure, w.disk()], [undefined, undefined, {}], 'it went at the next');
});

/** Syncs until a file is refused: that one doesn't say it is left, nor that nothing is. */
async function refusedOnce(pc: ReturnType<ReturnType<typeof world>['computer']>): Promise<void> {
  for (let n = 0; n < 5 && !pc.report!.errors.length; n++) await pc.sync();
  assert.equal(pc.report!.errors.length, 1);
  assert.deepEqual([pc.report!.left, pc.report!.leftUnsure], [undefined, true]);
}

test('a folder just encrypted, with a file changed and the keys gone: the file is named, until the person has been told', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('Taxes/log.csv', await fromVaultFile(text('a,b\n'), 'log.csv'));
  await pc.settle();
  w.put('Taxes/log.csv', 'a,b\n1,2\n');
  w.docs.get(id)!.encrypted = true;
  w.set({ locked: true });
  await refusedOnce(pc);
  await pc.sync();
  const left = { folders: ['Taxes/log.csv'], unsaved: ['Taxes/log.csv'], unsynced: [] };
  assert.deepEqual(pc.report!.left, left);
  await pc.sync({ told: left.folders });
  await pc.sync({ settle: true });
  assert.equal(pc.report!.left, undefined, 'not again, when another folder is locked');
});

test('a text document whose file is written over with an encrypted one’s, while that is put away, is left as it was', async () => {
  const { w, pc } = await unlocked();
  const open = w.add('open.csv', await fromVaultFile(text('x,y\n'), 'open.csv'));
  await pc.sync();
  w.set({ decrypted: [] });
  w.put('open.csv', 'a,b\n1,2\n');
  await pc.settle();
  await pc.settle();
  assert.equal((await w.account()).find(([name]) => name === 'open.csv')?.[1], 'x,y\n');
  assert.deepEqual([w.docs.has(open), pc.report?.held?.files], [true, ['open.csv']]);
  assert.equal(w.disk()['open.csv'], 'a,b\n1,2\n');
});
