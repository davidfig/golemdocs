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
  const hub: Note = { encrypted: false, shared: true };
  assert.equal((access.ask('Secret', hub) as Entry).name, 'Secret');
  state.entries = [{ name: 'Encrypted document', cloud: 'c', local: 's', encrypted: true }];
  state.locked = true;
  assert.equal(access.ask('Secret', hub), 'withheld');
  state.entries = [{ name: 'Secret', cloud: 'c' }];
  state.locked = false;
  assert.equal((access.ask('Secret', hub) as Entry).name, 'Secret', 'decrypted');
});

test('what someone else’s note embeds is not taken for a hidden document of one’s own', () => {
  const { state, access } = library([{ name: 'Secret', local: 's', encrypted: true }]);
  state.locked = true;
  assert.equal(access.ask('Their picture', { encrypted: false, shared: true }), null);
  assert.equal(access.ask('Their picture', note()), 'withheld');
});
