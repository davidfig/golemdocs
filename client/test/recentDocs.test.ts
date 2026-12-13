// The documents opened lately (recentDocs.ts): the list kept in this browser, and how it is put together with the account's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanList, mergeAnswer, noteOpen, pending, RecentDocs, resolve, without, type RecentItem } from '../src/recentDocs.ts';

const ids = (items: readonly RecentItem[]) => items.map((i) => i.cloud ?? i.local);

test('an open goes to the top, once, keeping every id the document is known by', () => {
  let items = noteOpen([], { local: 'a' }, 1);
  items = noteOpen(items, { local: 'b' }, 2);
  items = noteOpen(items, { cloud: 'C' }, 3);
  assert.deepEqual(ids(items), ['C', 'b', 'a']);
  // Opened again: to the top, not twice.
  items = noteOpen(items, { local: 'a' }, 4);
  assert.deepEqual(ids(items), ['a', 'C', 'b']);
  // Uploaded since: its cloud id joins the local one, and it is still one entry.
  items = noteOpen(items, { local: 'b', cloud: 'B' }, 5);
  assert.deepEqual(items[0], { local: 'b', cloud: 'B', at: 5 });
  assert.equal(items.length, 3);
  // A document with no id isn't noted.
  assert.equal(noteOpen(items, {}, 6).length, 3);
});

test('an open noted late keeps the later time, and an open already sent stays sent', () => {
  const items: RecentItem[] = [{ cloud: 'A', at: 10, sent: true }, { local: 'b', at: 5 }];
  // The same document, noted at an older time with a new id: no new open for the account.
  const linked = noteOpen(items, { local: 'a', cloud: 'A' }, 3);
  assert.deepEqual(linked[0], { local: 'a', cloud: 'A', at: 10, sent: true });
  // A local document given its cloud id: the account hasn't heard of it yet.
  const uploaded = noteOpen(items, { local: 'b', cloud: 'B' }, 5);
  assert.deepEqual(uploaded[1], { local: 'b', cloud: 'B', at: 5 });
  assert.deepEqual(pending({ items: uploaded }, 8).opened, [{ id: 'B', age: 3 }]);
});

test('only so many are kept', () => {
  let items: RecentItem[] = [];
  for (let n = 0; n < 10; n++) items = noteOpen(items, { local: `d${n}` }, n, 4);
  assert.deepEqual(ids(items), ['d9', 'd8', 'd7', 'd6']);
});

test('removing a document drops it by any of its ids', () => {
  const items: RecentItem[] = [{ local: 'a', cloud: 'A', at: 3 }, { local: 'b', at: 2 }, { cloud: 'C', at: 1 }];
  assert.deepEqual(ids(without(items, [{ cloud: 'A' }, { local: 'b' }])), ['C']);
});

test('the account’s answer: its documents on this clock, then what it hasn’t heard, and what only this browser has', () => {
  const list = {
    items: [
      { local: 'x', at: 900 }, // only in this browser
      { cloud: 'P', at: 950 }, // opened here, not sent yet
      { cloud: 'R', at: 100, sent: true }, // sent before; the account no longer lists it (removed on another device)
      { local: 'q', cloud: 'Q', at: 500, sent: true },
    ] as RecentItem[],
    removed: ['S'],
  };
  const answer = { kept: true, now: 10_000, opened: [{ id: 'S', at: 9990 }, { id: 'Q', at: 9500 }, { id: 'T', at: 9000 }] };
  const merged = mergeAnswer(list, answer, 1000);
  // T was opened elsewhere 1000 ms before the answer: 0 on this clock. Q keeps its local id.
  assert.deepEqual(merged, [
    { cloud: 'P', at: 950 },
    { local: 'x', at: 900 },
    { local: 'q', cloud: 'Q', at: 500, sent: true },
    { cloud: 'T', at: 0, sent: true },
  ]);
  // An account that keeps nothing (no sync): this browser's list stands.
  assert.deepEqual(mergeAnswer(list, { kept: false, opened: [], now: 0 }), list.items);
  // Cleared here, not yet told: the account's documents don't come back.
  assert.deepEqual(ids(mergeAnswer({ items: [], cleared: true }, answer, 1000)), []);
});

test('what to send: opens not sent, with how long ago, removals and a clear', () => {
  const list = { items: [{ cloud: 'A', at: 90 }, { local: 'b', at: 80 }, { cloud: 'C', at: 70, sent: true }] as RecentItem[], removed: ['D'], cleared: true };
  assert.deepEqual(pending(list, 100), { opened: [{ id: 'A', age: 10 }], remove: ['D'], clear: true });
});

