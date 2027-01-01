// What a Markdown note embeds, through the layout worker: which document asks is told to the page, which decides whether it may be shown
// (an encrypted note is only a link in one that is not encrypted), and an open note follows when that changes.

import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { paragraphsIn, paragraphText, WordDocument, writeZip, ZipArchive, type Paragraph } from '@golemdocs/docx';
import { encodePng } from '../src/formats/pngEncode.ts';
import { bodyChanges, blockKey, CollabServer, Replica, type ClientMessage } from '@golemdocs/ops';
import { bindEmbeds, nextEmbedSwap } from '../src/formats/embedSwap.ts';
import { mergeStored } from '../src/formats/merge.ts';
import { readRoomDocument } from '../src/formats/roomDoc.ts';
import type { WireCommand } from '../src/layout/protocol.ts';
import { bytes, command, convert, decode, newRequest, openDoc, openMarkdown, posted, send, startWorker, stopWorker, text, waitFor } from './workerHarness.ts';

before(startWorker);
after(stopWorker);

/** The page's side: what is stored, and what may not be shown in the document that asks. */
const stored: Record<string, string> = {
  Secret: '# Secret\n\nThe combination is 1234.\n\n## Numbers\n\nAnd 5678.\n',
  'Secret table': '| A | B |\n| --- | --- |\n| 1234 | c |\n| d | 5678 |\n',
  Plan: 'The plan.\n',
};
const png = (width: number, height: number, shade: number) => encodePng(Uint8Array.from({ length: width * height * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * shade) % 256)), width, height);
const map = await png(8, 8, 10);
const secretPicture = await png(9, 7, 200);
const buffer = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;
const storedFiles: Record<string, ArrayBuffer> = { 'Map.png': buffer(map), 'Secret.png': buffer(secretPicture) };
/** The picture's data, as any file that has the picture has it. */
const SECRET_PIXELS = Buffer.from(secretPicture.subarray(41, -16)).toString('latin1');
let withheld = new Set<string>();
let asked: { title: string; doc?: number; within?: string }[] = [];
let seen = 0;
const answering = setInterval(() => {
  for (; seen < posted.length; seen++) {
    const m = posted[seen]!;
    if (m.type !== 'embed') continue;
    asked.push({ title: m.title, doc: m.doc, ...(m.within !== undefined && { within: m.within }) });
    const hidden = withheld.has(m.title);
    const kept = storedFiles[m.title]?.slice(0) ?? (stored[m.title] ? bytes(stored[m.title]!) : null);
    const file = !hidden && m.for !== 'check' && kept ? { name: /\.png$/.test(m.title) ? m.title : `${m.title}.md`, bytes: kept } : null;
    send({ type: 'embedFile', request: m.request, file, ...(hidden && { withheld: true }) });
  }
}, 5);
after(() => clearInterval(answering));

async function snapshot(doc: number): Promise<{ bytes: ArrayBuffer; changes: number }> {
  const request = newRequest();
  send({ type: 'save', doc, request });
  const saved = await waitFor('saved', (m) => m.request === request);
  return { bytes: saved.bytes!, changes: saved.changes! };
}
/** The page says something is encrypted now: resolves once the open notes have been looked at. */
async function encrypt(doc: number, ...titles: string[]): Promise<void> {
  withheld = new Set([...withheld, ...titles]);
  send({ type: 'guardEmbeds', on: true });
  await snapshot(doc); // (waits for it)
}
const told = (doc: number) => posted.filter((m) => m.type === 'embedsHidden' && m.doc === doc).map((m) => (m as { stored: boolean }).stored);
const shown = async (doc: number) => (await text(doc)).trim().replace(/\n+/g, '\n');
/** Everything in a saved file, as text. */
const inside = async (file: ArrayBuffer): Promise<string> => {
  const out: string[] = [];
  const walk = async (bytes: Uint8Array): Promise<void> => {
    const zip = ZipArchive.read(bytes);
    for (const name of zip.entries.keys()) {
      const part = await zip.entries.get(name)!.read();
      out.push(name);
      if (part[0] === 0x50 && part[1] === 0x4b) await walk(part);
      else out.push(Buffer.from(part).toString('latin1'));
    }
  };
  await walk(new Uint8Array(file));
  return out.join('\n');
};
/** Opens a stored file again. */
const reopen = (file: ArrayBuffer) => openDoc({ kind: 'wdoc', name: 'Hub.md', bytes: file.slice(0) });
beforeEach(() => {
  withheld = new Set();
  send({ type: 'guardEmbeds', on: false });
});

