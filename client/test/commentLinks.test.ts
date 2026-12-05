import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentRuns } from '../src/ui/commentLinks.ts';

test('plain comment text is one run', () => {
  assert.deepEqual(commentRuns('Nothing to follow here.'), [{ text: 'Nothing to follow here.' }]);
  assert.deepEqual(commentRuns(''), [{ text: '' }]);
});

test('[[wikilinks]] link to the document they name, with a section and shown text', () => {
  assert.deepEqual(commentRuns('↳ @Claude: done. Full note: [[Some Note]]'), [{ text: '↳ @Claude: done. Full note: ' }, { text: 'Some Note', href: 'doc:Some Note' }]);
  assert.deepEqual(commentRuns('See [[Plan#Risks]] and [[Plan|the plan]].'), [
    { text: 'See ' },
    { text: 'Plan › Risks', href: 'doc:Plan#Risks' },
    { text: ' and ' },
    { text: 'the plan', href: 'doc:Plan' },
    { text: '.' },
  ]);
  assert.deepEqual(commentRuns('Not a link: [[ ]] or [[a\nb]]'), [{ text: 'Not a link: [[ ]] or [[a\nb]]' }]);
});

test('web addresses are links, without the punctuation after them', () => {
  assert.deepEqual(commentRuns('Read https://example.com/a?b=1, then (see http://x.org/y).'), [
    { text: 'Read ' },
    { text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
    { text: ', then (see ' },
    { text: 'http://x.org/y', href: 'http://x.org/y' },
    { text: ').' },
  ]);
  assert.deepEqual(commentRuns('https://en.wikipedia.org/wiki/Foo_(bar).'), [{ text: 'https://en.wikipedia.org/wiki/Foo_(bar)', href: 'https://en.wikipedia.org/wiki/Foo_(bar)' }, { text: '.' }]);
  assert.deepEqual(commentRuns('javascript:alert(1) ftp://x'), [{ text: 'javascript:alert(1) ftp://x' }]);
});
