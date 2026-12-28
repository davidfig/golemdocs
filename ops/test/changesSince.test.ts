// What changed since the person last looked (src/changesSince.ts, docs/unread.md): new text as ranges of the open document, gone text as passages.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphText, type Block, type Paragraph } from '@golemdocs/docx';
import { carryChanges, changesFrom, changesSince, oldParagraphs, type PlacedChanges, type SinceChanges } from '../src/index.ts';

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

/** Outside changes one after another, each shown with the ones before, as the layout worker shows them: the text marked at the end. */
function shownAfter(...versions: string[][]): { added: string[]; removed: { text: string; at: string }[]; found: SinceChanges; now: Block[] } {
  let now = body(...versions[0]!);
  let shown: SinceChanges = { added: [], removed: [] };
  for (const version of versions.slice(1)) {
    const old = oldParagraphs(now);
    const place = (p: Paragraph) => now.indexOf(p);
    const placed: PlacedChanges = {
      added: shown.added.map((a) => ({ ...a, paragraph: place(a.paragraph) })),
      removed: shown.removed.map((r) => ({ ...r, paragraph: place(r.paragraph) })),
    };
    now = body(...version);
    const [kept] = carryChanges(old, [placed], now as Paragraph[]) as [SinceChanges];
    const fresh = changesFrom(old, now as Paragraph[]);
    shown = { added: [...kept.added, ...fresh.added], removed: [...kept.removed, ...fresh.removed] };
  }
  const text = (p: Paragraph) => paragraphText(p);
  return {
    added: [...shown.added].sort((a, b) => now.indexOf(a.paragraph) - now.indexOf(b.paragraph) || a.from - b.from).map((a) => text(a.paragraph).slice(a.from, a.to)),
    removed: shown.removed.map((r) => ({ text: r.text, at: `${text(r.paragraph).slice(0, r.offset)}|${text(r.paragraph).slice(r.offset)}` })),
    found: shown,
    now,
  };
}

test('a second change in two places of a paragraph keeps the first one marked between them', () => {
  const { added } = shownAfter(
    ['The long opening goes on and says why it matters.'],
    ['The short opening goes on and says why it matters. Claude added this sentence.'],
    ['The tiny opening goes on and says why it matters. Claude added this sentence. Then came another one.'],
  );
  assert.deepEqual(added, ['tiny', 'Claude added this sentence.', 'Then came another one.']);
});

test('changes shown follow paragraphs put in before them, and go with a paragraph that goes', () => {
  assert.deepEqual(shownAfter(['One here.', 'Two there.'], ['One here.', 'Two is there.'], ['Something altogether different.', 'One here.', 'Two is there.']).added, ['Something altogether different.', 'is']);
  assert.deepEqual(shownAfter(['One here.', 'Two there.'], ['One here.', 'Two is there.'], ['One here.']).added, []);
});

test('several sets are each carried on their own', () => {
  const old = oldParagraphs(body('One two three.'));
  const now = body('Zero one two three four.') as Paragraph[];
  const set = (from: number, to: number): PlacedChanges => ({ added: [{ paragraph: 0, from, to }], removed: [] });
  const found = carryChanges(old, [set(4, 7), { added: [], removed: [] }, set(8, 13)], now);
  assert.deepEqual(found.map((f) => f.added.map((a) => paragraphText(a.paragraph).slice(a.from, a.to))), [['two'], [], ['three']]);
});

test('text gone keeps its place among the words around it, through the next change', () => {
  const words = shownAfter(['Pack the big bags for tonight.'], ['Pack the bags for tonight.'], ['Please pack the bags for tomorrow.']);
  assert.deepEqual(words.removed[0], { text: 'big', at: 'Please pack the |bags for tomorrow.' });
  const paragraphs = shownAfter(['One.', 'Gone.', 'Two.'], ['One.', 'Two.'], ['Zero.', 'One.', 'Two.']);
  assert.deepEqual(paragraphs.removed, [{ text: 'Gone.', at: '|Two.' }]);
  // The paragraph it was before goes too: it is after the last one now.
  const last = shownAfter(['One.', 'Gone.', 'Two.'], ['One.', 'Two.'], ['One.']);
  assert.deepEqual(last.removed.map((r) => r.at), ['One.|', 'One.|']);
  assert.ok(last.found.removed.every((r) => r.block?.after));
});

test('whatever outside changes come one after another, every word that came since the first is marked, and no word from before is', () => {
  let seed = 7;
  const random = (n: number) => Math.floor(((seed = (seed * 48271) % 2147483647) / 2147483647) * n);
  for (let round = 0; round < 150; round++) {
    let count = 0;
    // Every word is a different one, so where each came from is known.
    const sentence = () => Array.from({ length: 3 + random(5) }, () => `word${count++}`);
    const state = [0, 1, 2].map(() => [...sentence(), ...sentence()]);
    const versions = [state.map((p) => p.join(' '))];
    const first = count;
    for (let step = 0; step < 3; step++) {
      for (let k = 0; k <= random(3); k++) {
        const paragraph = state[random(state.length)]!;
        const at = random(paragraph.length + 1);
        const kind = random(4);
        if (kind === 0) paragraph.push(...sentence());
        else if (kind === 1) paragraph.splice(at, 0, ...sentence());
        else if (kind === 2) paragraph.splice(at, 1, `word${count++}`);
        else state.splice(random(state.length + 1), 0, sentence());
      }
      versions.push(state.map((p) => p.join(' ')));
    }
    const marked = new Set(shownAfter(...versions).added.join(' ').match(/word\d+/g));
    for (const word of state.flat()) assert.equal(marked.has(word), Number(word.slice(4)) >= first || !versions[0]!.join(' ').split(' ').includes(word), `${word} in round ${round}`);
  }
});
