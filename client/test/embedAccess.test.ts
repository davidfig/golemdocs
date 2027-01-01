// What a note may show of the encrypted documents it embeds (src/encryption/embeds.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EmbedAccess } from '../src/encryption/embeds.ts';

interface Entry {
  name: string;
  local?: string;
  cloud?: string;
  encrypted?: boolean;
}
interface Note {
  encrypted: boolean;
  shared?: boolean;
}
const note = (encrypted = false): Note => ({ encrypted });

/** A library whose encrypted documents' names are hidden while it is `locked`, as it lists them. */
function library(entries: Entry[]) {
  const state = { entries, locked: false };
  const hidden = (e: Entry) => state.locked && !!e.encrypted;
  const access = new EmbedAccess<Entry, Note>({
    find: (title) => state.entries.find((e) => !hidden(e) && e.name === title),
    ids: (e) => [e.local, e.cloud].filter((id) => id !== undefined),
    entries: () => state.entries,
    encrypted: (e) => !!e.encrypted,
    askerEncrypted: (d) => d.encrypted,
    askerShared: (d) => !!d.shared,
    namesHidden: () => state.entries.some(hidden),
  });
  return { state, access };
}

test('an encrypted document is shown only in an encrypted one, unlocked or locked', () => {
  const { state, access } = library([{ name: 'Secret', local: 's', encrypted: true }, { name: 'Plan', local: 'p' }]);
  assert.equal(access.ask('Secret', note()), 'withheld');
  assert.equal((access.ask('Secret', note(true)) as Entry).name, 'Secret');
  assert.equal((access.ask('Plan', note()) as Entry).name, 'Plan');
  assert.equal(access.ask('Nothing', note()), null);
  state.locked = true;
  assert.equal(access.ask('Secret', note()), 'withheld', 'it may be one whose name is hidden');
  assert.equal(access.ask('Secret', note(true)), null);
  assert.equal((access.ask('Plan', note()) as Entry).name, 'Plan');
});

test('a document is known again when its name is hidden, whatever it is called and wherever it is kept by then', () => {
  const { state, access } = library([{ name: 'Secret', local: 's' }]);
  const hub = note();
  assert.equal((access.ask('Secret', hub) as Entry).name, 'Secret');
  state.entries = [{ name: 'Encrypted document', cloud: 'c', local: 's', encrypted: true }];
  state.locked = true;
  assert.equal(access.ask('Secret', hub), 'withheld');
  state.entries = [{ name: 'Secret', cloud: 'c' }];
  state.locked = false;
  assert.equal((access.ask('Secret', hub) as Entry).name, 'Secret', 'decrypted');
});

test('what someone else’s note embeds is none of one’s own documents, encrypted or not', () => {
  const { state, access } = library([{ name: 'Secret', local: 's', encrypted: true }, { name: 'Plan', local: 'p' }]);
  const theirs: Note = { encrypted: false, shared: true };
  assert.equal(access.ask('Plan', theirs), null);
  assert.equal(access.ask('Secret', theirs), null);
  assert.equal((access.ask('Plan', note()) as Entry).name, 'Plan', 'one’s own note shows it');
  state.locked = true;
  assert.equal(access.ask('Their picture', { encrypted: false, shared: true }), null);
  assert.equal(access.ask('Their picture', note()), 'withheld');
});

test('a live block of a document that isn’t found keeps what it has, unless that is known to be a hidden one', () => {
  const { state, access } = library([{ name: 'Secret', local: 's', encrypted: true }]);
  state.locked = true;
  assert.equal(access.ask('Gone', note(), undefined, true), null);
  assert.equal(access.ask('Gone', note()), 'withheld', 'an embed is shown from the document itself: none is shown for certain');
  const known = new EmbedAccess<Entry, Note>({
    find: () => undefined, ids: () => [], entries: () => state.entries, encrypted: (e) => !!e.encrypted, askerEncrypted: (d) => d.encrypted, askerShared: () => false,
    known: (title) => (title === 'Secret' ? state.entries[0] : undefined),
    namesHidden: () => true,
  });
  assert.equal(known.ask('Secret', note(), undefined, true), 'withheld');
});
