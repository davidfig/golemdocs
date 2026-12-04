// Pasted and autocorrected text loads the font pages it needs (script, symbol pages) before it goes in, as typed text does, so it is never laid out
// as boxes. The harness is in workerHarness.ts; fetches are watched to see which pages load.

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { openBlank, openMarkdown, run, selection, startWorker, stopWorker, text } from './workerHarness.ts';

const fetched: string[] = [];

before(async () => {
  await startWorker();
  const fetch = globalThis.fetch;
  globalThis.fetch = ((url: string | URL | Request) => {
    fetched.push(String(url));
    return fetch(url);
  }) as typeof fetch;
});
after(stopWorker);

const loaded = (folder: string) => fetched.some((url) => url.includes(`${folder}/`) && !url.endsWith('coverage.json'));

test('formatted text pasted from the clipboard loads its script page', async () => {
  const doc = await openMarkdown('plain\n');
  assert.ok(!loaded('noto-sans-georgian'));
  await run(doc, { kind: 'pasteHtml', html: '<p>გამარჯობა <b>მსოფლიო</b></p>', text: 'გამარჯობა მსოფლიო' }, (s) => s.canUndo);
  assert.match(await text(doc), /გამარჯობა/);
  assert.ok(loaded('noto-sans-georgian'), fetched.join());
});

test('plain text pasted when the HTML cannot be read loads its script page', async () => {
  const doc = await openMarkdown('plain\n');
  assert.ok(!loaded('noto-sans-ethiopic'));
  await run(doc, { kind: 'pasteHtml', html: '', text: 'ሰላም' }, (s) => s.canUndo);
  assert.ok(loaded('noto-sans-ethiopic'), fetched.join());
});

test('"=>" corrected to ⇒ as it is typed loads the math page that draws it (Calibri has → but not ⇒)', async () => {
  const doc = await openBlank();
  assert.ok(!loaded('noto-sans-math-1'));
  for (const c of 'a => ') await run(doc, { kind: 'insertText', text: c });
  await selection(doc);
  assert.match(await text(doc), /^A ⇒ /);
  assert.ok(loaded('noto-sans-math-1'), fetched.join());
});
