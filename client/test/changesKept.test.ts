// Whether what was changed in a text here is in the text that takes its place (src/formats/changesKept.ts), or has to be kept elsewhere.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addsText, changesKept, WORK } from '../src/formats/changesKept.ts';

const kept = (base: string, mine: string, theirs: string) => changesKept(base.split('\n'), mine.split('\n'), theirs.split('\n'));

test('what was done here and isn’t in the other text is lost', () => {
  for (const [what, base, mine, theirs] of [
    ['a line added', 'one\ntwo', 'one\nnew\ntwo', 'one\ntwo\ntheirs'],
    ['a line deleted', 'one\ntwo\nthree', 'one\nthree', 'one\ntwo\nthree\ntheirs'],
    ['a line deleted, nothing changed there', 'one\ntwo\nthree', 'one\nthree', 'one\ntwo\nthree'],
    ['a line moved', 'one\ntwo\nthree', 'two\nthree\none', 'one\ntwo\nthree\ntheirs'],
    ['a line doubled', 'one\ntwo', 'one\none\ntwo', 'one\ntwo\ntheirs'],
    ['a blank line deleted', 'one\n\ntwo', 'one\ntwo', 'one\n\ntwo\ntheirs'],
    ['a line emptied', 'one\ntwo\nthree', 'one\n\nthree', 'one\ntwo, longer\nthree'],
    ['a line shortened, another word there', 'Meet at five', 'Meet', 'Meet at six'],
    ['a word deleted, another there', 'Meet at five', 'Meet at', 'Meet at six'],
    ['a deleted line rewritten there', 'one\nMeet at five\ntwo', 'one\ntwo', 'one\nMeet at six\ntwo'],
    ['one word, two ways', 'Meet at five', 'Meet at four', 'Meet at six'],
    ['part of a word they typed', 'one', 'one a', 'one banana'],
    ['one of two changes', 'one\ntwo\nthree', 'one more\ntwo\nthr', 'one more\ntwo\nthree'],
    ['words that they have elsewhere', 'the cat\nthe dog', 'the cat\nthe dog and the cat', 'the cat\nthe dog barks'],
    ['words deleted, others in their place there (in doubt)', 'Meet Ann at five', 'Meet Ann', 'Meet Bob'],
    ['words deleted, others in their place there', 'a b', ' ', 'c d'],
    ['a line deleted here, moved there', 'a\nb\nc', 'b\nc', 'b\nc\na'],
    ['a line deleted here, moved there and added to', 'Buy milk\nCall Ann\nPay rent', 'Call Ann\nPay rent', 'Call Ann\nPay rent\nBuy milk, two'],
    ['a word deleted here, moved there', 'Meet Ann at five', 'Meet at five', 'Meet at five Ann'],
    ['a word deleted here, moved to another line there', 'Meet Ann at five\nx', 'Meet at five\nx', 'Meet at five\nx Ann'],
    ['a line emptied here, swapped with a blank one there', '\nword', '\n', 'word\n'],
    ['everything deleted', 'one\ntwo', '', 'one\ntwo, longer'],
  ] as const)
    assert.equal(kept(base, mine, theirs), false, what);
});

test('what the other text has too is not lost, whatever else was changed there', () => {
  for (const [what, base, mine, theirs] of [
    ['nothing changed here', 'one\ntwo', 'one\ntwo', 'one\ntheirs'],
    ['the same edits', 'one\ntwo\nthree', 'one more\nthree', 'one more\nthree'],
    ['a line added, and others around it', 'one\ntwo', 'one\nmine\ntwo', 'one\nbefore\nmine\nafter\ntwo'],
    ['a line deleted, another added elsewhere', 'one\ntwo\nthree', 'one\nthree', 'one\nthree\ntheirs'],
    ['a line deleted, the next one added to', 'one\ntwo\nthree four', 'one\nthree four', 'one\nthree four five'],
    ['a line moved', 'one\ntwo\nthree', 'two\nthree\none', 'two, longer\nthree\none'],
    ['a line shortened, another changed', 'Meet at five\ntwo', 'Meet\ntwo', 'Meet\ntwo, longer'],
    ['a line deleted, and one with some of its words changed there', 'the cat\nthe dog', 'the dog', 'the dog barks'],
    ['a line moved, another added', 'one\ntwo\nthree', 'two\nthree\none', 'two\nzero\nthree\none'],
    ['words added to', 'One.', 'One. Mine.', 'One. Mine. Theirs.'],
    ['words added before', 'a b', 'x y z', 'q x y z'],
    ['words replaced, and added to', 'Meet at five', 'Meet at six', 'Meet at six or seven'],
    ['a paragraph put in between blank lines, and the first changed', 'a\n\nb', 'a\n\nnew\n\nb', 'a2\n\nnew\n\nb'],
    ['a paragraph put in between blank lines, and added to', 'a\n\nb', 'a\n\nnew\n\nb', 'a2\n\nnew and more\n\nb'],
    ['a paragraph taken out between blank lines, and the first changed', 'a\n\nold\n\nb', 'a\n\nb', 'a2\n\nb'],
    ['a script without spaces', '你好', '你好我', '你好我们'],
  ] as const)
    assert.equal(kept(base, mine, theirs), true, what);
});

