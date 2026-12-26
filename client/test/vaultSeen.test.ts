// A file that arrives while a sync runs is synced at the next look at the folder, and what the sync itself did starts no other.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LocalFile } from '../src/desktop/vaultPlan.ts';
import { watched } from '../src/desktop/vaultSeen.ts';
import type { VaultDisk } from '../src/desktop/vaultSync.ts';

/** The shell lists nothing hidden. */
const shown = (paths: string[]) => paths.filter((p) => !p.startsWith('.'));

function folder(...paths: string[]) {
  let clock = 1000;
  const files = new Map<string, LocalFile>();
  const folders = new Set<string>();
  const put = (path: string, size = 5) => {
    for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) folders.add(path.slice(0, cut));
    files.set(path, { path, size, mtimeMs: ++clock });
    return clock;
  };
  for (const path of paths) put(path);
  const disk: VaultDisk = {
    scan: async () => [...files.values()].filter((f) => !f.path.startsWith('.')), // as the shell does
    read: async () => new Uint8Array(),
    write: async (path, bytes) => put(path, bytes.length),
    async remove(path) {
      files.delete(path);
      // As the shell does, the folders it leaves empty go too.
      for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
        const dir = path.slice(0, cut);
        if (![...files.keys()].some((p) => p.startsWith(`${dir}/`))) folders.delete(dir);
      }
    },
    folders: async () => shown([...folders]),
    makeFolder: async (path) => void folders.add(path),
    removeFolder: async (path) => folders.delete(path),
    async setTimes(path, { modified }) {
      const file = files.get(path)!;
      files.set(path, { ...file, mtimeMs: modified ?? file.mtimeMs });
      return files.get(path)!.mtimeMs;
    },
  };
  return { disk, files, folders, put, now: () => ({ files: [...files.values()].filter((f) => !f.path.startsWith('.')), folders: shown([...folders]) }) };
}

/** A folder with a sync under way, which has listed it. */
async function syncing(...paths: string[]) {
  const f = folder(...paths);
  const seen = watched(f.disk);
  await seen.disk.scan();
  await seen.disk.folders!();
  return { ...f, sync: seen.disk, unseen: () => seen.unseen(f.now()) };
}

const bytes = new Uint8Array(3);

test('what a sync does itself is seen: files and folders made, written over, dated and removed', async () => {
  const f = await syncing('a.md', 'b.md', 'Old/deep/c.md');
  assert.equal(f.unseen(), false);
  await f.sync.write('New/deep/d.md', bytes);
  await f.sync.setTimes!('New/deep/d.md', { modified: 500 });
  await f.sync.write('a.md', bytes);
  await f.sync.remove('Old/deep/c.md');
  await f.sync.makeFolder!('Empty/one');
  await f.sync.removeFolder!('Empty/one');
  await f.sync.setTimes!('b.md', { created: 10 });
  await f.sync.write('.golemdocs/state.json', bytes);
  assert.equal(f.unseen(), false);
});

test('what another does while a sync runs is not: a file added, changed, renamed or removed, a folder made or removed', async () => {
  const cases: Record<string, (f: Awaited<ReturnType<typeof syncing>>) => unknown> = {
    added: (f) => f.put('new.md'),
    changed: (f) => f.put('a.md', 6),
    'changed, of the same size': (f) => f.put('a.md'),
    renamed: (f) => (f.files.delete('a.md'), f.files.set('z.md', { path: 'z.md', size: 5, mtimeMs: 1001 })),
    removed: (f) => f.files.delete('a.md'),
    'folder made': (f) => f.folders.add('Made'),
    'folder removed': (f) => f.folders.delete('Docs'),
  };
  for (const [what, act] of Object.entries(cases)) {
    const f = await syncing('a.md', 'Docs/b.md');
    await f.sync.write('Docs/c.md', bytes);
    if (what === 'folder removed') for (const p of ['Docs/b.md', 'Docs/c.md']) f.files.delete(p);
    act(f);
    assert.equal(f.unseen(), true, what);
  }
});

test('a file the sync wrote and another then changed or removed is not seen as it is now', async () => {
  const f = await syncing('a.md');
  await f.sync.write('a.md', bytes);
  f.put('a.md', 3);
  assert.equal(f.unseen(), true);
  const g = await syncing('a.md');
  await g.sync.write('a.md', bytes);
  g.files.delete('a.md');
  assert.equal(g.unseen(), true);
});

test('an edit is not taken for the sync\'s own when the sync then sets only the creation date', async () => {
  const f = await syncing('a.md');
  f.put('a.md', 9);
  await f.sync.setTimes!('a.md', { created: 10 });
  assert.equal(f.unseen(), true);
});

test('a file that comes where the sync removed one is not seen', async () => {
  const f = await syncing('a.md');
  await f.sync.remove('a.md');
  assert.equal(f.unseen(), false);
  f.put('a.md');
  assert.equal(f.unseen(), true);
});

test('a listing taken again later in the sync does not make what came since the first one seen', async () => {
  const f = await syncing('a.md');
  f.put('new.md');
  await f.sync.scan();
  assert.equal(f.unseen(), true);
});

test('a shell that cannot list or date files is passed on as it is, and a sync that listed nothing leaves nothing unseen', async () => {
  const { disk, now } = folder('a.md');
  const old = watched({ scan: disk.scan, read: disk.read, write: disk.write, remove: disk.remove } as VaultDisk);
  assert.equal(old.disk.folders, undefined);
  assert.equal(old.disk.setTimes, undefined);
  assert.equal(old.unseen(now()), false);
});