test('the page is told which document an embed is in', async () => {
  asked = [];
  const doc = await openMarkdown('Before\n\n![[Secret]]\n\nAfter\n', 'Hub.md');
  assert.deepEqual(asked, [{ title: 'Secret', doc }]);
  assert.match(await text(doc), /1234/);
});

/** What a note shows and is, before and after `Secret` (a note) and `Secret.png` are encrypted. */
const cases: [string, string, string][] = [
  ['between others', 'Before\n\n![[Secret]]\n\nAfter\n', 'Before\nSecret\nAfter'],
  ['first', '![[Secret]]\n\nAfter\n', 'Secret\nAfter'],
  ['with a picture beside it', 'Before\n\n![[Map.png]]\n\n![[Secret]]\n', 'Before\nSecret'],
  ['all there is', '![[Secret]]\n', 'Secret'],
  ['twice, with nothing between', '![[Secret]]\n\n![[Secret]]\n', 'Secret\nSecret'],
  ['beside another that stays', '![[Secret]]\n\n![[Plan]]\n', 'Secret\nThe plan.'],
  ['a part of it', 'Before\n\n![[Secret#Numbers|the numbers]]\n', 'Before\nthe numbers'],
  ['one of two pictures', '![[Map.png]]\n\n![[Secret.png]]\n', 'Secret.png'],
  ['a picture in a sentence', 'See ![[Secret.png]] and ![[Map.png]] here.\n', 'See Secret.png and  here.'],
  ['the same picture twice', 'Before ![[Secret.png]]![[Secret.png]] after\n', 'Before Secret.pngSecret.png after'],
  ['a table', '![[Secret table]]\n', 'Secret table'],
];
for (const [where, source, after] of cases)
  test(`what is encrypted becomes a link in an open note: ${where}`, async () => {
    const doc = await openMarkdown(source, 'Hub.md');
    const first = await snapshot(doc);
    const hidden = /1234|5678/;
    if (/Secret\.png/.test(source)) assert.equal((await inside(first.bytes)).includes(SECRET_PIXELS), true);
    else assert.match(await text(doc), hidden);
    await encrypt(doc, 'Secret', 'Secret.png', 'Secret table');
    assert.equal(await shown(doc), after);
    assert.deepEqual(told(doc), [true]);
    assert.equal(decode(await convert(doc, 'md')), source);
    assert.doesNotMatch(decode(await convert(doc, 'html')), hidden);
    const file = (await snapshot(doc)).bytes;
    const held = await inside(file);
    assert.doesNotMatch(held.replace(/\d+\.\d+/g, ''), hidden);
    assert.equal(held.includes(SECRET_PIXELS), false, 'the picture’s bytes');
    // Looked at again, nothing more is done; and opened again, it is the same.
    await encrypt(doc);
    assert.deepEqual(told(doc), [true]);
    const again = await reopen(file);
    await snapshot(again);
    assert.equal(await shown(again), after);
    assert.equal(decode(await convert(again, 'md')), source);
    assert.deepEqual(told(again), []);
  });

test('what is typed stays, with the caret where it was', async () => {
  const doc = await openMarkdown('Before\n\n![[Secret]]\n\nAfter\n', 'Hub.md');
  command(doc, { kind: 'move', to: 'documentEnd' });
  command(doc, { kind: 'insertText', text: ' one' });
  withheld.add('Secret');
  send({ type: 'guardEmbeds', on: true });
  for (const c of ' two three') command(doc, { kind: 'insertText', text: c });
  await snapshot(doc);
  command(doc, { kind: 'insertText', text: ' four' });
  assert.equal(await shown(doc), 'Before\nSecret\nAfter one two three four');
});

