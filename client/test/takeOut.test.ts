// When what ordinary documents and pages show of a newly encrypted document is taken out of them (src/encryption/takeOut.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { TakeOut } from '../src/encryption/takeOut.ts';
import { namesHidden, nameHashes } from '../src/live/hiddenTitles.ts';

interface Entry {
  key: string;
  name: string;
  path?: string;
  encrypted?: boolean;
  locked?: boolean;
  unsure?: boolean;
}

function device(storage = new Map<string, string>()) {
  const asked: string[] = [];
  const state: { done: boolean; stuck?: boolean; owner: string; during?: () => unknown; still?: () => boolean } = { done: true, owner: 'one' };
  const takeOut = new TakeOut<Entry>(
    {
      encrypted: (e) => e.encrypted === true,
      id: (e) => `id-${e.key}`,
      path: (e) => e.path ?? e.name,
      owner: () => state.owner,
      blocks: async (keys, still) => {
        asked.push(`blocks ${keys.join()}`);
        state.still = still;
        await state.during?.();
        return { done: state.done, leads: ['Host.md'], ...(state.stuck && { stuck: true }) };
      },
      pages: async (paths) => (asked.push(`pages ${paths.join()}`), true),
    },
    { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => void storage.set(k, v), removeItem: (k) => void storage.delete(k) },
    { quietMs: 1, againMs: 5 },
  );
  const list = async (...entries: Entry[]) => {
    takeOut.listed(entries);
    await takeOut.settled();
    return asked.splice(0);
  };
  return { takeOut, state, storage, list, asked };
}

const plain: Entry = { key: 'a', name: 'Secret.md' };
const sealed: Entry = { ...plain, encrypted: true };
const locked: Entry = { key: 'a', name: 'Encrypted document', encrypted: true, locked: true };
const other: Entry = { key: 'b', name: 'Plain.md' };

test('nothing is done or kept while nothing is encrypted', async () => {
  const { list, storage } = device();
  assert.deepEqual(await list(plain, other), []);
  assert.equal(storage.size, 0);
});

test('a document is looked at once when it is encrypted, not when it is locked, unlocked or listed again, nor after a reload', async () => {
  const { list, storage } = device();
  await list(plain, other);
  assert.deepEqual(await list(sealed, other), ['blocks a', 'pages Secret.md,Host.md']);
  for (const next of [sealed, locked, sealed, locked]) assert.deepEqual(await list(next, other), []);
  const again = device(storage);
  for (const next of [locked, sealed]) assert.deepEqual(await again.list(next, other), []);
  // Decrypted and encrypted again, it is new.
  await again.list(plain, other);
  assert.deepEqual(await again.list(sealed, other), ['blocks a', 'pages Secret.md,Host.md']);
});

test('one encrypted on another device is looked at though it is locked here, if its name was known', async () => {
  const { list } = device();
  await list(plain, other);
  assert.deepEqual(await list(locked, other), ['blocks a', 'pages Secret.md,Host.md']);
  // Never known: once it is unlocked.
  const fresh = device();
  assert.deepEqual(await fresh.list(locked, other), []);
  assert.deepEqual(await fresh.list(sealed, other), ['blocks a', 'pages Secret.md,Host.md']);
});

test('one only shown as locked while the account is out of reach isn’t taken out of anything', async () => {
  const { list, takeOut } = device();
  await list(plain, other);
  assert.deepEqual(await list({ ...locked, encrypted: false }, other), []);
  assert.equal(takeOut.named('Secret'), undefined);
  // It turns out to be encrypted: its name is still known.
  assert.deepEqual((await list(locked, other)).slice(0, 1), ['blocks a']);
  assert.equal(takeOut.named('Secret')?.key, 'a');
});

test('what couldn’t be done is tried again, and after a reload', async () => {
  const { list, state, asked, takeOut, storage } = device();
  await list(plain);
  state.done = false;
  assert.equal((await list(sealed)).length, 2);
  assert.equal(takeOut.busy, true);
  assert.equal((await device(storage).list(sealed)).length, 2);
  state.done = true;
  await wait(30);
  await takeOut.settled();
  assert.ok(asked.includes('blocks a'));
  assert.equal(takeOut.busy, false);
  assert.deepEqual(await device(storage).list(sealed), []);
});

test('a title is known to mean a locked document by any way of writing it, and one never known isn’t', async () => {
  const { list, takeOut, storage } = device();
  await list(plain, other);
  await list(locked, other);
  for (const title of ['Secret', 'secret.md', '/Secret', './Secret.md']) assert.equal(takeOut.named(title)?.key, 'a', title);
  for (const title of ['Gone', 'Plain', 'Encrypted document']) assert.equal(takeOut.named(title), undefined, title);
  // After a reload, by the titles ordinary documents used; and nothing kept can be read.
  const again = device(storage);
  await again.list(locked, other);
  assert.equal(again.takeOut.named('Secret')?.key, 'a');
  assert.doesNotMatch([...storage.values()].join(), /secret|id-a/i);
  assert.equal(namesHidden(['Plain', 'Secret'], again.takeOut.hiddenTitles()), true);
  assert.equal(namesHidden(['Plain', 'Secrets of the sea'], again.takeOut.hiddenTitles()), false);
});

test('a name is found in a row drawn as one line', () => {
  const hidden = { salt: 's', hashes: nameHashes('My Secret.md', 's') };
  assert.equal(namesHidden(['2024    My Secret    spy'], hidden), true);
  assert.equal(namesHidden(['My  Secret agent'], hidden), false);
});

