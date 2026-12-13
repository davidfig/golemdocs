// Which documents changed since the person last saw them (src/unread.ts, docs/unread.md), and the vault's same-bytes carry-over.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pairReplaced } from '../src/desktop/vaultSync.ts';
import type { Folder } from '../src/folders.ts';
import type { LibraryEntry } from '../src/sync.ts';
import { applyMarks, commentKey, commentSeen, foldersWithUnread, isUnreadEntry, isUnreadVersion, lastSeenVersion, NOTHING_KEPT, onOwnUpload, takeOwnChange, uploaded, UnreadStore, updatesOf, wroteFromOutside, type SeenState } from '../src/unread.ts';

const state = (marks: Record<string, number> = {}, before = 1000): SeenState => ({ kept: true, before, marks, stamp: 0 });

const entry = (id: string, updatedAt: number, folderId: string | null = null, extra: Partial<LibraryEntry> = {}): LibraryEntry =>
  ({
    key: `k-${id}`,
    name: `${id}.md`,
    size: 1,
    updatedAt,
    local: null,
    cloud: { id, name: `${id}.md`, size: 1, updatedAt, folderId } as LibraryEntry['cloud'],
    state: 'cloud-only',
    folderId,
    ...extra,
  }) as LibraryEntry;

test('a document is unread when it changed after the version last seen, or after the baseline when never marked', () => {
  const s = state({ a: 1500, b: 0, e: -1200 });
  assert.equal(isUnreadVersion(s, 'a', 1500), false);
  assert.equal(isUnreadVersion(s, 'a', 1501), true);
  // Marked unread on purpose: unread whatever its version.
  assert.equal(isUnreadVersion(s, 'b', 1), true);
  assert.equal(isUnreadVersion(s, 'e', 1), true);
  // What was last seen stays known through a mark as unread (not through one from before that was kept).
  assert.equal(lastSeenVersion(s, 'e'), 1200);
  assert.equal(lastSeenVersion(s, 'a'), 1500);
  assert.equal(lastSeenVersion(s, 'b'), undefined);
  assert.equal(lastSeenVersion(s, 'c'), 1000);
  // Never marked: the baseline decides.
  assert.equal(isUnreadVersion(s, 'c', 900), false);
  assert.equal(isUnreadVersion(s, 'c', 1001), true);
  // A mark older than the baseline counts as the baseline.
  assert.equal(isUnreadVersion(state({ d: 10 }), 'd', 500), false);
  // Nothing kept (signed out, no sync): nothing is unread.
  assert.equal(isUnreadVersion(NOTHING_KEPT, 'a', 1e12), false);
});

test('only a document in the account can be unread', () => {
  const s = state();
  assert.equal(isUnreadEntry(s, entry('a', 2000)), true);
  assert.equal(isUnreadEntry(s, { ...entry('a', 2000), cloud: null }), false);
  assert.equal(isUnreadEntry(s, { ...entry('a', 2000), vault: { path: 'x.mp4' } }), false);
});

test('a folder holding an unread document, at any depth, is marked; others are not', () => {
  const folders: Folder[] = [
    { id: 'top', name: 'Top', parentId: null },
    { id: 'mid', name: 'Mid', parentId: 'top' },
    { id: 'other', name: 'Other', parentId: null },
  ] as Folder[];
  const found = foldersWithUnread(state({ seen: 3000 }), folders, [entry('new', 2000, 'mid'), entry('seen', 3000, 'other')]);
  assert.deepEqual([...found].sort(), ['mid', 'top']);
  assert.equal(foldersWithUnread(NOTHING_KEPT, folders, [entry('new', 2000, 'mid')]).size, 0);
});

test('a document, or anything in a folder, whose updates are not tracked is never unread', () => {
  const folders = [
    { id: 'top', name: 'Top', parentId: null },
    { id: 'mid', name: 'Mid', parentId: 'top' },
  ] as Folder[];
  const docs = [entry('a', 2000, 'mid'), entry('b', 2000)];
  const unreadWith = (muted: string[]) => docs.filter((d) => isUnreadEntry({ ...state(), muted }, d, folders)).map((d) => d.cloud!.id);
  assert.deepEqual(unreadWith([]), ['a', 'b']);
  assert.deepEqual(unreadWith(['b']), ['a']);
  assert.deepEqual(unreadWith(['top']), ['b']);
  assert.equal(foldersWithUnread({ ...state(), muted: ['top'] }, folders, docs).size, 0);
  // Marked unread by hand: still not.
  assert.equal(isUnreadEntry({ ...state({ b: -5 }), muted: ['b'] }, docs[1]!, folders), false);
  const of = (muted: string[], id: string, parent: string | null) => updatesOf({ ...state(), muted }, id, parent, folders);
  assert.equal(of([], 'a', 'mid'), 'on');
  assert.equal(of(['a'], 'a', 'mid'), 'off');
  assert.equal(of(['top'], 'top', null), 'off');
  assert.equal(of(['a', 'top'], 'a', 'mid'), folders[0]);
});

