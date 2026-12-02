// The chat's web_fetch (docs/ai-chat.md, Tools): a page read as Markdown without the site around it, which addresses the person gave,
// where a page or file is saved in the vault, and what the model is told.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { personGave, previewChange, savePath, webAddress, webAnswer, type ToolHost } from '../src/chat/tools.ts';
import { isText, pageText, type FetchedPage } from '../src/chat/webPage.ts';
import type { ToolCall } from '../src/chat/providers.ts';

const call = (input: Record<string, unknown>): ToolCall => ({ id: 'w1', name: 'web_fetch', input });
const html = (body: string, head = '<title>Bike care</title>') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const page = (body: string, contentType = 'text/html; charset=utf-8', url = 'https://bikes.example/guide/care', status = 200): FetchedPage => ({
  status,
  url,
  contentType,
  bytes: new TextEncoder().encode(body),
  truncated: false,
});

test('a page is read as its article in Markdown: no menus, site header or footer, cookie notice or scripts; links made whole', async () => {
  const read = await pageText(
    page(
      html(
        '<nav><a href="/">Home</a></nav><header><p>Bike Weekly</p></header>' +
          '<main><header><h1>Oil the chain</h1></header><p>Wipe it, then <strong>oil</strong> each link. See <a href="../tyres">tyres</a>.</p>' +
          '<aside>Related: saddles</aside><script>track()</script><div class="share-buttons">Share</div><p hidden>Secret</p></main>' +
          '<div id="cookie-consent">We use cookies.</div><footer>© Bike Weekly</footer>',
      ),
    ),
  );
  assert.ok(read);
  assert.equal(read.title, 'Bike care');
  assert.equal(read.html, true);
  // The article's own header stays (its title is in it); the site's goes.
  assert.equal(read.text, '# Oil the chain\n\nWipe it, then **oil** each link. See [tyres](https://bikes.example/tyres).');
});

test('without <main>, the longest <article> is read; without either, the body without its frame', async () => {
  const two = await pageText(page(html('<article><p>Short.</p></article><article><h2>Long</h2><p>The longer article is the one read.</p></article>')));
  assert.equal(two?.text, '## Long\n\nThe longer article is the one read.');
  const plain = await pageText(page(html('<header>Site</header><h1>Notes</h1><p>Body text.</p><footer>Foot</footer>')));
  assert.equal(plain?.text, '# Notes\n\nBody text.');
});

test('text is decoded by its charset; plain text and JSON are read as they are; a PDF or picture is not text', async () => {
  const latin = { ...page(''), bytes: new Uint8Array([0x63, 0x61, 0x66, 0xe9]), contentType: 'text/plain; charset=iso-8859-1' };
  assert.deepEqual(await pageText(latin), { title: '', text: 'café', html: false });
  assert.deepEqual(await pageText(page('{"a":1}', 'application/json')), { title: '', text: '{"a":1}', html: false });
  assert.equal(isText(page('%PDF-1.7', 'application/pdf')), false);
  assert.equal(isText(page('', 'image/png')), false);
  // No type given: an HTML page is still known by its start.
  assert.equal((await pageText(page(html('<p>Hi</p>'), '')))?.html, true);
});

test('an address is made whole; anything that isn\'t http or https is not one', () => {
  assert.equal(webAddress(' https://example.com/a?b=1 '), 'https://example.com/a?b=1');
  assert.equal(webAddress('example.com/page'), 'https://example.com/page');
  assert.equal(webAddress('file:///etc/passwd'), null);
  assert.equal(webAddress('javascript:alert(1)'), null);
  assert.equal(webAddress('just words'), null);
});

test('an address counts as the person\'s only when they wrote it in a message', () => {
  const words = ['Read https://bikes.example/care, then tell me.', 'And <https://site.example/> too'];
  assert.equal(personGave('https://bikes.example/care', words), true);
  assert.equal(personGave('https://bikes.example/care#oil', words), true);
  assert.equal(personGave('https://site.example', words), true);
  assert.equal(personGave('https://bikes.example/care?q=secret', words), false);
  assert.equal(personGave('https://bikes.example/', words), false);
});

test('a save goes in the folder under the page\'s title (as Markdown) or the file\'s name, never over a document', () => {
  const docs = [{ path: 'Web/Bike care.md', updated: 0 }];
  const folders = ['Web', 'Papers'];
  const read = { title: 'Bike care', text: '# Oil', html: true };
  assert.equal(savePath('Web/', page(''), read, docs, folders), 'Web/Bike care 2.md');
  assert.equal(savePath('Web', page(''), { ...read, title: 'A: B / C?' }, docs, folders), 'Web/A B C.md');
  assert.equal(savePath('Web/Chain', page(''), read, docs, folders), 'Web/Chain.md');
  const pdf = page('', 'application/pdf', 'https://arxiv.example/pdf/2401.0001');
  assert.equal(savePath('Papers/', pdf, null, docs, folders), 'Papers/2401.0001.pdf');
  assert.equal(savePath('Papers/', page('', 'application/pdf', 'https://x.example/files/Smith%202024.pdf'), null, docs, folders), 'Papers/Smith 2024.pdf');
  assert.equal(savePath('Papers/Paper', pdf, null, docs, folders), 'Papers/Paper.pdf');
});

