// What File › Download All reads for its ZIP (src/storage/archiveGather.ts): everything it can, and what it left out.
// Run: node --test test/*.test.ts

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { knowFolders, LockedError } from '../src/encryption/session.ts';
import { downloadHeard, downloadOnce, downloadWaitsUntil } from '../src/library.ts';
import { gatherDocuments as gather, isEncryptedEntry, type Gathered, type GatheredDocument, type GatherSources } from '../src/storage/archiveGather.ts';
import type { LibraryEntry, SyncState } from '../src/sync.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const doc = (name: string, text = name, encrypted = false): GatheredDocument => ({ name, bytes: bytes(text), encrypted });

function entry(name: string, state: SyncState, more: Partial<LibraryEntry> = {}): LibraryEntry {
  const here = state !== 'cloud-only';
  const there = state !== 'local-only' && state !== 'unknown';
  const unsent = state === 'local-only' || state === 'local-ahead' || state === 'conflict';
  return {
    key: name,
    name,
    size: 1,
    updatedAt: 2,
    folderId: null,
    state,
    local: here ? { id: `here:${name}`, name, size: 1, updatedAt: 2, ...(there && { cloudId: `there:${name}`, cloudSyncedAt: unsent ? 1 : 2 }) } : null,
    cloud: there ? ({ id: `there:${name}`, name, size: 1, updatedAt: 2, createdAt: 1 } as LibraryEntry['cloud']) : null,
    ...more,
  };
}

/** Copies by id; one that is an error is thrown, one missing is damaged here and not to be had from the account. */
const sources = (copies: Record<string, GatheredDocument | Error>): GatherSources => {
  const get = async (id: string) => {
    const copy = copies[id];
    if (copy instanceof Error) throw copy;
    return copy ?? null;
  };
  return {
    saved: get,
    download: async (cloud) => {
      const copy = await get(cloud.id);
      if (!copy) throw new TypeError('Failed to fetch');
      return copy;
    },
  };
};

/** `gather`, with the documents it hands over listed in `docs`. */
async function gatherDocuments(entries: LibraryEntry[], from: GatherSources, encrypted: boolean, options: { signal?: AbortSignal; stalledMs?: number } = {}): Promise<(Gathered & { docs: GatheredDocument[] }) | null> {
  const docs: GatheredDocument[] = [];
  const got = await gather(entries, from, { encrypted, signal: new AbortController().signal, take: async (_, doc) => void docs.push(doc), ...options });
  return got && { ...got, docs };
}

const texts = (docs: readonly { name: string; bytes: ArrayBuffer | Uint8Array }[]) => docs.map((d) => `${d.name}=${new TextDecoder().decode(d.bytes)}`);

test('a readable copy of a document encrypted on another device is left out with the encrypted ones', async () => {
  const copy = entry('Real name', 'synced');
  copy.local!.encryptedThere = 'key';
  const got = await gatherDocuments([entry('a', 'local-only'), copy], sources({ 'here:a': doc('a'), 'here:Real name': doc('Real name') }), false);
  assert.deepEqual([texts(got!.docs), got!.encrypted], [['a=a'], 1]);
});

test('a locked document is counted, never named, and the rest are read', async () => {
  const locked = entry('Encrypted document', 'synced', { encrypted: true, locked: true });
  const got = await gatherDocuments([entry('a', 'local-only'), locked, entry('b', 'local-only')], sources({ 'here:a': doc('a'), 'here:Encrypted document': new LockedError(), 'here:b': doc('b') }), true);
  assert.deepEqual(texts(got!.docs), ['a=a', 'b=b']);
  assert.equal(got!.encrypted, 1);
  assert.deepEqual([got!.failed, got!.older], [[], []]);
});

