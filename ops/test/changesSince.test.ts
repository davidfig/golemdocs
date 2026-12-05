// What changed since the person last looked (src/changesSince.ts, docs/unread.md): new text as ranges of the open document, gone text as passages.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphText, type Block, type Paragraph } from '@golemdocs/docx';
import { changesSince } from '../src/index.ts';

const run = (text: string) => ({ kind: 'run' as const, properties: {}, attrs: {}, content: [{ kind: 'text' as const, text }] });
const para = (text: string): Paragraph => ({ kind: 'paragraph', properties: {}, children: text ? [run(text)] : [], attrs: {} });
const body = (...texts: string[]): Block[] => texts.map(para);
/** The new text, as the strings it marks. */
const marked = (now: Block[], old: Block[]) => {
  const found = changesSince(old, now);
  return { added: found.added.map((a) => paragraphText(a.paragraph).slice(a.from, a.to)), removed: found.removed.map((r) => r.text) };
};

test('the same text: nothing changed', () => {
  assert.deepEqual(marked(body('One.', 'Two.'), body('One.', 'Two.')), { added: [], removed: [] });
});

test('a new paragraph is new as a whole; a gone one is a passage', () => {
  assert.deepEqual(marked(body('One.', 'New here.', 'Two.'), body('One.', 'Two.')), { added: ['New here.'], removed: [] });
  assert.deepEqual(marked(body('One.', 'Three.'), body('One.', 'Two.', 'Three.')), { added: [], removed: ['Two.'] });
});

test('consecutive gone paragraphs are one passage, on lines', () => {
  assert.deepEqual(marked(body('One.', 'Four.'), body('One.', 'Two.', 'Three.', 'Four.')).removed, ['Two.\nThree.']);
});

test('a paragraph edited: only its new words are marked, and its gone words are a passage', () => {
  const found = marked(body('The quick red fox jumps over the dog.'), body('The quick brown fox jumps over the lazy dog.'));
  assert.deepEqual(found.added, ['red']);
  assert.deepEqual(found.removed, ['brown', 'lazy']);
});

test('punctuation next to a word is its own: a word added before a full stop is all that is new', () => {
  assert.deepEqual(marked(body('Pack the bags tonight.'), body('Pack the bags.')), { added: ['tonight'], removed: [] });
});

test('several new words in a row are one mark, without the spaces around them', () => {
  assert.deepEqual(marked(body('An agent wrote this answer today, then left.'), body('An agent then left.')).added, ['wrote this answer today,']);
});

test('paragraphs that share only short words (the, a) and punctuation are not one paragraph edited', () => {
  assert.deepEqual(marked(body('Pack.', 'Rent a car at the port.'), body('Pack.', 'Call the hotel.')), { added: ['Rent a car at the port.'], removed: ['Call the hotel.'] });
});

test('a paragraph rewritten entirely is new, and the old one gone', () => {
  assert.deepEqual(marked(body('Intro.', 'Completely different words here.', 'End.'), body('Intro.', 'Nothing alike at all.', 'End.')), {
    added: ['Completely different words here.'],
    removed: ['Nothing alike at all.'],
  });
});

test('ranges point into the open document’s own paragraphs', () => {
  const now = body('Kept.', 'Added later.');
  const found = changesSince(body('Kept.'), now);
  assert.equal(found.added[0]!.paragraph, now[1]);
  assert.deepEqual([found.added[0]!.from, found.added[0]!.to], [0, 12]);
});

test('empty paragraphs added or removed are not changes worth showing', () => {
  assert.deepEqual(marked(body('One.', '', 'Two.'), body('One.', 'Two.')), { added: [], removed: [] });
  assert.deepEqual(marked(body('One.', 'Two.'), body('One.', '', '', 'Two.')), { added: [], removed: [] });
});

test('text in a table counts too', () => {
  const cell = (text: string) => ({ kind: 'cell' as const, properties: {}, attrs: {}, children: [para(text)] });
  const table = (...texts: string[]): Block => ({ kind: 'table', properties: {}, grid: texts.map(() => 3000), rows: [{ kind: 'row', properties: {}, attrs: {}, cells: texts.map(cell) }] });
  assert.deepEqual(marked([table('a', 'b new')], [table('a', 'b')]).added, ['new']);
});

test('a long document with a paragraph added near the top and one changed near the end marks only those', () => {
  const old = Array.from({ length: 3000 }, (_, i) => `Paragraph number ${i} of the long book.`);
  const now = ['A new opening line.', ...old.slice(0, 2999), 'Paragraph number 2999 of the long book, revised.'];
  const found = marked(body(...now), body(...old));
  assert.deepEqual(found.added, ['A new opening line.', ', revised']);
  assert.deepEqual(found.removed, []);
});

test('a picture in removed text reads as a space', () => {
  assert.deepEqual(marked(body('One.'), body('One.', 'See ￼ here.')).removed, ['See here.']);
});

test('gone words are kept where they were: before the new words that took their place', () => {
  const now = body('The quick red fox jumps over the dog.');
  const found = changesSince(body('The quick brown fox jumps over the lazy dog.'), now);
  assert.deepEqual(
    found.removed.map((r) => [r.paragraph === now[0], r.offset, r.text, r.block]),
    [
      [true, 10, 'brown', undefined],
      [true, 33, 'lazy', undefined],
    ],
  );
});

test('gone paragraphs are kept before the paragraph that follows them, with their own properties', () => {
  const now = body('One.', 'Four.');
  const old = body('One.', 'Two.', 'Three.', 'Four.');
  (old[1] as Paragraph).properties = { style: 'Heading2' };
  const [gone] = changesSince(old, now).removed;
  assert.equal(gone!.paragraph, now[1]);
  assert.equal(gone!.offset, 0);
  assert.deepEqual(gone!.block, { properties: [{ style: 'Heading2' }, {}], after: false });
});

test('paragraphs gone from the end are kept after the last one', () => {
  const now = body('One.', 'Two.');
  const [gone] = changesSince(body('One.', 'Two.', 'Three.'), now).removed;
  assert.equal(gone!.paragraph, now[1]);
  assert.equal(gone!.offset, 4);
  assert.equal(gone!.block?.after, true);
});

test('a paragraph replaced by a new one: the gone one is kept before the new one', () => {
  const now = body('Pack.', 'Rent a car at the port.');
  const [gone] = changesSince(body('Pack.', 'Call the hotel.'), now).removed;
  assert.equal(gone!.paragraph, now[1]);
  assert.equal(gone!.offset, 0);
  assert.equal(gone!.block?.after, false);
});
