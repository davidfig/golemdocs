// An encrypted folder's time in the vault folder ends (client/src/desktop/vaultEnding.ts), in the order Lock does it: nothing readable stays.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { putAway } from '../src/desktop/vaultEnding.ts';
import { fromVaultFile } from '../src/desktop/vaultCodec.ts';
import { text, world } from './vaultWorld.ts';

const FILE = 'Taxes/log.csv';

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
  assert.deepEqual(await lock(), []);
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
  assert.deepEqual(await lock(), []);
  assert.deepEqual(w.disk(), {});
  assert.ok((await w.account()).some(([, t]) => t === content));
});

test('a file that can’t be put away is named, and so is one that no document has', async () => {
  const { w, lock } = await unlocked(() => ({ remove: () => Promise.reject(new Error('Operation not permitted (os error 1)')) }));
  assert.deepEqual((await lock())?.sort(), ['Taxes/log (conflicted copy).csv', FILE]);
  const other = await unlocked();
  other.w.cloud.create = () => Promise.reject(new Error('refused'));
  other.w.put('Taxes/new.csv', '1\n');
  assert.deepEqual(await other.lock(), ['Taxes/new.csv']);
  assert.ok(w);
});

test('when the vault can’t sync, or not in time, what is left isn’t known', async () => {
  const { w, lock } = await unlocked();
  w.cloud.list = () => Promise.reject(new TypeError('offline'));
  assert.equal(await lock(), null);
  assert.equal(await putAway(() => new Promise(() => {}), () => {}, 10), null);
});

test('a file that isn’t encrypted still waits while a folder is put away: nothing is made of it at each try', async () => {
  const { w, pc, lock } = await unlocked((own) => ({ remove: (p) => (p === FILE ? Promise.reject(new Error('Operation not permitted (os error 1)')) : own.remove(p)) }));
  const open = w.add('open.csv', await fromVaultFile(text('a,b\n'), 'open.csv'));
  await pc.sync();
  w.change(open, { content: await fromVaultFile(text('a,c\n'), 'open.csv') });
  w.put('open.csv', 'a,b\n1,2\n');
  w.calls.length = 0;
  assert.deepEqual(await lock(), [FILE]);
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
