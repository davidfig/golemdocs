// The chat's edits to an open formatted document (chat/docEdit.ts): finding the passage the model quoted as Markdown among the
// document's paragraphs, and turning its Markdown replacement into the HTML pasted over it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editText, locatePassage, locatePassages, markdownHtml, markdownPlain, plainLine, repeatsOutside } from '../src/chat/docEdit.ts';

const DOC = ['Steps', '', 'Wash the bike', 'Dry it off', 'Oil the chain', '', 'Done when it shines.'].map((text, paragraph) => ({ paragraph, text }));

test('a line of Markdown reads as its paragraph: list marks, heading marks and emphasis taken off', () => {
  assert.equal(plainLine('1. **Wash** the bike'), 'Wash the bike');
  assert.equal(plainLine('  - [x] `Oil` the [chain](https://example.com)'), 'Oil the chain');
  assert.equal(plainLine('## Steps'), 'Steps');
  assert.equal(plainLine('**Bold** start'), 'Bold start');
  assert.equal(markdownPlain('1. **One**\n\n2. Two'), 'One\nTwo');
});

test('a whole numbered list the model quoted is found across its paragraphs, blank lines or not', () => {
  const whole = { paragraph: 2, from: 0, toParagraph: 4, to: 13 };
  assert.deepEqual(locatePassage(DOC, '1. Wash the bike\n2. Dry it off\n3. Oil the chain'), whole);
  assert.deepEqual(locatePassage(DOC, '1. **Wash** the bike\n\n2. Dry it off\n\n3. Oil the chain\n'), whole);
  // From the middle of one paragraph to the middle of another.
  assert.deepEqual(locatePassage(DOC, 'the bike\nDry it off\nOil'), { paragraph: 2, from: 5, toParagraph: 4, to: 3 });
});

test('a single line may be part of a paragraph; a passage not there, or there twice, is said to be', () => {
  assert.deepEqual(locatePassage(DOC, 'Dry it'), { paragraph: 3, from: 0, toParagraph: 3, to: 6 });
  assert.equal(locatePassage(DOC, 'Paint the frame'), 'notFound');
  assert.equal(locatePassage(DOC, 'it'), 'many');
  assert.equal(locatePassage(DOC, '1. Wash the bike\n2. Oil the chain'), 'notFound', 'the lines must follow one another');
  assert.equal(locatePassage(DOC, '\n\n'), 'notFound');
});

test('several passages of a text file are replaced together, each where it was, or none when one can\'t be', () => {
  const text = 'one two three\nfour five';
  assert.deepEqual(editText(text, [{ find: 'four', replace: 'FOUR' }, { find: 'one', replace: 'two one' }]), { text: 'two one two three\nFOUR five' });
  // A replacement holding another passage's text doesn't change what that passage is: each goes where its passage was.
  assert.deepEqual(editText(text, [{ find: 'one', replace: 'five' }, { find: 'five', replace: '5' }]), { text: 'five two three\nfour 5' });
  assert.deepEqual(editText(text, [{ find: 'one', replace: 'x' }, { find: 'six', replace: 'y' }]), { fail: 'notFound', at: 1 });
  assert.deepEqual(editText('a a', [{ find: 'a', replace: 'b' }]), { fail: 'many', at: 0 });
  assert.deepEqual(editText(text, [{ find: 'two three', replace: 'x' }, { find: 'one two', replace: 'y' }]), { fail: 'overlap', at: 0 });
});

test('several passages of a formatted document are found before any changes; overlapping ones are refused', () => {
  const found = locatePassages(DOC, [{ find: 'Oil the chain', replace: 'Oil the chain well' }, { find: 'Steps', replace: '## Steps' }]);
  assert.deepEqual(found, [
    { paragraph: 4, from: 0, toParagraph: 4, to: 13 },
    { paragraph: 0, from: 0, toParagraph: 0, to: 5 },
  ]);
  assert.deepEqual(locatePassages(DOC, [{ find: '1. Wash the bike\n2. Dry it off', replace: 'x' }, { find: 'Dry it', replace: 'y' }]), { fail: 'overlap', at: 1 });
  assert.deepEqual(locatePassages(DOC, [{ find: 'Steps', replace: 'x' }, { find: 'Polish', replace: 'y' }]), { fail: 'notFound', at: 1 });
});

test('the replacement is pasted as HTML: one paragraph as its text, anything more as blocks, nothing as markup', () => {
  assert.equal(markdownHtml('Make it **shine** <now>'), 'Make it <strong>shine</strong> &lt;now&gt;');
  assert.equal(markdownHtml('1. Oil the **chain**\n2. Wash the bike'), '<ol><li>Oil the <strong>chain</strong></li><li>Wash the bike</li></ol>');
  assert.equal(markdownHtml('2. Two\n3. Three\n1. One'), '<ol><li>Two</li><li>Three</li><li>One</li></ol>', 'a reordered list is numbered from 1');
  assert.equal(markdownHtml('## Steps\n\n- *one*\n- two'), '<h2>Steps</h2><ul><li><em>one</em></li><li>two</li></ul>');
  assert.equal(markdownHtml('[site](https://example.com/?a=1&b="2")'), '<a href="https://example.com/?a=1&amp;b=&quot;2&quot;">site</a>');
});

test('a replacement that repeats a paragraph outside the passage is caught: a list quoted by its first item, rewritten whole', () => {
  const items = ['One editor for every file, kept as plain files.', 'Any ai works on them, Claude Code or Codex.', 'Open source, all of it, the server included.'];
  // Jan quoted the intro and the first item, and wrote all three items in the new order.
  const find = `Three ideas, in this order:\n\n1. **${items[0]}**`;
  const replace = `Three ideas, in this order:\n\n1. **${items[2]}**\n2. **${items[0]}**\n3. ${items[1]}`;
  assert.equal(repeatsOutside([items[1], items[2], 'The end.'], find, replace), true);
  // Quoting the whole list leaves nothing outside to repeat.
  assert.equal(repeatsOutside(['The end.'], `${find}\n2. ${items[1]}\n3. ${items[2]}`, replace), false);
  // Short lines may be said twice on purpose; a text file's lines are compared as written.
  assert.equal(repeatsOutside(['Done.'], 'Start', 'Start\nDone.'), false);
  assert.equal(repeatsOutside(['- [ ] buy milk and some bread too'], 'x', '- [ ] buy milk and some bread too', (l) => l.trim()), true);
});
