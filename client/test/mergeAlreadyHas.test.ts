// Whether the others have what was typed here already (src/formats/merge.ts, `alreadyHas`): a merge that can't be made loses nothing then.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WordDocument } from '@golemdocs/docx';
import { alreadyHas, mergeStored } from '../src/formats/merge.ts';
import { markdownToDocument } from '../src/formats/markdown.ts';

const file = async (...paragraphs: string[]): Promise<Uint8Array> => (await documentOf(paragraphs)).write();
async function documentOf(paragraphs: string[]): Promise<WordDocument> {
  return markdownToDocument(paragraphs.join('\n\n'));
}

test('text the others have, and have added to, is there already', async () => {
  const base = await file('One.', 'Two.');
  const mine = await file('One. Mine.', 'Two.');
  const theirs = await file('One. Mine. Theirs.', 'Two.');
  assert.equal(await mergeStored(base, mine, theirs), null, 'no merge: the same paragraph on both sides');
  assert.equal(await alreadyHas(base, mine, theirs), true);
});

test('text they have not, or a change that added none, is not', async () => {
  const base = await file('One.', 'Two.');
  assert.equal(await alreadyHas(base, await file('One. Mine.', 'Two.'), await file('One. Theirs.', 'Two.')), false);
  assert.equal(await alreadyHas(base, await file('One.'), await file('One. Theirs.', 'Two.')), false);
  assert.equal(await alreadyHas(base, base, new Uint8Array([1, 2, 3])), false);
});