test('Undo does not bring back what is encrypted since, nor what was changed in it', async () => {
  const doc = await openMarkdown('Before\n\n![[Secret]]\n\nAfter\n', 'Hub.md');
  command(doc, { kind: 'selectAll' });
  command(doc, { kind: 'delete', direction: 'backward' } as WireCommand);
  await snapshot(doc);
  await encrypt(doc, 'Secret');
  command(doc, { kind: 'undo' });
  const { bytes: file } = await snapshot(doc);
  assert.equal(await shown(doc), 'Before\nSecret\nAfter');
  assert.doesNotMatch(await inside(file), /combination/);
  command(doc, { kind: 'redo' });
  command(doc, { kind: 'undo' });
  await snapshot(doc);
  assert.equal(await shown(doc), 'Before\nSecret\nAfter');

  // Text taken out of the embedded note itself: Undo puts it back nowhere.
  withheld = new Set();
  const other = await openMarkdown('Before\n\n![[Secret]]\n\nAfter\n', 'Hub.md');
  const paragraphs = (await text(other)).split('\n').filter(Boolean);
  const at = paragraphs.findIndex((p) => p.includes('1234'));
  command(other, { kind: 'select', paragraph: at, from: 0, to: 24 } as WireCommand);
  command(other, { kind: 'delete', direction: 'backward' } as WireCommand);
  await encrypt(other, 'Secret');
  command(other, { kind: 'undo' });
  await snapshot(other);
  assert.equal(await shown(other), 'Before\nSecret\nAfter');
});

test('a note whose file still has the text is told of as it opens; one whose file never had it is not to be saved', async () => {
  const doc = await openMarkdown('Before\n\n![[Secret]]\n', 'Hub.md');
  const { bytes: file } = await snapshot(doc);
  await encrypt(doc, 'Secret');
  const left = await reopen(file);
  await snapshot(left);
  assert.equal(await shown(left), 'Before\nSecret');
  assert.deepEqual(told(left), [true]);

  withheld = new Set();
  const fresh = await openMarkdown('Before\n\n![[Secret]]\n', 'Hub.md');
  withheld.add('Secret');
  send({ type: 'guardEmbeds', on: true });
  await waitFor('embedsHidden', (m) => m.doc === fresh);
  assert.deepEqual(told(fresh), [false]);
});

test('with nothing encrypted the page is asked nothing more, and a note is left as it is', async () => {
  const doc = await openMarkdown('Before\n\n![[Secret]]\n', 'Hub.md');
  asked = [];
  await snapshot(doc);
  command(doc, { kind: 'insertText', text: 'x' });
  command(doc, { kind: 'undo' });
  await snapshot(doc);
  assert.deepEqual(asked, []);
  assert.match(await text(doc), /1234/);
});

test('a picture in an embedded note is asked about as that note’s', async () => {
  const inner = await openMarkdown('Inner ![[Secret.png]]\n', 'Inner.md');
  storedFiles['Inner'] = (await snapshot(inner)).bytes;
  asked = [];
  const doc = await openMarkdown('Before\n\n![[Inner]]\n', 'Hub.md');
  assert.deepEqual(asked.filter((a) => a.within), [{ title: 'Secret.png', doc, within: 'Inner' }]);
  assert.doesNotMatch(await shown(doc), /Secret/);
  await encrypt(doc, 'Secret.png');
  assert.equal(await shown(doc), 'Before\nInner Secret.png');
  assert.equal((await inside((await snapshot(doc)).bytes)).includes(SECRET_PIXELS), false);
});

test('a stored note about to be readable is given without what others that stay encrypted showed in it', async () => {
  const doc = await openMarkdown('Diary\n\n![[Secret]]\n\n![[Plan]]\n', 'Diary.md');
  const { bytes: file } = await snapshot(doc);
  const copy = async () => {
    const request = newRequest();
    send({ type: 'withheldCopy', request, source: { kind: 'wdoc', name: 'Diary.md', bytes: file.slice(0) }, from: 'diary' });
    return (await waitFor('saved', (m) => m.request === request)).bytes;
  };
  assert.equal(await copy(), null, 'nothing to leave out');
  withheld.add('Secret');
  const clean = await inside((await copy())!);
  assert.doesNotMatch(clean, /combination/);
  assert.match(clean, /The plan\./);
});