test('shown: what the library still has, each document once, at most so many', () => {
  const library = [
    { key: 'k1', localId: 'a', cloudId: 'A' },
    { key: 'k2', localId: 'b', cloudId: null },
  ];
  const find = (i: RecentItem) => library.find((e) => (i.local && e.localId === i.local) || (i.cloud && e.cloudId === i.cloud));
  const items: RecentItem[] = [{ cloud: 'A', at: 5 }, { cloud: 'gone', at: 4 }, { local: 'a', at: 3 }, { local: 'b', at: 2 }];
  assert.deepEqual(
    resolve(items, find, (e) => e.key).map((r) => [r.entry.key, r.at]),
    [
      ['k1', 5],
      ['k2', 2],
    ],
  );
  assert.equal(resolve(items, find, (e) => e.key, 1).length, 1);
});

test('a stored list is cleaned of what isn’t one', () => {
  assert.deepEqual(cleanList(null), { items: [] });
  assert.deepEqual(cleanList({ items: [{ at: 1 }, { local: 'a', at: 'x' }, { local: 'a', at: 1, sent: true }, { cloud: 'B', at: 2, sent: true }], removed: ['C', 4], cleared: 'yes' }), {
    items: [
      { cloud: 'B', at: 2, sent: true },
      { local: 'a', at: 1 },
    ],
    removed: ['C'],
  });
});

/** A store with storage in memory, for whoever `who.owner` names. */
function store(who: { owner: string | null; active: boolean }) {
  const kept = new Map<string, string>();
  const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  return { recent: new RecentDocs({ owner: () => who.owner, active: () => who.active }, storage), storage };
}

test('each account has its own list, and signed out has another; signing in brings in what was opened signed out', () => {
  const who = { owner: null as string | null, active: false };
  const { recent, storage } = store(who);
  recent.opened({ local: 'guest-doc' }, 1);
  recent.opened({ local: 'other-guest-doc' }, 2);
  who.owner = 'alice';
  assert.deepEqual(recent.items, []);
  recent.opened({ local: 'alice-doc' }, 3);
  // Signed in: the guest documents now hers come in, at the time they were opened.
  recent.adoptGuest(['guest-doc']);
  assert.deepEqual(ids(recent.items), ['alice-doc', 'guest-doc']);
  who.owner = null;
  assert.deepEqual(ids(recent.items), ['other-guest-doc']);
  // Kept across a reload.
  who.owner = 'alice';
  const again = new RecentDocs({ owner: () => who.owner, active: () => false }, storage);
  assert.deepEqual(ids(again.items), ['alice-doc', 'guest-doc']);
});

test('Remove from Recent and Clear Recent are told to the account only where it keeps the list', () => {
  const who = { owner: 'alice' as string | null, active: false };
  const { recent } = store(who);
  recent.opened({ local: 'a', cloud: 'A' }, 1);
  recent.opened({ local: 'b' }, 2);
  recent.remove([{ local: 'a' }]);
  assert.deepEqual(ids(recent.items), ['b']);
  recent.clear();
  assert.deepEqual(recent.items, []);
});

test('one send at a time: an open made while Clear Recent is on its way goes after it, and is kept', async () => {
  const who = { owner: 'alice' as string | null, active: true };
  const { recent } = store(who);
  const bodies: Record<string, unknown>[] = [];
  const answers: ((r: Response) => void)[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((_input: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    return new Promise<Response>((done) => answers.push(done));
  }) as typeof fetch;
  const answer = (opened: { id: string; at: number }[]) => new Response(JSON.stringify({ kept: true, opened, now: Date.now() }), { status: 200 });
  try {
    recent.clear();
    const first = recent.flush();
    recent.opened({ local: 'x', cloud: 'X' });
    // Asked again while the clear is on its way: nothing more is sent yet.
    void recent.flush();
    assert.equal(bodies.length, 1);
    assert.deepEqual(bodies[0], { clear: true });
    answers[0](answer([]));
    await first;
    assert.deepEqual(ids(recent.items), ['X']);
    // Then the open goes, alone, without the clear.
    const second = recent.flush();
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].clear, undefined);
    assert.deepEqual((bodies[1].opened as { id: string }[]).map((o) => o.id), ['X']);
    answers[1](answer([{ id: 'X', at: Date.now() }]));
    await second;
    assert.deepEqual(ids(recent.items), ['X']);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a stored open with no real time is dropped', () => {
  assert.deepEqual(cleanList({ items: [{ cloud: 'A', at: 0 }, { cloud: 'B', at: -5 }, { cloud: 'C', at: 3 }] }).items.map((i) => i.cloud), ['C']);
});