test('turning updates off and on shows at once and goes to the account; a document made again keeps the choice', async () => {
  const { store, posts, restore } = storeWithServer(state());
  try {
    await store.load();
    store.setTracked('a', false);
    assert.equal(store.isUnread(entry('a', 2000)), false);
    await store.flush();
    assert.equal(store.isUnread(entry('a', 2000)), false);
    store.carryOver([{ from: 'a', fromVersion: 2000, to: 'a2', toVersion: 2100 }]);
    assert.equal(store.isUnread(entry('a2', 2100)), false);
    await store.flush();
    store.setTracked('a', true);
    assert.equal(store.isUnread(entry('a', 2000)), true);
    await store.flush();
    assert.deepEqual(posts, [{ mute: ['a'] }, { mute: ['a2'] }, { unmute: ['a'] }]);
    assert.equal(store.isUnread(entry('a', 2000)), true);
  } finally {
    restore();
  }
});

test('marks made here apply as the server would: forward only, unread until seen again', () => {
  const s = state({ a: 1500, d: -900 });
  const after = applyMarks(s, new Map([['a', 1200], ['b', 1700]]), new Set(['c', 'a', 'd']));
  // Unread keeps what was seen as its opposite (the baseline, for one never marked).
  assert.deepEqual(after.marks, { a: -1500, b: 1700, c: -1000, d: -900 });
  assert.deepEqual(applyMarks(after, new Map([['a', 1600]]), new Set()).marks.a, 1600);
  assert.equal(applyMarks(s, new Map(), new Set()), s);
});

test('a move the vault could not follow keeps the document read; two files alike are left alone', () => {
  assert.deepEqual(pairReplaced([{ id: 'old', hash: 'h1', version: 5 }], [{ id: 'new', hash: 'h1', version: 9 }, { id: 'other', hash: 'h2', version: 9 }]), [{ from: 'old', fromVersion: 5, to: 'new', toVersion: 9 }]);
  assert.deepEqual(pairReplaced([{ id: 'a', hash: 'h', version: 1 }, { id: 'b', hash: 'h', version: 1 }], [{ id: 'n', hash: 'h', version: 2 }]), []);
  assert.deepEqual(pairReplaced([{ id: 'a', hash: 'h', version: 1 }], [{ id: 'n', hash: 'h', version: 2 }, { id: 'm', hash: 'h', version: 2 }]), []);
});

/** A store against a fake /api/seen that answers as the server does. */
function storeWithServer(start: SeenState, host: Partial<ConstructorParameters<typeof UnreadStore>[0]> = {}) {
  let kept = start;
  const posts: unknown[] = [];
  const comments = new Map<string, Set<string>>();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    if (input.startsWith('/api/seen/comments')) {
      let doc = new URL(input, 'http://x').searchParams.get('doc') ?? '';
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { doc: string; keys: string[] };
        posts.push({ comments: body });
        doc = body.doc;
        const set = comments.get(doc) ?? new Set();
        for (const key of body.keys) set.add(key);
        comments.set(doc, set);
      }
      return new Response(JSON.stringify({ kept: true, doc, recorded: comments.has(doc), keys: [...(comments.get(doc) ?? [])] }), { status: 200 });
    }
    if (input === '/api/seen' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { read?: { id: string; version: number }[]; unread?: string[]; all?: boolean; mute?: string[]; unmute?: string[] };
      posts.push(body);
      if (body.all) kept = { ...kept, before: 99_999, marks: {} };
      kept = applyMarks(kept, new Map((body.read ?? []).map((r) => [r.id, r.version])), new Set(body.unread ?? []));
      if (body.mute || body.unmute) kept = { ...kept, muted: [...(kept.muted ?? []), ...(body.mute ?? [])].filter((id) => !body.unmute?.includes(id)) };
    }
    return new Response(JSON.stringify(kept), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const store = new UnreadStore({ active: () => true, changed: () => {}, ...host });
  return { store, posts, comments, restore: () => (globalThis.fetch = realFetch) };
}