test('a stored document that isn’t a Markdown note shows no other, and needn’t be readable to be decrypted', async () => {
  const { writeWdoc, WDOC_VERSION } = await import('../src/formats/wdoc.ts');
  const damaged = new Uint8Array([1, 2, 3]);
  const copy = async (lens: 'docx' | 'md', version = WDOC_VERSION) => {
    const manifest = { version: WDOC_VERSION, lens, origin: lens, pagesCurrent: true };
    let file = await writeWdoc({ manifest, document: damaged, original: null, delimited: null, extensions: {} });
    if (version !== WDOC_VERSION) {
      const entries = await Promise.all([...ZipArchive.read(file).entries].map(async ([name, entry]) => ({ name, data: await entry.read(), compress: false })));
      entries.find((e) => e.name === 'manifest.json')!.data = new TextEncoder().encode(JSON.stringify({ ...manifest, version }));
      file = await writeZip(entries);
    }
    const request = newRequest();
    send({ type: 'withheldCopy', request, source: { kind: 'wdoc', name: `Plan.${lens}`, bytes: file.slice().buffer as ArrayBuffer }, from: 'plan' });
    return waitFor('saved', (m) => m.request === request);
  };
  const report = await copy('docx');
  assert.deepEqual([report.bytes, report.error], [null, undefined]);
  assert.ok((await copy('md')).damaged, 'a note that can’t be read says so');
  const newer = await copy('md', WDOC_VERSION + 1);
  assert.ok(newer.error && !newer.damaged, 'one a newer app wrote is not damaged');
});

test('a stored note exported without being opened does not take along what it may no longer show', async () => {
  withheld = new Set();
  const doc = await openMarkdown('Before\n\n![[Secret]]\n\nAfter\n', 'Hub.md');
  const { bytes: file } = await snapshot(doc);
  withheld.add('Secret');
  const exported = async (guarded?: string) => {
    const request = newRequest();
    send({ type: 'exportCopy', request, source: { kind: 'wdoc', name: 'Hub.md', bytes: file.slice(0) }, to: 'txt', ...(guarded && { guarded }) });
    return decode((await waitFor('saved', (m) => m.request === request)).bytes);
  };
  assert.match(await exported(), /1234/, 'an encrypted note’s own');
  assert.doesNotMatch(await exported('hub'), /1234/);
});

