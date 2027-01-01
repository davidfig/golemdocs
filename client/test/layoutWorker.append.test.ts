// Text put at the end of a document without a selection to say where (`appendText`): today's diary entry takes what was typed while it
// was on its way. The harness is in workerHarness.ts.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { bytes, convert, decode, newRequest, openBlank, openDoc, openMarkdown, run, samplePdf, send, startWorker, stopWorker, text, waitFor } from './workerHarness.ts';

before(startWorker);
after(stopWorker);

async function append(doc: number, words: string, until = Date.now() + 60_000): Promise<boolean> {
  const request = newRequest();
  send({ type: 'appendText', doc, request, text: words, until });
  return (await waitFor('appendText', (m) => m.request === request)).done;
}
const md = async (doc: number) => decode(await convert(doc, 'md'));

test('text goes on a line of its own at the end, and typing goes on after it', async () => {
  const doc = await openMarkdown('Morning\n\nTea\n');
  assert.equal(await append(doc, 'Noon\nNight'), true);
  await run(doc, { kind: 'insertText', text: ' fell' });
  assert.equal(await text(doc), 'Morning\nTea\nNoon\nNight fell');
  await run(doc, { kind: 'undo' });
  assert.match(await text(doc), /^Morning\nTea/);
});

test('an empty document, and one ending in an empty line, get it on that line', async () => {
  const blank = await openBlank();
  assert.equal(await append(blank, 'Noon'), true);
  assert.equal(await text(blank), 'Noon');
  const doc = await openMarkdown('Morning\n');
  await append(doc, '');
  await run(doc, { kind: 'insertParagraph' });
  assert.equal(await append(doc, 'Noon'), true);
  assert.equal(await text(doc), 'Morning\nNoon');
});

test('at the end of a list, a table and code, all of it goes in and nothing there is lost', async () => {
  for (const [source, there] of [
    ['Buy:\n\n- tea\n- milk\n', ['Buy:', 'tea', 'milk']],
    ['| a | b |\n| - | - |\n| c | d |\n', ['a', 'b', 'c', 'd']],
    ['```\nlet x = 1;\n```\n', ['let x = 1;']],
    ['# Heading\n', ['# Heading']],
  ] as const) {
    const doc = await openMarkdown(source);
    assert.equal(await append(doc, 'Noon\nNight'), true, source);
    const now = await md(doc);
    for (const words of [...there, 'Noon', 'Night']) assert.ok(now.includes(words), `${words} in ${now}`);
  }
});

test('with nothing to add only the caret goes there: the document is unchanged', async () => {
  const doc = await openMarkdown('Morning\n');
  assert.equal(await append(doc, ''), true);
  assert.equal(await md(doc), 'Morning\n');
  await run(doc, { kind: 'insertText', text: '!' });
  assert.equal(await text(doc), 'Morning!');
});

test('a document that can’t be changed says so, and keeps its text', async () => {
  const doc = await openDoc({ kind: 'md', name: 'Note.md', bytes: bytes('Morning\n') }, { readOnly: true });
  assert.equal(await append(doc, 'Noon'), false);
  assert.equal(await md(doc), 'Morning\n');
  assert.equal(await append(await openDoc({ kind: 'pdf', name: 'Sample.pdf', bytes: await samplePdf() }), 'Noon'), false);
});

test('text whose turn comes too late is refused, and never goes in afterwards', async () => {
  const doc = await openMarkdown('Morning\n');
  assert.equal(await append(doc, 'Noon', Date.now() - 1), false);
  assert.equal(await md(doc), 'Morning\n');
});
