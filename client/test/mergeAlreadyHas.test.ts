// Whether the others have what was typed here already (src/formats/merge.ts, `alreadyHas`): a merge that can't be made loses nothing then.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphsIn, paragraphText, WordDocument } from '@golemdocs/docx';
import { alreadyHas, mergeSince, mergeStored } from '../src/formats/merge.ts';
import { markdownToDocument } from '../src/formats/markdown.ts';

const file = async (...paragraphs: string[]): Promise<Uint8Array> => (await documentOf(paragraphs)).write();
async function documentOf(paragraphs: string[]): Promise<WordDocument> {
  return markdownToDocument(paragraphs.join('\n\n'));
}

const textOf = async (bytes: Uint8Array | 'there' | null) => (bytes instanceof Uint8Array ? paragraphsIn((await WordDocument.read(bytes)).body).map(paragraphText) : bytes);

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

test('text shortened or deleted here is there only if it is gone there too', async () => {
  const base = await file('Meet at five', 'Two.', 'Three.');
  const has = async (mine: string[], theirs: string[]) => alreadyHas(base, await file(...mine), await file(...theirs));
  assert.equal(await has(['Meet', 'Two.', 'Three.'], ['Meet at six', 'Two.', 'Three.']), false, 'shortened here, changed there');
  assert.equal(await has(['Meet at', 'Two.', 'Three.'], ['Meet at six', 'Two.', 'Three.']), false, 'a word deleted here, changed there');
  assert.equal(await has(['Meet at five', 'Three.'], ['Meet at five', 'Two, longer.', 'Three.']), false, 'a paragraph deleted here, changed there');
  assert.equal(await has(['Meet at five, all of us', 'Three.'], ['Meet at five, all of us', 'Two.', 'Three.']), false, 'what was added is there, but not what was deleted');
  assert.equal(await has(['Meet', 'Two.', 'Three.'], ['Meet', 'Two. More.', 'Three.']), true, 'the same shortening on both sides');
  assert.equal(await has(['Meet at five', 'Three.'], ['Meet at five', 'Three. More.']), true, 'the same deletion on both sides');
});

test('the same deletion on both sides says nothing of a paragraph formatted here', async () => {
  const base = await file('One here.', 'Two here.', 'Three here.');
  const theirs = await file('Two here.', 'Three here. More.');
  assert.equal(await mergeStored(base, await file('Two here.', '**Three** here.'), theirs), null);
  assert.equal(await alreadyHas(base, await file('Two here.', '**Three** here.'), theirs), false);
  assert.equal(await alreadyHas(base, await file('Two here.', 'Three here.'), theirs), true, 'with nothing formatted');
});

test('merged since every version the others may have started from: what was sent and then undone is undone there too', async () => {
  const opened = await file('One.', 'Two.', 'Three.');
  const sent = await file('Two.', 'Three.');
  const theirs = await file('Two.', 'Three. Theirs.');
  assert.equal(await mergeSince([opened], opened, theirs), 'there', 'from the first alone nothing was changed here, and there is nothing to put in');
  assert.deepEqual(await textOf(await mergeSince([opened, sent], opened, theirs)), ['One.', 'Two.', 'Three. Theirs.']);
  // They started from the first after all.
  assert.equal(await mergeSince([opened, sent], opened, await file('One.', 'Two.', 'Three. Theirs.')), 'there');
  // Undone, and changed there in the same place: neither can be put in.
  assert.equal(await mergeSince([opened, await file('One. Mine.', 'Two.', 'Three.')], opened, await file('One. Mine. Theirs.', 'Two.', 'Three.')), null);
  // Not undone: as before.
  assert.equal(await mergeSince([opened, sent], sent, theirs), 'there');
  const mine = await file('One. Mine.', 'Two.', 'Three.');
  assert.equal(await mergeSince([opened, mine], mine, await file('One. Mine. Theirs.', 'Two.', 'Three.')), 'there');
  assert.equal(await mergeSince([], mine, theirs), null);
});

test('a paragraph that was sent, and that the others have, is not put in twice', async () => {
  const opened = await file('First.', 'Second.', 'Third.', 'Fourth.');
  const sent = await file('First.', 'Added.', 'Second.', 'Third.', 'Fourth.');
  const mine = await file('First.', 'Added.', 'Second.', 'Third.', 'Fourth. More.');
  const theirs = await file('First.', 'Added.', 'Second. Theirs.', 'Third.', 'Fourth.');
  const both = ['First.', 'Added.', 'Second. Theirs.', 'Third.', 'Fourth. More.'];
  assert.deepEqual(await textOf(await mergeSince([opened, sent], mine, theirs)), both);
  // Added to since it was sent: not there as it was then, too.
  const longer = await file('First.', 'Added. Longer.', 'Second.', 'Third.', 'Fourth.');
  assert.deepEqual(await textOf(await mergeSince([opened, sent], longer, theirs)), ['First.', 'Added. Longer.', 'Second. Theirs.', 'Third.', 'Fourth.']);
  // What was sent isn't known: no merge, rather than one with it twice.
  assert.equal(await mergeSince([opened], mine, theirs), null);
  // They have the version from before it.
  assert.deepEqual(await textOf(await mergeSince([opened, sent], mine, await file('First.', 'Second. Theirs.', 'Third.', 'Fourth.'))), both);
});

test('what was formatted and sent stays so, whichever version the others started from', async () => {
  const opened = await file('One here.', 'Two.', 'Three.');
  const sent = await file('**One** here.', 'Two.', 'Three.');
  const mine = await file('**One** here.', 'Two. More.', 'Three.');
  for (const theirs of [await file('One here.', 'Two.', 'Three. Theirs.'), await file('**One** here.', 'Two.', 'Three. Theirs.')]) {
    const merged = await mergeSince([opened, sent], mine, theirs);
    assert.deepEqual(await textOf(merged), ['One here.', 'Two. More.', 'Three. Theirs.']);
    const [first] = paragraphsIn((await WordDocument.read(merged as Uint8Array)).body);
    assert.match(JSON.stringify(first), /"bold":true/);
  }
});