test('in a room, text of an embed deleted, put back, and gone with its embed does not land beside it when someone else hid the embed first', async () => {
  const doc = await openMarkdown('Before\n\n![[Secret]]\n\nAfter\n', 'Hub.md');
  const server = new CollabServer();
  let other!: Replica;
  const held: ClientMessage[] = [];
  let hold = false;
  /** The room, with someone who hides the embed; what this session sends waits while `hold`. */
  class Room {
    onopen: (() => void) | null = null;
    onmessage: ((e: { data: string }) => void) | null = null;
    onclose: ((e: { code: number }) => void) | null = null;
    constructor() {
      setTimeout(() => this.onopen?.());
    }
    say = (message: object) => void setTimeout(() => this.onmessage?.({ data: JSON.stringify(message) }));
    close() {}
    send(data: string) {
      const m = JSON.parse(data);
      if (m.type === 'hello') {
        this.say({ type: 'welcome', role: 'owner', client: m.client, mode: 'solo', epoch: 1, people: [], kind: 'doc' });
        this.say({ type: 'handoff', epoch: 1 });
      } else if (m.type === 'flushed') {
        // (Its first answer is on its way too: nothing has come from the room yet.)
        server.connect((message) => message.transactions.length && this.say({ ...message, epoch: 1 }));
        this.say({ type: 'shared', epoch: 1 });
      } else if (m.type === 'transactions' || m.type === 'submit') {
        if (hold) held.push(m);
        else server.submit(m);
      }
    }
  }
  Object.assign(globalThis, { WebSocket: Room, location: { protocol: 'http:', host: 'room' } });
  send({ type: 'joinRoom', doc, room: { docId: 'r1', user: 'Me', color: 0 } });
  // The page saves it in the account for the room to start from; the other one opens that.
  const given = await waitFor('giveToRoom', (m) => m.doc === doc);
  other = new Replica(await WordDocument.read((await readRoomDocument(given.bytes)).docx), { clientId: 'other' });
  send({ type: 'gaveToRoom', doc, give: given.give });
  await waitFor('roomState', (m) => m.doc === doc && m.mode === 'shared');
  const inbox: Parameters<Replica['receive']>[0][] = [];
  server.connect((m) => inbox.push(structuredClone(m)));
  other.connect((m) => server.submit(structuredClone(m)), 0);
  hold = true;
  const at = (await text(doc)).split('\n').filter(Boolean).findIndex((p) => p.includes('1234'));
  command(doc, { kind: 'select', paragraph: at, from: 0, to: 24 } as WireCommand);
  command(doc, { kind: 'delete', direction: 'backward' } as WireCommand);
  command(doc, { kind: 'undo' });
  // (As a change to its file takes it out.)
  const [before, embed] = other.doc.body;
  send({ type: 'replayJournal', doc, batches: [[{ type: 'removeBlocks', after: other.id(before as Paragraph), keys: [blockKey(embed!)] }]] });
  await snapshot(doc);
  assert.doesNotMatch(await shown(doc), /combination|1234/);
  assert.ok(held.length, 'nothing of it has reached the room');
  bindEmbeds(other);
  const ids = { id: (p: Parameters<Replica['id']>[0]) => other.id(p), newId: () => other.newId() };
  for (let ops = nextEmbedSwap(other.doc, ids, () => true); ops; ops = nextEmbedSwap(other.doc, ids, () => true)) other.external(ops, { swap: true });
  await new Promise((r) => setTimeout(r, 100));
  assert.doesNotMatch(await shown(doc), /combination|1234/);
  hold = false;
  for (const m of held.splice(0)) server.submit(m);
  await new Promise((r) => setTimeout(r, 200));
  for (const m of inbox.splice(0)) other.receive(m);
  assert.doesNotMatch(await shown(doc), /combination|1234/);
  assert.doesNotMatch(paragraphsIn(other.doc.body).map(paragraphText).join('\n'), /combination|1234/);
});

/** A file of the note as it is compared with others of it (`alike`). */
async function alike(file: ArrayBuffer): Promise<Uint8Array> {
  const request = newRequest();
  send({ type: 'withheldCopy', request, source: { kind: 'wdoc', name: 'Hub.md', bytes: file.slice(0) }, from: 'Hub', alike: true });
  return new Uint8Array((await waitFor('saved', (m) => m.request === request)).bytes!);
}
for (const [where, source] of cases)
  test(`hiding what is encrypted is no edit to files compared alike, whichever way it was hidden: ${where}`, async () => {
    const note = `Alpha.\n\n${source}\nOmega.\n`;
    const doc = await openMarkdown(note, 'Hub.md');
    const base = (await snapshot(doc)).bytes;
    await encrypt(doc, 'Secret', 'Secret.png', 'Secret table');
    const mine = (await snapshot(doc)).bytes;
    const [was, now] = [await alike(base), await alike(mine)];
    assert.doesNotMatch((await inside(now.slice().buffer)).replace(/\d+\.\d+/g, ''), /1234|5678/);
    const typed = async (file: Uint8Array, at: 'first' | 'last') => {
      const entries = ZipArchive.read(file).entries;
      const document = await WordDocument.read(await entries.get('document.docx')!.read());
      const paragraphs = document.body.filter((b): b is Paragraph => b.kind === 'paragraph');
      (at === 'first' ? paragraphs[0]! : paragraphs.at(-1)!).children.push({ kind: 'run', properties: {}, content: [{ kind: 'text', text: ` ${at}` }], attrs: {} });
      const parts = await Promise.all([...entries].map(async ([name, entry]) => ({ name, data: name === 'document.docx' ? await document.write() : await entry.read(), compress: false })));
      return writeZip(parts);
    };
    const merged = await mergeStored(was, await typed(now, 'first'), await typed(was, 'last'));
    assert.ok(merged, 'merged');
    const text = decode(await convert(await reopen(merged.slice().buffer), 'md'));
    assert.equal(text, note.replace('Alpha.', 'Alpha. first').replace('Omega.', 'Omega. last'));
  });