test('any edits are kept by the text that has them, and by itself; none by the text without them', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const pool = ['', '', 'a b', 'c', 'a c b', 'the end.', '}'];
  const text = () => Array.from({ length: 1 + random(7) }, () => pool[random(pool.length)]!);
  for (let n = 0; n < 3000; n++) {
    const base = text();
    const mine = text();
    const say = JSON.stringify({ base, mine });
    assert.equal(changesKept(base, mine, mine), true, say);
    assert.equal(changesKept(base, base, mine), true, say);
    assert.equal(changesKept(base, mine, base), base.join('\n') === mine.join('\n'), say);
  }
});

test('edits that got there are kept when others are made elsewhere, and lost when they did not', () => {
  let seed = 11;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const nouns = ['cat', 'dog', 'boat', 'train', 'garden', 'letter', 'door'];
  const line = () => `The ${nouns[random(7)]!} and the ${nouns[random(7)]!}, ${random(50)}.`;
  for (let n = 0; n < 2000; n++) {
    // Paragraphs with a blank line between them. (In a run of blank lines it can't always be told which was changed: a version more is kept.)
    const base = Array.from({ length: 13 }, (_, i) => (i % 2 ? '' : line()));
    // A line put in, taken out, shortened, or added to near the start; the others do as much at the end.
    const edit = (text: string[], at: number, word: string): string[] => {
      const now = [...text];
      const how = random(4);
      if (how === 0) now.splice(at, 0, `${word} new.`);
      else if (how === 1) now.splice(at, 1, ...(text[at] ? [] : [word]));
      else if (how === 2) now[at] = text[at] ? text[at]!.slice(0, 7) : word;
      else now[at] = `${text[at]} ${word}`;
      return now;
    };
    const mine = edit(base, 1 + random(4), 'Mine');
    const say = JSON.stringify({ base, mine });
    const theirs = edit(mine, 8 + random(3), 'Theirs');
    assert.equal(changesKept(base, mine, theirs), true, `${say} ${JSON.stringify(theirs)}`);
    assert.equal(changesKept(base, mine, edit(base, 8 + random(3), 'Theirs')), false, say);
  }
});

test('a long file is compared, with little work', () => {
  const base = Array.from({ length: 200_000 }, (_, i) => (i % 3 ? `Line ${i} of the log` : ''));
  const mine = base.filter((_, i) => i !== 100_000);
  const theirs = [...base.slice(0, 5), 'theirs', ...base.slice(5), 'end'];
  assert.equal(changesKept(base, mine, theirs), false);
  assert.equal(changesKept(base, mine, [...mine, 'end']), true);
  const work = { left: WORK };
  assert.equal(changesKept(base, mine, ['theirs', ...mine, 'end'], work), true);
  assert.ok(work.left > 0);
});

test('only so much work is done: what takes more counts as lost', () => {
  const many = (n: number, what: (i: number) => string) => Array.from({ length: n }, (_, i) => what(i));
  const lines = many(200_000, (i) => `line ${i}`);
  const zeros = many(4000, () => '0');
  const once = many(60_000, (i) => `${i % 50} ${i % 7}`); // no line found once only: nothing to match them by
  for (const [what, base, mine, theirs] of [
    ['every line changed here, and changed on there', lines, lines.map((l) => `${l} m`), lines.map((l) => `${l} m t`)],
    ['every other line', lines, lines.map((l, i) => (i % 2 ? `${l} m` : l)), lines.map((l, i) => (i % 2 ? `${l} m t` : l))],
    ['a word replaced everywhere, and one more there', lines, lines.map((l) => l.replace('line', 'row')), lines.map((l, i) => l.replace('line', 'row') + (i === 99 ? ' yes' : ''))],
    ['one long line of numbers', [zeros.join(', ')], [[...zeros, ...zeros.slice(200)].join(', ')], [zeros.map((v, i) => (i % 20 ? v : '1')).join(', ')]],
    ['one long line of dashes', ['- '.repeat(10_000)], ['- '.repeat(10_500)], [`${'- '.repeat(20)}x `.repeat(500)]],
    ['lines that are all found again and again', once, once.filter((_, i) => i % 9), once.filter((_, i) => i % 11)],
    ['one line of a million characters', ['ab '.repeat(400_000)], [`${'ab '.repeat(400_000)}m`], [`${'ab '.repeat(400_000)}t`]],
  ] as const) {
    // Counted down as it is done, and stopped below 0; each step before that is a small one, or its cost is taken off first.
    let left = WORK;
    let done = 0;
    const work = {
      get left() {
        return left;
      },
      set left(now: number) {
        if (now === left) return;
        assert.ok(left >= 0, `${what}: goes on with no work left`);
        if (now >= 0) done += left - now;
        left = now;
      },
    };
    assert.equal(changesKept(base, mine, theirs, work), false, what);
    assert.ok(done <= WORK, what);
  }
});

test('whether a change puts anything in', () => {
  assert.equal(addsText(['one two', 'three'], ['one']), false);
  assert.equal(addsText(['one two', 'three'], ['one two', '', 'three']), false, 'a blank line');
  assert.equal(addsText(['one two', 'three'], ['one 2']), true);
  assert.equal(addsText(['one'], ['one', 'two']), true);
});