test('encrypted documents are read only when they are wanted, also one encrypted since the list was made', async () => {
  const entries = [entry('open', 'synced', { encrypted: true }), entry('since', 'synced')];
  const from = sources({ 'here:open': doc('open', 'open', true), 'here:since': doc('since', 'since', true) });
  const without = await gatherDocuments(entries, from, false);
  assert.deepEqual([without!.docs, without!.encrypted, without!.failed], [[], 2, []]);
  assert.deepEqual(texts((await gatherDocuments(entries, from, true))!.docs), ['open=open', 'since=since']);
});

test('a document encrypted and locked elsewhere is not replaced by the readable copy still here', async () => {
  const got = await gatherDocuments([entry('a', 'cloud-ahead')], sources({ 'there:a': new LockedError(), 'here:a': doc('a', 'readable') }), true);
  assert.deepEqual([got!.docs, got!.encrypted], [[], 1]);
});

test('a damaged copy comes from the account; one that is nowhere to be had is named', async () => {
  const got = await gatherDocuments([entry('a', 'synced'), entry('b', 'local-only'), entry('c', 'cloud-only'), entry('d', 'cloud-only')], sources({ 'there:a': doc('a'), 'there:d': doc('d') }), true);
  assert.deepEqual(texts(got!.docs), ['a=a', 'd=d']);
  assert.deepEqual([got!.failed, got!.older], [['b', 'c'], []]);
});

test('the newest version is read, and an older one is said to be older', async () => {
  const copies = { 'here:a': doc('a', 'old'), 'there:a': doc('a', 'new') };
  assert.deepEqual(texts((await gatherDocuments([entry('a', 'cloud-ahead')], sources(copies), true))!.docs), ['a=new']);
  assert.deepEqual(texts((await gatherDocuments([entry('a', 'local-ahead')], sources({ 'here:a': doc('a', 'new'), 'there:a': doc('a', 'old') }), true))!.docs), ['a=new']);
  const offline = await gatherDocuments([entry('a', 'cloud-ahead')], sources({ 'here:a': doc('a', 'old') }), true);
  assert.deepEqual([texts(offline!.docs), offline!.older], [['a=old'], ['a']]);
  const damaged = await gatherDocuments([entry('a', 'local-ahead')], sources({ 'there:a': doc('a', 'old') }), true);
  assert.deepEqual([texts(damaged!.docs), damaged!.older], [['a=old'], ['a']]);
});

test('a name given here that the account has not got yet is kept', async () => {
  const e = entry('new name', 'cloud-ahead');
  e.local!.nameUnsent = true;
  assert.deepEqual(texts((await gatherDocuments([e], sources({ 'there:new name': doc('old name', 'x') }), true))!.docs), ['new name=x']);
});

test('files only in the vault folder are listed apart, and stopping gives nothing', async () => {
  const film = entry('film.mp4', 'local-only', { local: null, vault: { path: 'film.mp4' } });
  assert.deepEqual((await gatherDocuments([film], sources({}), true))!.vault, ['film.mp4']);
  assert.equal(await gatherDocuments([film], sources({}), true, { signal: AbortSignal.abort() }), null);
});

test('one changed here and in the account goes in twice, this browser’s as a conflicted copy; with only one to be had, it says so', async () => {
  const copies = { 'here:a.md': doc('a.md', 'mine'), 'there:a.md': doc('a.md', 'theirs') };
  const both = await gatherDocuments([entry('a.md', 'conflict')], sources(copies), true);
  assert.deepEqual([texts(both!.docs), both!.older, both!.taken], [['a.md=theirs', 'a (conflicted copy).md=mine'], [], 1]);
  for (const id of ['here:a.md', 'there:a.md'] as const) {
    const one = await gatherDocuments([entry('a.md', 'conflict')], sources({ [id]: copies[id] }), true);
    assert.deepEqual([one!.docs.map((d) => d.name), one!.older], [['a.md'], ['a.md']]);
  }
  const locked = await gatherDocuments([entry('a.md', 'conflict')], sources({ ...copies, 'there:a.md': new LockedError() }), true);
  assert.deepEqual([locked!.docs, locked!.encrypted], [[], 1]);
});