for (const [where, line] of [['in a sentence', 'Bravo ![[Map.png]] line.'], ['alone on its line', '![[Map.png]]']] as const)
  test(`a picture looked up again as a note is opened again is no edit, and the note is put in place in an open one: ${where}`, async () => {
    const base = (await snapshot(await openMarkdown(`Alpha.\n\n${line}\n\nOmega.\n`, 'Hub.md'))).bytes;
    const doc = await reopen(base);
    const again = (await snapshot(doc)).bytes;
    const read = async (file: ArrayBuffer) => WordDocument.read(await ZipArchive.read(new Uint8Array(file)).entries.get('document.docx')!.read());
    assert.deepEqual(bodyChanges(await read(base), await read(again)), []);
    const edited = await read(again);
    (edited.body[0] as Paragraph).children.push({ kind: 'run', properties: {}, content: [{ kind: 'text', text: ' Typed.' }], attrs: {} });
    const written = await edited.write();
    const parts = await Promise.all([...ZipArchive.read(new Uint8Array(again)).entries].map(async ([name, entry]) => ({ name, data: name === 'document.docx' ? written : await entry.read(), compress: false })));
    const refresh = async (file: Uint8Array) => {
      const request = newRequest();
      send({ type: 'refresh', doc, request, source: { kind: 'wdoc', name: 'Hub.md', bytes: file.slice().buffer as ArrayBuffer }, view: null } as never);
      return (await waitFor('refreshed', (m) => m.request === request)).ok;
    };
    assert.equal(await refresh(await writeZip(parts)), true);
    assert.match(await text(doc), /Alpha\. Typed\./);
  });

test('someone else’s note is shown as its file has it: nothing it embeds is asked for here, and it is not changed', async () => {
  const mine = await openMarkdown('Before\n\n![[Secret]]\n\n![[Map.png]]\n', 'Hub.md');
  const file = (await snapshot(mine)).bytes;
  asked = [];
  const kept = await openDoc({ kind: 'wdoc', name: 'Hub.md', bytes: file.slice(0) }, { theirs: true });
  assert.match(await text(kept), /1234/, 'what its owner’s file shows stays');
  const never = await openDoc({ kind: 'md', name: 'Hub.md', bytes: bytes('Before\n\n![[Secret]]\n\n![[Secret#Numbers]]\n\n![[Map.png]]\n') }, { theirs: true });
  assert.equal(await shown(never), 'Before\nSecret\nSecret#Numbers\nMap.png');
  assert.deepEqual(asked, []);
  assert.equal(decode(await convert(never, 'md')), 'Before\n\n![[Secret]]\n\n![[Secret#Numbers]]\n\n![[Map.png]]\n');
  // Its file read again (an outside change), it is still not looked up.
  const request = newRequest();
  send({ type: 'refresh', doc: never, request, source: { kind: 'md', name: 'Hub.md', bytes: bytes('Before\n\n![[Secret]]\n\nMore\n') }, view: null });
  await waitFor('refreshed', (m) => m.request === request);
  assert.equal(await shown(never), 'Before\nSecret\nMore');
  assert.deepEqual(asked, []);
});

test('a live link pasted takes nothing of an encrypted document, whatever came with it', async () => {
  const paste = async (doc: number) => {
    command(doc, { kind: 'move', to: 'documentEnd' });
    command(doc, { kind: 'pasteHtml', html: '<div data-golem-live="Secret"><p>copied 5678</p></div><p>after</p>', text: '' });
    await waitFor('embed', (m) => m.for === 'live' && m.doc === doc);
    await snapshot(doc);
    return shown(doc);
  };
  assert.match(await paste(await openMarkdown('Text\n', 'Hub.md')), /1234/);
  withheld.add('Secret');
  const after = await paste(await openMarkdown('Text\n', 'Hub.md'));
  assert.match(after, /after/);
  assert.doesNotMatch(after, /1234|5678/);
});
