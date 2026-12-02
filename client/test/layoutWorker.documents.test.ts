// The layout worker keeps several documents open at once, by the number the page gives each (docs/panes-stage-3.md, step 1): an
// open names the document it replaces, or replaces every other one when it names none (a page with one document); close, leave
// and reflow name their document, or act on every one; each document keeps a Flow width of its own (step 2); and each keeps the
// words ignored in it (docs/panes-stage-4.md, step 11).

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { bytes, decode, posted, run, send, startWorker, stopWorker, waitFor } from './workerHarness.ts';

before(startWorker);
after(stopWorker);

let nextRequest = 9000;
/** The document as plain text, or null when the worker says it isn't open. */
async function textOf(doc: number): Promise<string | null> {
  const request = nextRequest++;
  send({ type: 'convert', doc, request, to: 'txt' });
  const saved = await waitFor('saved', (m) => m.request === request);
  return saved.error ? null : decode(saved.bytes);
}

const md = (text: string, name = 'Note.md') => ({ kind: 'md' as const, name, bytes: bytes(text) });

test('a document opened beside another (replacing none of them) leaves the other open', async () => {
  send({ type: 'open', doc: 101, source: md('First document.\n') });
  await waitFor('done', (m) => m.doc === 101);
  send({ type: 'open', doc: 102, source: md('Second document.\n'), readOnly: true, replaces: -1 });
  await waitFor('done', (m) => m.doc === 102);
  assert.match((await textOf(101)) ?? '', /First document/);
  assert.match((await textOf(102)) ?? '', /Second document/);
  // Commands reach the document they name.
  send({ type: 'command', doc: 101, command: { kind: 'insertText', text: 'Typed ' } });
  assert.match((await textOf(101)) ?? '', /Typed First document/);
  assert.doesNotMatch((await textOf(102)) ?? '', /Typed/);
});

test('an open that names what it replaces drops that one only', async () => {
  send({ type: 'open', doc: 103, source: md('Third document.\n'), replaces: 102 });
  await waitFor('done', (m) => m.doc === 103);
  assert.equal(await textOf(102), null);
  assert.match((await textOf(101)) ?? '', /First document/);
  assert.match((await textOf(103)) ?? '', /Third document/);
});

test('close names its document, and closes every one when it names none', async () => {
  send({ type: 'close', doc: 103 });
  assert.equal(await textOf(103), null);
  assert.match((await textOf(101)) ?? '', /First document/);
  send({ type: 'open', doc: 104, source: md('Fourth.\n'), replaces: -1 });
  await waitFor('done', (m) => m.doc === 104);
  send({ type: 'close' });
  assert.equal(await textOf(101), null);
  assert.equal(await textOf(104), null);
});

test('an open that names nothing to replace drops every other document, as with one document', async () => {
  send({ type: 'open', doc: 105, source: md('Fifth.\n') });
  await waitFor('done', (m) => m.doc === 105);
  send({ type: 'open', doc: 106, source: md('Sixth.\n'), replaces: -1 });
  await waitFor('done', (m) => m.doc === 106);
  send({ type: 'open', doc: 107, source: md('Seventh.\n') });
  await waitFor('done', (m) => m.doc === 107);
  assert.equal(await textOf(105), null);
  assert.equal(await textOf(106), null);
  assert.match((await textOf(107)) ?? '', /Seventh/);
});

test('Flow sent for one document lays out that one again, and not the other', async () => {
  send({ type: 'open', doc: 108, source: md('Eighth.\n'), replaces: -1 });
  await waitFor('done', (m) => m.doc === 108);
  const from = posted.length;
  send({ type: 'reflow', doc: 108, width: 300 });
  await waitFor('layout', (m) => m.doc === 108, from);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(posted.slice(from).filter((m) => m.type === 'layout' && m.doc === 107).length, 0);
});

test('two documents keep Flow widths of their own, and one sent to every document puts both back on it', async () => {
  send({ type: 'open', doc: 110, source: md('Left pane.\n'), replaces: -1 });
  await waitFor('done', (m) => m.doc === 110);
  send({ type: 'open', doc: 111, source: md('Right pane.\n'), replaces: -1 });
  await waitFor('done', (m) => m.doc === 111);
  const widthAfter = async (doc: number, send: () => void): Promise<number> => {
    const from = posted.length;
    send();
    const layout = await waitFor('layout', (m) => m.doc === doc && m.pages.length > 0, from);
    return layout.pages[0]!.width;
  };
  assert.equal(await widthAfter(110, () => send({ type: 'reflow', doc: 110, width: 300 })), 300);
  assert.equal(await widthAfter(111, () => send({ type: 'reflow', doc: 111, width: 500 })), 500);
  // The left one, laid out again (an edit), keeps its own width rather than the right one's.
  assert.equal(await widthAfter(110, () => send({ type: 'command', doc: 110, command: { kind: 'insertText', text: 'x' } })), 300);
  // Sent with no document: every document follows it.
  const from = posted.length;
  send({ type: 'reflow', width: 400 });
  const [left, right] = await Promise.all([waitFor('layout', (m) => m.doc === 110 && m.pages.length > 0, from), waitFor('layout', (m) => m.doc === 111 && m.pages.length > 0, from)]);
  assert.equal(left.pages[0]!.width, 400);
  assert.equal(right.pages[0]!.width, 400);
  send({ type: 'reflow', width: null });
});

test('a word ignored in one document is still a mistake in another open beside it, and a new open starts with none ignored', async () => {
  send({ type: 'open', doc: 120, source: md('Plain zorbleflux here.\n'), replaces: -1 });
  await waitFor('done', (m) => m.doc === 120);
  send({ type: 'open', doc: 121, source: md('Also zorbleflux here.\n'), replaces: -1 });
  await waitFor('done', (m) => m.doc === 121);
  const mistake = async (doc: number) => (await run(doc, { kind: 'spellNext', from: 'documentStart', grammar: false })).spell?.issue?.text ?? null;
  assert.equal(await mistake(120), 'zorbleflux');
  assert.equal(await mistake(121), 'zorbleflux');
  // Ignore All in the first.
  await run(120, { kind: 'spellIgnored', words: ['zorbleflux'], rules: [] });
  assert.equal(await mistake(120), null);
  assert.equal(await mistake(121), 'zorbleflux', 'the other document ignores nothing');
  // Checked in turn, each keeps its own.
  assert.equal(await mistake(120), null);
  // Opened again in place of the second, the document starts with nothing ignored.
  send({ type: 'open', doc: 122, source: md('Again zorbleflux.\n'), replaces: 121 });
  await waitFor('done', (m) => m.doc === 122);
  assert.equal(await mistake(122), 'zorbleflux');
  assert.equal(await mistake(120), null);
});