test('a document encrypted and then moved into an encrypted folder is still what titles with its old folder meant, though it is unlocked', async () => {
  const { list, takeOut } = device();
  await list({ ...plain, path: 'Work/Secret.md' }, other);
  await list({ ...sealed, path: 'Work/Secret.md' }, other);
  await list({ ...sealed, path: 'Private/Secret.md' }, other);
  for (const title of ['Work/Secret.md', '/Work/Secret.md', 'work/secret']) assert.equal(takeOut.named(title)?.key, 'a', title);
  assert.equal(takeOut.named('../Work/Secret.md', ['Other'])?.key, 'a');
  assert.equal(takeOut.named('/Old trips/Secret.md'), undefined, 'another of the name, which is gone');
});

test('a title that says a folder is of the locked document only where that was known to be', async () => {
  const { list, takeOut, storage } = device();
  const [here, away] = [{ ...plain, path: 'Work/Notes/Secret.md' }, { ...locked, path: 'Work/Notes/Encrypted document' }];
  await list(here, other);
  await list(away, other);
  for (const title of ['Secret', 'Notes/Secret', 'work/notes/secret.md', '/Work/Notes/Secret']) assert.equal(takeOut.named(title)?.key, 'a', title);
  assert.equal(takeOut.named('./Secret', ['Work', 'Notes'])?.key, 'a');
  assert.equal(takeOut.named('../Secret.md', ['Work', 'Notes', 'Old'])?.key, 'a');
  // Another document of the name, which is gone: what a block still shows of it is all there is.
  for (const title of ['/Old trips/Secret.md', 'Old trips/Secret', '/Notes/Secret', '/Secret']) assert.equal(takeOut.named(title), undefined, title);
  assert.equal(takeOut.named('./Secret', ['Old trips']), undefined);
  // The same after a reload, for the titles that were asked about.
  const again = device(storage);
  await again.list(away, other);
  assert.equal(again.takeOut.named('Notes/Secret')?.key, 'a');
  assert.equal(again.takeOut.named('Old trips/Secret'), undefined);
});

test('one decrypted and encrypted again while it is first looked at is looked at again', async () => {
  const { list, state, takeOut, storage } = device();
  await list(plain, other);
  state.during = () => {
    state.during = undefined;
    takeOut.listed([plain, other]);
    takeOut.listed([sealed, other]);
  };
  assert.equal((await list(sealed, other)).filter((a) => a === 'blocks a').length, 2);
  // Decrypted before the look ends, it isn't remembered as looked at.
  const second = device(storage);
  await second.list(plain, other);
  second.state.during = () => {
    second.state.during = undefined;
    second.takeOut.listed([plain, other]);
  };
  await second.list(sealed, other);
  assert.ok((await second.list(sealed, other)).includes('blocks a'));
});

test('one encrypted as the look at another ends is looked at too', async () => {
  const { takeOut, asked } = device();
  takeOut.listed([plain, other]);
  takeOut.listed([sealed, other]);
  while (!asked.some((a) => a.startsWith('pages'))) await wait(1);
  takeOut.listed([sealed, { ...other, encrypted: true }]);
  await takeOut.settled();
  assert.ok(asked.includes('blocks b'), asked.join('; '));
});

test('when only files that can’t be read are left, nothing is tried again until the next start, and pages aren’t looked at twice', async () => {
  const { list, state, asked, storage } = device();
  await list(plain);
  Object.assign(state, { done: false, stuck: true });
  assert.deepEqual(await list(sealed), ['blocks a', 'pages Secret.md,Host.md']);
  await wait(40);
  assert.deepEqual(asked, []);
  assert.equal((await device(storage).list(sealed)).length, 2);
  // Something else to be done: tried again, but not the pages that were done.
  const waits = device();
  await waits.list(plain);
  waits.state.done = false;
  await waits.list(sealed);
  await wait(30);
  await waits.takeOut.settled();
  assert.ok(waits.asked.includes('blocks a'));
  assert.ok(!waits.asked.some((a) => a.startsWith('pages')));
});

test('nothing goes on for an account once it is signed out or another is signed in', async () => {
  for (const leave of ['signed out', 'another account']) {
    const { list, state, asked, takeOut, storage } = device();
    await list(plain, other);
    state.done = false; // left unfinished: it would be tried again
    state.during = () => {
      assert.equal(state.still!(), true);
      if (leave === 'signed out') takeOut.end();
      else {
        state.owner = 'two';
        takeOut.listed([{ key: 'z', name: 'Theirs.md' }]);
      }
      assert.equal(state.still!(), false);
    };
    await list(sealed, other);
    await wait(40);
    await takeOut.settled();
    assert.deepEqual(asked, [], leave);
    assert.equal(takeOut.named('Secret'), undefined);
    if (leave === 'signed out') {
      takeOut.heard('Secret', sealed);
      assert.equal(storage.size, 0);
    }
  }
  // What was remembered for one account isn't used for another.
  const one = device();
  await one.list(plain, other);
  await one.list(sealed, other);
  one.takeOut.heard('Secret', sealed);
  const two = device(one.storage);
  two.state.owner = 'two';
  await two.list(locked, other);
  assert.equal(two.takeOut.named('Secret'), undefined);
  assert.equal((await two.list(sealed, other)).length, 2);
});

test('a document is known by what it was called though a listing in between was without it', async () => {
  const { list, takeOut } = device();
  await list(plain, other);
  await list();
  await list(locked, other);
  assert.equal(takeOut.named('Secret')?.key, 'a');
});
