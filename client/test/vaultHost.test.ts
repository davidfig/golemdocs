// The account side of the vault sync (src/desktop/vaultHost.ts) against a stubbed server: what it sends or fetches is handed on
// to be kept as this browser's copy. Run: node --test test/vaultHost.test.ts

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { accountCloud, type KeepCopy } from '../src/desktop/vaultHost.ts';
import { notedOwn } from '../src/pages/ownBytes.ts';

let folderList: { id: string; name: string; parentId: string | null; createdAt: number; updatedAt: number }[] = [];
const sent: string[] = [];
const sentFolders: { id: string; name?: string; parentId?: string | null }[] = [];

globalThis.fetch = (async (input: unknown, init?: { method?: string }) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (method === 'GET' && url === '/api/documents') return json([{ id: 'd1', name: 'Notes.md', size: 2, createdAt: 1, updatedAt: 10 }]);
  if (method === 'GET' && url === '/api/folders') return json(folderList);
  if (method === 'PUT' && url === '/api/folders') {
    const { folders } = JSON.parse(String((init as { body?: string }).body)) as { folders: { id: string; name?: string; parentId?: string | null }[] };
    sentFolders.push(...folders);
    return json({ ok: folders, failed: [] });
  }
  if (method === 'GET' && url === '/api/documents/d1') return new Response(new Uint8Array([1, 2]), { headers: { 'x-document-origin': 'own' } });
  if (method !== 'GET') sent.push(`${method} ${decodeURIComponent(url)}`);
  if (method === 'PUT' && url.startsWith('/api/documents/d1')) return json({ role: 'owner', id: 'd1', name: 'Notes.md', size: 1, createdAt: 1, updatedAt: 11 });
  if (method === 'POST' && url.startsWith('/api/documents')) return json({ role: 'owner', id: 'd2', name: 'New.md', size: 1, createdAt: 1, updatedAt: 20 }, 201);
  return json({ error: 'not found' }, 404);
}) as typeof fetch;

test('downloads, saves and new documents are handed on with their name and the account’s time for them', async () => {
  const kept: { id: string; name: string; updatedAt: number; bytes: number[] }[] = [];
  const own: boolean[] = [];
  const keep: KeepCopy = async (cloud, bytes) => void (own.push(notedOwn(bytes)), kept.push({ ...cloud, bytes: [...bytes] }));
  const cloud = accountCloud(keep);
  await cloud.list();
  const downloaded = await cloud.download('d1');
  await cloud.replace('d1', new Uint8Array([3]));
  await cloud.create([], 'New.md', new Uint8Array([4]));
  assert.deepEqual(kept, [
    { id: 'd1', name: 'Notes.md', updatedAt: 10, bytes: [1, 2] },
    { id: 'd1', name: 'Notes.md', updatedAt: 11, bytes: [3] },
    { id: 'd2', name: 'New.md', updatedAt: 20, bytes: [4] },
  ]);
  assert.deepEqual(own, [true, true, true], 'the account said each is only the person’s own');
  // What is kept is a copy: the converter may take the downloaded bytes to its own thread.
  assert.deepEqual([...downloaded], [1, 2]);
});

test('a copy that can’t be kept never fails the sync', async () => {
  const cloud = accountCloud(async () => {
    throw new Error('storage blocked');
  });
  await cloud.list();
  assert.deepEqual([...(await cloud.download('d1'))], [1, 2]);
  assert.deepEqual(await cloud.replace('d1', new Uint8Array([3])), { updatedAt: 11 });
});

test('a folder moved in the vault is the same folder in the account, renamed and put in its new parent', async () => {
  folderList = [
    { id: 'work', name: 'Work', parentId: null, createdAt: 1, updatedAt: 1 },
    { id: 'julie', name: 'For Julie', parentId: 'work', createdAt: 1, updatedAt: 1 },
    { id: 'taken', name: 'Taken', parentId: null, createdAt: 1, updatedAt: 1 },
  ];
  sentFolders.length = 0;
  const cloud = accountCloud();
  await cloud.list();
  assert.equal(await cloud.moveFolder!(['Work', 'For Julie'], ['Work', 'Wonderland', 'For Julie']), true);
  const parent = sentFolders.find((f) => f.name === 'Wonderland')!;
  assert.equal(parent.parentId, 'work', 'the new parent is made');
  assert.deepEqual(sentFolders.at(-1), { id: 'julie', name: 'For Julie', parentId: parent.id });
  // Nothing at the old place any more, so it can't be moved twice; nor onto a folder that is there.
  assert.equal(await cloud.moveFolder!(['Work', 'For Julie'], ['Elsewhere']), false);
  assert.equal(await cloud.moveFolder!(['Work', 'Wonderland', 'For Julie'], ['Taken']), false);
  folderList = [];
});

test('a save says which version it was made from, and a conflicted copy goes beside its document under that name', async () => {
  const cloud = accountCloud();
  await cloud.list();
  sent.length = 0;
  await cloud.replace('d1', new Uint8Array([3]), 10);
  assert.deepEqual(await cloud.createCopy('d1', new Uint8Array([4])), { id: 'd2', name: 'Notes (conflicted copy).md', updatedAt: 20 });
  assert.deepEqual(sent, ['PUT /api/documents/d1?base=10&waits=1', 'POST /api/documents?name=Notes (conflicted copy).md&of=d1']);
  assert.equal(cloud.sealed!('d1'), false);
  sent.length = 0;
  await cloud.create([], 'Board.html', new Uint8Array([4]), 'gone');
  assert.deepEqual(sent, ['POST /api/documents?name=Board.html&of=gone'], 'so does one made again from the file of a deleted document');
});

test('a new file from the vault is looked at itself before it is sent, from where it will be', async () => {
  const { readableCopies } = await import('../src/library.ts');
  const before = readableCopies.toSend;
  const asked: unknown[] = [];
  readableCopies.toSend = async (note) => (asked.push(note), null);
  try {
    folderList = [{ id: 'work', name: 'Work', parentId: null, createdAt: 1, updatedAt: 1 }];
    const cloud = accountCloud();
    await cloud.list();
    await cloud.create(['Work'], 'New.md', new Uint8Array([4]));
    assert.deepEqual(asked, [{ name: 'New.md', folderId: 'work' }]);
  } finally {
    readableCopies.toSend = before;
    folderList = [];
  }
});
