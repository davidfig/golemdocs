// What may be taken out of the vault folder when an encrypted folder is no longer decrypted into it (client/src/desktop/vaultRemoval.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leftIn, removeSaved } from '../src/desktop/vaultRemoval.ts';

const file = (path: string) => ({ path, size: 1, mtimeMs: 1 });
const documents = (f: { path: string }) => f.path.endsWith('.md');

test('only a file that still says what its document holds is removed', async () => {
  const files = new Map([['a.md', 'saved'], ['b.md', 'typed since']]);
  const removed: string[] = [];
  const folder = {
    disk: {
      async read(path: string) {
        if (!files.has(path)) throw new Error('No such file or directory (os error 2)');
        return new TextEncoder().encode(files.get(path));
      },
      remove: async (path: string) => void removed.push(path),
    },
    hash: async (bytes: Uint8Array) => new TextDecoder().decode(bytes),
  };
  await removeSaved(folder, { path: 'a.md', hash: 'saved' });
  await assert.rejects(removeSaved(folder, { path: 'b.md', hash: 'saved' }), /changed meanwhile/);
  await assert.rejects(removeSaved(folder, { path: 'c.md', hash: 'saved' }), /os error 2/);
  assert.deepEqual(removed, ['a.md']);
});

test('what stays is told apart: documents still to be saved, and files no document holds; other folders are not looked at', () => {
  const files = ['Taxes/late.md', 'Taxes/2027/data.zip', 'Taxes 2/data.zip', 'data.zip'].map(file);
  assert.deepEqual(leftIn(['Taxes'], files, documents), { unsaved: ['Taxes/late.md'], unsynced: ['Taxes/2027/data.zip'] });
  assert.deepEqual(leftIn([], files, documents), { unsaved: [], unsynced: [] });
});

test('a folder that isn’t empty, with nothing listed to show for it, is named', () => {
  assert.deepEqual(leftIn(['Taxes'], [file('Taxes/a/x.zip')], documents, ['Taxes', 'Taxes/a', 'Taxes/b', 'Taxes/b/c', 'Other']).unsynced, ['Taxes/a/x.zip', 'Taxes/b/c/']);
});
