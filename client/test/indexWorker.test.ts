// The search index is made in a worker of its own: the job it does, and the page's end of it
// (the Worker itself is stood in for; the real one is a browser's).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseQuery, searchIndex } from '@golemdocs/docx';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDocument } from '../src/formats/convert.ts';
import { writeWdoc } from '../src/formats/wdoc.ts';
import { IndexWorker, type IndexWorkerHandle } from '../src/search/indexClient.ts';
import { indexFromBytes } from '../src/search/indexJob.ts';
import type { IndexReply, IndexRequest } from '../src/search/indexWorker.ts';

const encoder = new TextEncoder();
const docx = async (md: string): Promise<ArrayBuffer> => {
  const out = await (await readDocument('md', encoder.encode(md))).write();
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer;
};

test('a PDF that is not a document yet is indexed by the text of its pages', async () => {
  const pdf = new Uint8Array(readFileSync(join(import.meta.dirname, '../../pdf/test/fixtures/chromium.pdf')));
  const wdoc = await writeWdoc({ manifest: { version: 1, lens: 'pdf', origin: 'pdf', pagesCurrent: true }, document: null, original: pdf, extensions: {} });
  const index = await indexFromBytes(wdoc.buffer.slice(wdoc.byteOffset, wdoc.byteOffset + wdoc.byteLength) as ArrayBuffer);
  assert.equal(index.n, 1);
  assert.equal(searchIndex(index, parseQuery('quick fox'))?.paragraph, 0);
  assert.equal(searchIndex(index, parseQuery('"lazy dog"'))?.paragraph, 0);
  // A PDF nobody can read (a password) is an empty index, not an error that is tried again for ever.
  const locked = await writeWdoc({ manifest: { version: 1, lens: 'pdf', origin: 'pdf', pagesCurrent: true }, document: null, original: new Uint8Array(readFileSync(join(import.meta.dirname, '../../pdf/test/fixtures/aes-128.pdf'))), extensions: {} });
  assert.equal((await indexFromBytes(locked.buffer.slice(locked.byteOffset, locked.byteOffset + locked.byteLength) as ArrayBuffer)).n, 0);
});

test('a PDF kept as the file itself (added from outside the app) is indexed by the text of its pages', async () => {
  const pdf = readFileSync(join(import.meta.dirname, '../../pdf/test/fixtures/chromium.pdf'));
  const index = await indexFromBytes(pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer);
  assert.equal(index.n, 1);
  assert.equal(searchIndex(index, parseQuery('quick fox'))?.paragraph, 0);
  // One nobody can read (a password) is an empty index here too.
  const locked = readFileSync(join(import.meta.dirname, '../../pdf/test/fixtures/aes-128.pdf'));
  assert.equal((await indexFromBytes(locked.buffer.slice(locked.byteOffset, locked.byteOffset + locked.byteLength) as ArrayBuffer)).n, 0);
});

test('the job turns a document\'s bytes into its index, empty when there is no text', async () => {
  const index = await indexFromBytes(await docx('# Plan\n\nBuy cabinets #renovation'));
  assert.equal(searchIndex(index, parseQuery('cabinets'))?.paragraph, 1);
  assert.equal(searchIndex(index, parseQuery('#renovation'))?.paragraph, 1);
  // A plain text file is kept as it is: its lines are its paragraphs.
  assert.equal(searchIndex(await indexFromBytes(new TextEncoder().encode('first\nsecond line').buffer as ArrayBuffer), parseQuery('second'))?.paragraph, 1);
  // Bytes that are neither (a picture kept as it is) have no text: an empty index, so they aren't tried again at every pass.
  assert.equal((await indexFromBytes(new Uint8Array([1, 0, 3]).buffer)).n, 0);
  // A ZIP cut short is an error: it may read properly next time.
  await assert.rejects(() => indexFromBytes(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0]).buffer));
});

/** A Worker that does the job in this thread, and records what happened to it. */
function fakeWorker(log: string[], answer: (request: IndexRequest) => Promise<IndexReply> = async ({ id, bytes }) => ({ id, index: await indexFromBytes(bytes) })): IndexWorkerHandle {
  const worker: IndexWorkerHandle = {
    onmessage: null,
    onerror: null,
    postMessage(request) {
      log.push(`post ${request.id}`);
      void answer(request).then((reply) => worker.onmessage?.({ data: reply } as MessageEvent<IndexReply>));
    },
    terminate: () => void log.push('terminate'),
  };
  return worker;
}

test('documents are sent to one worker, which is started when first needed and ended when idle', async () => {
  const log: string[] = [];
  let started = 0;
  const client = new IndexWorker(() => (started++, fakeWorker(log)), 20);
  assert.equal(started, 0);
  const [a, b] = await Promise.all([client.build(await docx('first words')), client.build(await docx('second words'))]);
  assert.equal(started, 1);
  assert.equal(searchIndex(a, parseQuery('first'))?.paragraph, 0);
  assert.equal(searchIndex(b, parseQuery('second'))?.paragraph, 0);
  assert.deepEqual(log, ['post 1', 'post 2']);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(log, ['post 1', 'post 2', 'terminate']);
  // Another document starts a new one.
  await client.build(await docx('third'));
  assert.equal(started, 2);
  client.stop();
});

test('a job the worker could not do fails alone; a worker that dies fails what it held, and the next one starts afresh', async () => {
  const log: string[] = [];
  let started = 0;
  const client = new IndexWorker(() => {
    started++;
    return fakeWorker(log, async ({ id, bytes }) => (bytes.byteLength === 3 ? { id, error: 'not a document' } : { id, index: await indexFromBytes(bytes) }));
  }, 1000);
  await assert.rejects(() => client.build(new Uint8Array([1, 2, 3]).buffer), /not a document/);
  assert.equal(searchIndex(await client.build(await docx('still works')), parseQuery('works'))?.paragraph, 0);
  assert.equal(started, 1);

  const stuck = new IndexWorker(() => {
    const worker = fakeWorker(log, () => new Promise(() => {}));
    return worker;
  }, 1000);
  const pending = stuck.build(await docx('never answered'));
  // The worker fails (out of memory, say).
  (stuck as unknown as { worker: IndexWorkerHandle }).worker.onerror?.({ message: 'out of memory' } as ErrorEvent);
  await assert.rejects(() => pending, /out of memory/);
  assert.ok(log.includes('terminate'));
  client.stop();
});

test('a Word 97-2003 file kept as it came is indexed by its text; one that cannot be read is an empty index', async () => {
  const doc = readFileSync(join(import.meta.dirname, 'fixtures/word97.doc'));
  const index = await indexFromBytes(doc.buffer.slice(doc.byteOffset, doc.byteOffset + doc.byteLength) as ArrayBuffer);
  assert.ok(index.n > 0);
  assert.ok(searchIndex(index, parseQuery('Apple')));
  // Its header, then nothing it can read: not an error tried again at every pass.
  const broken = new Uint8Array(1024);
  broken.set(doc.subarray(0, 512));
  assert.equal((await indexFromBytes(broken.buffer)).n, 0);
});