test('a readable document in an encrypted folder counts as encrypted: left out, no hidden folder name goes in', async () => {
  knowFolders([{ id: 'top', parentId: null, encrypted: true }, { id: 'sub', parentId: 'top', encrypted: true }]);
  const inside = entry('a', 'synced', { folderId: 'sub' });
  assert.equal(isEncryptedEntry(inside), true);
  const got = await gatherDocuments([inside, entry('b', 'synced')], sources({ 'here:a': doc('a'), 'here:b': doc('b') }), false);
  assert.deepEqual([texts(got!.docs), got!.encrypted], [['b=b'], 1]);
  knowFolders([]);
});

const never = new Promise<never>(() => undefined);

test('a download nothing comes of is given up, and after a few the account is not asked again; one that is slow but moving is not', async () => {
  let asked = 0;
  const stalled = { saved: async () => null, download: () => (asked++, never) };
  const got = await gatherDocuments(['a', 'b', 'c', 'd', 'e'].map((n) => entry(n, 'cloud-only')), stalled, true, { stalledMs: 20 });
  assert.deepEqual([got!.failed, asked], [['a', 'b', 'c', 'd', 'e'], 3]);
  const slow = { saved: async () => null, download: () => new Promise<GatheredDocument>((r) => setTimeout(() => r(doc('a')), 150)), heard: () => performance.now() };
  assert.deepEqual(texts((await gatherDocuments([entry('a', 'cloud-only')], slow, true, { stalledMs: 40 }))!.docs), ['a=a']);
});

test('stopping works at once, while a document is read and while it is taken', async () => {
  for (const options of [{ download: () => never }, { download: async () => doc('a'), take: () => never }]) {
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 10);
    const got = await gather([entry('a', 'cloud-only')], { saved: async () => null, download: options.download }, { encrypted: true, signal: abort.signal, take: options.take ?? (async () => undefined) });
    assert.equal(got, null);
  }
});

test('only stalls in a row stop asking the account: any answer, a refusal too, starts the count again', async () => {
  const asked: string[] = [];
  const answers: Record<string, () => Promise<GatheredDocument>> = { c: () => Promise.reject(new Error('500')), e: async () => doc('e') };
  const from = { saved: async () => null, download: (cloud: { name: string }) => (asked.push(cloud.name), answers[cloud.name]?.() ?? never) };
  const got = await gatherDocuments(['a', 'b', 'c', 'd', 'e'].map((n) => entry(n, 'cloud-only')), from, true, { stalledMs: 20 });
  assert.deepEqual([texts(got!.docs), got!.failed, asked.length], [['e=e'], ['a', 'b', 'c', 'd'], 5]);
});

test('a server that asks to wait has not stalled, and Cancel works meanwhile', async () => {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => (++calls % 2 ? new Response('', { status: 429, headers: { 'retry-after': '1' } }) : new Response('came'));
  try {
    const from = { saved: async () => null, download: async (cloud: { id: string }) => ({ name: 'a', bytes: await downloadOnce(cloud), encrypted: false }), heard: (id: string) => downloadWaitsUntil(id) ?? downloadHeard(id) };
    assert.deepEqual(texts((await gatherDocuments([entry('a', 'cloud-only')], from, true, { stalledMs: 100 }))!.docs), ['a=came']);
    const abort = new AbortController();
    setTimeout(() => abort.abort(), 50);
    const start = performance.now();
    assert.equal(await gatherDocuments([entry('b', 'cloud-only')], from, true, { signal: abort.signal }), null);
    assert.ok(performance.now() - start < 500);
  } finally {
    globalThis.fetch = real;
  }
});

test('one in conflict whose two copies hold the same goes in once', async () => {
  const got = await gatherDocuments([entry('a.md', 'conflict')], sources({ 'here:a.md': doc('a.md', 'same'), 'there:a.md': doc('a.md', 'same') }), true);
  assert.deepEqual([texts(got!.docs), got!.older], [['a.md=same'], []]);
});