test('the person’s own upload is seen, unless it was based on a change they hadn’t seen, or the AI wrote it', async () => {
  const { store, posts, restore } = storeWithServer(state({ agent: 0 }));
  try {
    await store.load();
    onOwnUpload((doc, base) => store.ownSave(doc, base));
    uploaded({ id: 'mine', updatedAt: 2000 }, 900, takeOwnChange('local-1'));
    // Merged with an agent's change that is still unread: it stays unread.
    uploaded({ id: 'agent', updatedAt: 2100 }, 2050, takeOwnChange('local-2'));
    wroteFromOutside('local-3');
    uploaded({ id: 'byAi', updatedAt: 2200 }, undefined, takeOwnChange('local-3'));
    await store.flush();
    assert.deepEqual(posts, [{ read: [{ id: 'mine', version: 2000 }] }]);
    assert.equal(store.isUnread(entry('mine', 2000)), false);
    assert.equal(store.isUnread(entry('agent', 2100)), true);
    assert.equal(store.isUnread(entry('byAi', 2200)), true);
    // Only once: opened, and changed by the person, its next upload is theirs again.
    store.markRead([{ id: 'byAi', version: 2200 }]);
    uploaded({ id: 'byAi', updatedAt: 2300 }, 2200, takeOwnChange('local-3'));
    assert.equal(store.isUnread(entry('byAi', 2300)), false);
    // An upload that fails gives the flag back (library.ts); one taken is not taken twice.
    wroteFromOutside('local-4');
    assert.equal(takeOwnChange('local-4'), false);
    assert.equal(takeOwnChange('local-4'), true);
  } finally {
    onOwnUpload(null);
    restore();
  }
});

test('marking read sends only what moves a mark; unread and all go to the account', async () => {
  const { store, posts, restore } = storeWithServer(state({ a: 3000 }));
  try {
    await store.load();
    store.markRead([{ id: 'a', version: 2000 }, { id: 'old', version: 500 }]);
    await store.flush();
    assert.deepEqual(posts, []);
    store.markUnread(['a']);
    assert.equal(store.isUnread(entry('a', 3000)), true);
    await store.flush();
    store.markAllRead();
    assert.equal(store.isUnread(entry('a', 3000)), false);
    await store.flush();
    assert.deepEqual(posts, [{ unread: ['a'] }, { all: true }]);
    assert.equal(store.state.before, 99_999);
  } finally {
    restore();
  }
});

test('a comment’s key is its author, date and text: the same wherever it is read, new when edited', () => {
  const reply = { author: '@Claude', date: '2026-12-05T09:12:00Z', text: 'On it.' };
  assert.equal(commentKey(reply), commentKey({ author: 'claude', date: ' 2026-12-05T09:12:00Z', text: 'On  it.\n' }));
  assert.notEqual(commentKey(reply), commentKey({ ...reply, text: 'Ferries leave at 7:30.' }));
  assert.notEqual(commentKey(reply), commentKey({ ...reply, date: '2026-12-05T09:20:00Z' }));
  assert.match(commentKey(reply), /^[0-9a-z]{1,32}$/);
});

test('which comments count as seen without a look', () => {
  const none = { recorded: false, keys: new Set<string>() };
  const kept = { recorded: true, keys: new Set<string>() };
  const at = (iso: string) => Date.parse(iso);
  const answer = { author: 'Claude', date: '2026-12-05T09:00:00Z', text: 'Done.' };
  // Mine never counts; recorded does.
  assert.equal(commentSeen({ ...answer, author: '@David' }, kept, undefined, 5, 0, 'David'), true);
  assert.equal(commentSeen(answer, { recorded: true, keys: new Set([commentKey(answer)]) }, undefined, 5, 0, 'David'), true);
  // The document unchanged since it was seen.
  assert.equal(commentSeen(answer, kept, 500, 500, 0, 'David'), true);
  // Dated after what was seen: new; before it, or before the baseline: seen.
  assert.equal(commentSeen(answer, kept, at('2026-12-05T08:00:00Z'), at('2026-12-05T09:01:00Z'), 0, 'David'), false);
  assert.equal(commentSeen(answer, kept, at('2026-12-05T10:00:00Z'), at('2026-12-05T11:00:00Z'), 0, 'David'), true);
  assert.equal(commentSeen(answer, kept, 0, at('2026-12-05T11:00:00Z'), at('2026-12-06T00:00:00Z'), 'David'), true);
  // No date: seen in a document with no record yet, new in one that has one.
  assert.equal(commentSeen({ author: 'Ann', text: 'Hm.' }, none, undefined, 5, 0, 'David'), true);
  assert.equal(commentSeen({ author: 'Ann', text: 'Hm.' }, kept, undefined, 5, 0, 'David'), false);
});

