// Folders made by path (folderOps.ts folderAtPath): two saves into the same new path, in this session, another tab or another
// session of the account, end up with one folder, not one each.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeIndexedDB } from './fakeIndexedDB.ts';
import type { Folder } from '../src/folders.ts';

(globalThis as { indexedDB: unknown }).indexedDB = fakeIndexedDB();

// The account's folders, as the server keeps them: a `reuse` folder answers the one of that name already there.
const account: Folder[] = [];
const puts: any[][] = [];
globalThis.fetch = (async (input: unknown, init?: { method?: string; body?: string }) => {
  const url = String(input);
  const body = init?.body ? JSON.parse(init.body) : undefined;
  if (url.endsWith('/api/folders') && init?.method === 'PUT') {
    puts.push(body.folders);
    // Answered a little later, so saves made together are in flight together.
    await new Promise((r) => setTimeout(r, 5));
    const ok = body.folders.map((f: any) => {
      const same = f.reuse && account.find((a) => a.parentId === f.parentId && a.name.toLowerCase() === f.name.toLowerCase());
      if (same) return same;
      const made = { id: f.id, name: f.name, parentId: f.parentId, createdAt: 1, updatedAt: 1 };
      account.push(made);
      return made;
    });
    return Response.json({ ok, failed: [] });
  }
  return Response.json([]);
}) as typeof fetch;

const { folderAtPath } = await import('../src/folderOps.ts');
const { childNamed } = await import('../src/folders.ts');
const { listLocalFolders } = await import('../src/storage/local.ts');

/** A session's view of the folders: what it knows, and what it is told it made. */
function session(start: readonly Folder[] = []) {
  const folders = [...start];
  return { folders, known: () => folders, made: (f: Folder) => void folders.push(f) };
}

test('childNamed finds a folder by name as paths compare names, the oldest of two', () => {
  const f = (id: string, name: string, parentId: string | null, createdAt: number): Folder => ({ id, name, parentId, createdAt, updatedAt: 0 });
  const folders = [f('b', 'AI', null, 2), f('a', 'ai', null, 1), f('c', 'AI', 'b', 0), f('d', 'My_Notes', null, 0)];
  assert.equal(childNamed(folders, null, ' Ai ')?.id, 'a');
  assert.equal(childNamed(folders, 'b', 'ai')?.id, 'c');
  assert.equal(childNamed(folders, null, 'my notes')?.id, 'd');
  assert.equal(childNamed(folders, null, 'Other'), undefined);
});

test('two saves into the same new path in one session make each folder once', async () => {
  puts.length = 0;
  const one = session();
  const [a, b] = await Promise.all([folderAtPath(true, ['AI', 'Conversations'], null, one.known, one.made), folderAtPath(true, ['AI', 'Conversations'], null, one.known, one.made)]);
  assert.equal(a, b);
  assert.equal(puts.length, 2, 'one request per folder');
  assert.deepEqual(one.folders.map((f) => f.name), ['AI', 'Conversations']);
  assert.ok(puts.every((p) => p[0].reuse === true));
});

test('a session that has not heard of a folder another one made is given that folder', async () => {
  const other = session();
  const at = await folderAtPath(true, ['ai', 'Conversations'], null, other.known, other.made);
  const first = account.find((f) => f.name === 'Conversations')!;
  assert.equal(at, first.id);
  assert.deepEqual(other.folders.map((f) => f.id), [account.find((f) => f.name === 'AI')!.id, first.id]);
  // A folder it already knows is used without asking.
  puts.length = 0;
  assert.equal(await folderAtPath(true, ['AI', 'Conversations'], null, other.known, other.made), first.id);
  assert.equal(puts.length, 0);
});

test('signed out, two tabs saving into the same new path share the folders kept in this browser', async () => {
  const tab1 = session();
  const tab2 = session();
  const at1 = await folderAtPath(false, ['Notes', 'Daily'], null, tab1.known, tab1.made);
  const at2 = await folderAtPath(false, ['Notes', 'Daily'], null, tab2.known, tab2.made);
  assert.equal(at1, at2);
  assert.equal((await listLocalFolders()).length, 2);
});