const host = (saved: Record<string, Uint8Array> = {}): Pick<ToolHost, 'documents' | 'folders' | 'save'> => ({
  documents: () => [],
  folders: () => ['Web'],
  save: async (path, bytes) => void (saved[path] = bytes),
});

test('the model is told what a page says, a stretch at a time; an error status or a file is said to be one', async () => {
  const read = { title: 'Bike care', text: Array.from({ length: 400 }, (_, k) => `Line ${k + 1} of the guide.`).join('\n'), html: true };
  const first = await webAnswer(call({ url: 'https://bikes.example/care' }), { url: 'https://bikes.example/care', saveTo: null }, page(''), read, host(), 300);
  assert.match(first.content, /^Bike care — https:\/\/bikes\.example\/guide\/care \(lines 1–\d+ of 400\):\n\nLine 1 of the guide\./);
  assert.match(first.content, /Call web_fetch again with from \d+ to read on\.\]$/);
  assert.match(first.line, /^> \[!tool\] web_fetch: https:\/\/bikes\.example\/care → lines 1–\d+ of 400 lines$/);
  const on = await webAnswer(call({ url: 'https://bikes.example/care', from: 399 }), { url: 'https://bikes.example/care', saveTo: null }, page(''), read, host(), 300);
  assert.match(on.content, /\(lines 399–400 of 400\)/);
  const missing = await webAnswer(call({ url: 'https://bikes.example/x' }), { url: 'https://bikes.example/x', saveTo: null }, page('', 'text/html', 'https://bikes.example/x', 404), null, host(), 300);
  assert.equal(missing.error, true);
  assert.match(missing.content, /HTTP 404/);
  const file = await webAnswer(call({ url: 'https://x.example/a.pdf' }), { url: 'https://x.example/a.pdf', saveTo: null }, page('', 'application/pdf'), null, host(), 300);
  assert.match(file.content, /Save it in the vault with save_to/);
});

test('a page is saved as a Markdown note that says where it came from; a file as it is', async () => {
  const saved: Record<string, Uint8Array> = {};
  const read = { title: 'Bike care', text: 'Wipe, then oil.', html: true };
  const done = await webAnswer(call({ url: 'https://bikes.example/care', save_to: 'Web/' }), { url: 'https://bikes.example/care', saveTo: 'Web/' }, page(''), read, host(saved), 300, new Date('2026-12-02T10:00:00Z'));
  assert.equal(new TextDecoder().decode(saved['Web/Bike care.md']), '> Source: <https://bikes.example/guide/care>, fetched 2026-12-02\n\n# Bike care\n\nWipe, then oil.\n');
  assert.equal(done.line, '> [!tool] web_fetch: https://bikes.example/care → saved as [[Web/Bike care]]');
  const pdf = { ...page('', 'application/pdf', 'https://x.example/Smith.pdf'), bytes: new Uint8Array([37, 80, 68, 70]) };
  await webAnswer(call({ url: 'https://x.example/Smith.pdf', save_to: 'Web/' }), { url: 'https://x.example/Smith.pdf', saveTo: 'Web/' }, pdf, null, host(saved), 300);
  assert.deepEqual([...saved['Web/Smith.pdf']!], [37, 80, 68, 70]);
});

test('a fetch is previewed before anyone is asked: a bad address or save_to is sent back', async () => {
  const vault = { documents: () => [], folders: () => [], save: async () => {} };
  assert.deepEqual(await previewChange(call({ url: 'example.com/a' }), vault), { kind: 'fetch', url: 'https://example.com/a', saveTo: null });
  assert.deepEqual(await previewChange(call({ url: 'https://example.com/a', save_to: ' Research/ ' }), vault), { kind: 'fetch', url: 'https://example.com/a', saveTo: 'Research/' });
  assert.ok('error' in (await previewChange(call({ url: 'ftp://example.com/' }), vault)));
  assert.ok('error' in (await previewChange(call({ url: 'https://example.com/', save_to: '../out/' }), vault)));
  assert.ok('error' in (await previewChange(call({ url: 'https://example.com/', save_to: 'Web/' }), { documents: () => [], folders: () => [] })));
});
