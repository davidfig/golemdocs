// What the version history dialog shows and does (src/history.ts): this browser's and the account's versions as one list, and the name a
// restored document is given. The storage underneath is tested in localHistory.test.ts and the server's side in server/test/history.test.ts.

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { isSealedName, REFUSED_VERSION } from '@golemdocs/ops';
import { createKey, lock, newKey, sealNameWith, unlock } from '../src/encryption/session.ts';
import { loadHistory, restoredName, type HistoryDeps } from '../src/history.ts';
import { loadLocale } from '../src/i18n/index.ts';

// An open key starts the idle lock's timer, which would keep the run going after a failed test.
afterEach(() => lock());

const deps = (device: { version: number; size: number; name: string | null }[] | Error, account: { version: number; size: number; name: string | null }[] | Error): HistoryDeps => ({
  listLocal: async () => {
    if (device instanceof Error) throw device;
    return device;
  },
  listCloud: async () => {
    if (account instanceof Error) throw account;
    return account;
  },
});

test('this browser’s versions and the account’s are one list, newest first, each saying where it is', async () => {
  const { entries, unreachable } = await loadHistory(
    { localId: 'a', cloudId: 'b' },
    deps([{ version: 100, size: 1, name: null }, { version: 300, size: 3, name: 'Sent' }], [{ version: 200, size: 2, name: null }]),
  );
  assert.deepEqual(entries.map((e) => [e.source, e.version, e.name]), [['device', 300, 'Sent'], ['account', 200, null], ['device', 100, null]]);
  assert.deepEqual(unreachable, []);
});

test('what the server called a save it refused shows in the person’s language', async () => {
  const shown = async () => (await loadHistory({ localId: null, cloudId: 'b' }, deps([], [{ version: 2, size: 1, name: REFUSED_VERSION }, { version: 1, size: 1, name: 'Mine' }]))).entries.map((e) => e.name);
  assert.deepEqual(await shown(), [REFUSED_VERSION, 'Mine']);
  await loadLocale('de');
  try {
    const [refused, named] = await shown();
    assert.match(refused!, /^Nicht gespeichert/);
    assert.equal(named, 'Mine');
  } finally {
    await loadLocale('en');
  }
});

test('a source that cannot be reached is reported and the other still shows', async () => {
  const offline = await loadHistory({ localId: 'a', cloudId: 'b' }, deps([{ version: 1, size: 1, name: null }], new Error('offline')));
  assert.deepEqual(offline.entries.map((e) => e.source), ['device']);
  assert.deepEqual(offline.unreachable, ['account']);
  const damaged = await loadHistory({ localId: 'a', cloudId: 'b' }, deps(new Error('storage'), [{ version: 1, size: 1, name: null }]));
  assert.deepEqual(damaged.entries.map((e) => e.source), ['account']);
  assert.deepEqual(damaged.unreachable, ['device']);
});

test('a document with no copy in the account asks only this browser, and one with no copy here only the account', async () => {
  const asked: string[] = [];
  const watching: HistoryDeps = {
    listLocal: async (id) => (asked.push(`local:${id}`), []),
    listCloud: async (id) => (asked.push(`cloud:${id}`), []),
  };
  await loadHistory({ localId: 'a', cloudId: null }, watching);
  await loadHistory({ localId: null, cloudId: 'b' }, watching);
  assert.deepEqual(asked, ['local:a', 'cloud:b']);
});

test('a restored document is named like the original, with when the version was saved, keeping its extension', () => {
  const name = restoredName('Report.docx', Date.UTC(2026, 9, 6, 14, 30), 'en');
  assert.match(name, /^Report \(.*2026.*\)\.docx$/);
  assert.match(restoredName('Notes', Date.UTC(2026, 0, 2), 'en'), /^Notes \(.*\)$/);
  assert.match(restoredName('.hidden', Date.UTC(2026, 0, 2), 'en'), /^\.hidden \(.*\)$/);
});

test('an encrypted document’s version names show opened while its key is entered, and as “Encrypted name” while it is not', async () => {
  const { text: first } = await createKey();
  const key = await newKey();
  const here = await sealNameWith(key, 'First');
  const inAccount = await sealNameWith(key, 'Sent');
  assert.ok(isSealedName(here) && isSealedName(inAccount));
  const target = { localId: 'a', cloudId: 'b' };
  const sealed = deps([{ version: 300, size: 3, name: here }, { version: 100, size: 1, name: null }], [{ version: 200, size: 2, name: inAccount }]);
  const shown = async (d: HistoryDeps) => (await loadHistory(target, d)).entries.map((e) => [e.name, !!e.locked]);
  assert.deepEqual(await shown(sealed), [['First', false], ['Sent', false], [null, false]]);
  lock();
  assert.deepEqual(await shown(sealed), [['Encrypted name', true], ['Encrypted name', true], [null, false]]);
  await unlock(first);
  assert.deepEqual(await shown(sealed), [['First', false], ['Sent', false], [null, false]]);
  lock();
});

test('a version kept here under an earlier key shows its name only once that key is entered', async () => {
  // The document has another key by now (or none): only the version itself says which one it was kept with (`LocalVersion.wrappedKey`).
  const { newPersonalKey, newItemKey, sealName } = await import('../src/encryption/crypto.ts');
  const { unlockVersions } = await import('../src/encryption/session.ts');
  const earlier = await newPersonalKey();
  const item = await newItemKey(earlier);
  const name = await sealName(item.keys, 'First');
  const kept = deps([{ version: 1, size: 1, name, wrappedKey: item.wrapped } as { version: number; size: number; name: string }], []);
  const { text: now } = await createKey();
  assert.ok(now);
  const only = async () => (await loadHistory({ localId: 'a', cloudId: null }, kept)).entries[0]!;
  assert.deepEqual([(await only()).name, (await only()).locked], ['Encrypted name', true]);
  // Another earlier key, though it opens another version kept here, is not taken for this one.
  const another = await newPersonalKey();
  const otherItem = await newItemKey(another);
  const both: HistoryDeps = { listLocal: async () => [...(await kept.listLocal('a')), { version: 2, size: 1, name: null, wrappedKey: otherItem.wrapped }], listCloud: async () => [] };
  const listed = (await loadHistory({ localId: 'a', cloudId: null }, both)).entries;
  assert.deepEqual(listed.map((e) => e.wrappedKey), [otherItem.wrapped, item.wrapped]);
  assert.equal(await unlockVersions(another.text, item.wrapped), 0);
  assert.equal(await unlockVersions(earlier.text, item.wrapped), 1);
  assert.deepEqual([(await only()).name, (await only()).locked], ['First', undefined]);
  lock();
});