test('an agent’s new reply is new until looked at, holds the document unread, and an edited reply is new again', async () => {
  const opened = Date.parse('2026-12-05T08:00:00Z');
  const now = Date.parse('2026-12-05T10:00:00Z');
  const { store, posts, comments, restore } = storeWithServer(state({ doc: opened }, 0), { me: () => 'David', version: () => now });
  try {
    await store.load();
    // Opened: the open document is marked read at its newest version, as main.ts does.
    store.markRead([{ id: 'doc', version: now }]);
    const question = { id: 'c1', author: '@David', date: '2026-12-04T18:00:00Z', text: '@ai what are the summer times?' };
    const old = { id: 'c0', author: 'Ann', date: '2026-12-01T10:00:00Z', text: 'Looks good.' };
    const reply = { id: 'c2', author: '@Claude', date: '2026-12-05T09:12:00Z', text: 'On it.' };
    // Nothing shows as new before the account's record is read.
    assert.deepEqual([...store.unreadComments('doc', [old, question, reply])], []);
    store.trackComments('doc', [old, question, reply]);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual([...store.unreadComments('doc', [old, question, reply])], ['c2']);
    // Held unread, on every device, while it is new.
    assert.equal(store.isUnread(entry('doc', now)), true);
    await store.flush();
    // The old comment, seen without a look, is recorded so it stays seen.
    assert.ok(comments.get('doc')!.has(commentKey(old)));
    assert.ok(!comments.get('doc')!.has(commentKey(reply)));

    store.markCommentsSeen('doc', [reply]);
    assert.deepEqual([...store.unreadComments('doc', [old, question, reply])], []);
    assert.equal(store.isUnread(entry('doc', now)), false);
    await store.flush();
    assert.ok(comments.get('doc')!.has(commentKey(reply)));

    // The agent turns "On it." into its answer: a new comment.
    const answer = { ...reply, date: '2026-12-05T09:40:00Z', text: 'Ferries leave at 7:30, 11:00 and 16:45.' };
    store.trackComments('doc', [old, question, answer]);
    assert.deepEqual([...store.unreadComments('doc', [old, question, answer])], ['c2']);
    assert.equal(store.isUnread(entry('doc', now)), true);
    // Opening it again (main.ts marks it read) doesn't let it go while the answer is new; on another device read since, it is held again.
    store.markRead([{ id: 'doc', version: now }]);
    assert.equal(store.isUnread(entry('doc', now)), true);
    assert.equal(lastSeenVersion(store.state, 'doc'), now);
    // Mark as Read by hand sees its comments too.
    store.markReadByHand([{ id: 'doc', version: now }]);
    assert.deepEqual([...store.unreadComments('doc', [old, question, answer])], []);
    assert.equal(store.isUnread(entry('doc', now)), false);
    await store.flush();
    assert.ok(posts.length > 0);
  } finally {
    restore();
  }
});

test('comments in an encrypted document are not kept', async () => {
  const { store, posts, restore } = storeWithServer(state({}, 0), { me: () => 'David', encrypted: () => true });
  try {
    await store.load();
    const c = { id: 'c', author: 'Claude', date: '2030-01-01T00:00:00Z', text: 'Secret.' };
    store.trackComments('doc', [c]);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual([...store.unreadComments('doc', [c])], []);
    await store.flush();
    assert.deepEqual(posts, []);
  } finally {
    restore();
  }
});

test('the first look reads the library again, since a save may have come between its listing and the look', async () => {
  const realFetch = globalThis.fetch;
  let changes = 5;
  globalThis.fetch = (async () => new Response(JSON.stringify({ changes, seen: 1 }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
  try {
    let refreshed = 0;
    const store = new UnreadStore({ active: () => true, changed: () => void refreshed++ });
    await store.look();
    assert.equal(refreshed, 1, 'the first look has no count to compare with, so it reads the library again');
    await store.look();
    assert.equal(refreshed, 1, 'nothing changed since');
    changes = 6;
    await store.look();
    assert.equal(refreshed, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});
