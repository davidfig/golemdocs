// Live blocks and encrypted documents (docs/encrypted-folders.md, docs/live-blocks.md): an ordinary document is readable in the account,
// so its blocks take nothing from an encrypted one, by any kind of source, and lose what they had of one encrypted since. An encrypted document may show another encrypted one.
//
// An entry says whether it is encrypted as the library's do (`LibraryEntry.encrypted`).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { LiveKeeper } from '../src/live/keeper.ts';
import type { KeeperDeps, KeeperEntry } from '../src/live/keeper.ts';
import type { LiveResult } from '../src/live/result.ts';
import { readWdoc } from '../src/formats/wdoc.ts';
import { documentToMarkdown } from '../src/formats/markdown.ts';
import { WordDocument, ZipArchive } from '@golemdocs/docx';
import { t } from '../src/i18n/index.ts';
import type { SourceLookup } from '../src/live/sources.ts';
import { updateSheetLive } from '../src/live/sheetHost.ts';
import { addSheetLive } from '../src/live/sheetRanges.ts';
import { updateSceneLive } from '../src/live/drawingHost.ts';
import { updateEditsLive, updateFieldsLive } from '../src/live/pdfLive.ts';
import { readDelimited } from '../src/sheet/delimited.ts';
import { cellScalar, withholdExternal, type ExternalBook } from '../src/sheet/externals.ts';
import type { FormulaError } from '../src/sheet/formula/values.ts';
import type { Worksheet } from '../src/sheet/model/worksheet.ts';
import { readSvg } from '../src/vector/svgRead.ts';
import { writeSvg } from '../src/vector/svgWrite.ts';
import { encodePng } from '../src/formats/pngEncode.ts';
import type { FormField, PdfEdit } from '@golemdocs/pdf';

interface Entry extends KeeperEntry {
  encrypted?: boolean;
}

interface Doc {
  text: string;
  encrypted?: boolean;
}

const encode = (s: string) => new TextEncoder().encode(s);
const blockOf = (source: string) => `Shows:\n\n<!-- golem:live ${source} -->\n\nnothing yet\n\n<!-- /golem:live -->\n`;

/** A vault of notes: `Host.md` shows `source`; `text` is what the host says now. */
function vault(source: string, host: { encrypted?: boolean }, docs: Record<string, Doc>, { chain, ...more }: Partial<KeeperDeps<Entry>> & { chain?: [string, string[]][] } = {}) {
  const files = new Map<string, Entry & { bytes: Uint8Array }>();
  const add = (name: string, { text, encrypted }: Doc) => files.set(name, { key: name, name, ...(encrypted && { encrypted }), bytes: encode(text) });
  for (const [name, doc] of Object.entries(docs)) add(name, doc);
  add('Host.md', { text: blockOf(source), ...host });
  const entries = (): Entry[] => [...files.values()].map(({ key, name, encrypted }) => ({ key, name, ...(encrypted && { encrypted }) }));
  const writes: string[] = [];
  const problems: string[] = [];
  const keeper = new LiveKeeper<Entry>(
    {
      entries,
      links: async () => new Map([['Host.md', [source]], ...(chain ?? [])]),
      find: (title) => entries().find((e) => e.name === title.split('#')[0].replace(/^\//, '')),
      folder: (path) => (path === '' ? entries() : null),
      read: async (e) => files.get(e.key)!.bytes.slice().buffer,
      drawing: async () => null,
      encrypted: (e) => e.encrypted === true,
      write: async (e, bytes) => {
        files.set(e.key, { ...files.get(e.key)!, bytes });
        writes.push(e.key);
        return true;
      },
      report: (_e, r) => problems.push(...r.problems.map((p) => p.code)),
      ...more,
    },
    5,
  );
  const text = async (name = 'Host.md'): Promise<string> => {
    const { bytes } = files.get(name)!;
    if (bytes[0] !== 0x50) return new TextDecoder().decode(bytes);
    return documentToMarkdown(await WordDocument.read((await readWdoc(bytes)).document!));
  };
  const put = (name: string, bytes: Uint8Array) => files.set(name, { ...files.get(name)!, bytes });
  return { keeper, text, writes, problems, add, put, bytes: (name = 'Host.md') => files.get(name)!.bytes };
}

const PICTURE = await encodePng(new Uint8Array(4 * 4 * 4).fill(200), 4, 4);
const SECRET = '---\nrole: spy\n---\n# Plan\n\nhush-one\n';
const PLAIN = '---\nrole: cook\n---\n# Plan\n\nopen-one\n';

test('an ordinary document shows an ordinary one', async () => {
  const { keeper, text } = vault('Plain.md#Plan', {}, { 'Plain.md': { text: PLAIN } });
  assert.equal(await keeper.check('Host.md'), true);
  assert.match(await text(), /open-one/);
});

test('an encrypted document shows an encrypted one, and an ordinary one', async () => {
  for (const [source, wanted] of [['Secret.md#Plan', /hush-one/], ['Plain.md#Plan', /open-one/]] as const) {
    const { keeper, text } = vault(source, { encrypted: true }, { 'Secret.md': { text: SECRET, encrypted: true }, 'Plain.md': { text: PLAIN } });
    assert.equal(await keeper.check('Host.md'), true);
    assert.match(await text(), wanted);
  }
});

test('an ordinary document is not given an encrypted one’s text when it is checked or updated by hand, and says why', async () => {
  for (const options of [{}, { force: true }]) {
    const { keeper, text, problems, writes } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET, encrypted: true } });
    await keeper.check('Host.md', options);
    assert.doesNotMatch(await text(), /hush-/);
    assert.deepEqual(problems, ['encrypted']);
    // Looked at again, it is written no more.
    await keeper.check('Host.md', options);
    assert.equal(writes.length, 1);
  }
  assert.doesNotMatch(t('live.error.encrypted', { source: 'Secret.md', detail: '' }), /Secret/);
});

test('saving an encrypted document puts none of it in an ordinary document that shows it', async () => {
  const { keeper, text, writes } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET, encrypted: true } });
  for (let k = 0; k < 2; k++) {
    keeper.saved('Secret.md');
    await keeper.flush();
  }
  assert.doesNotMatch(await text(), /hush-/);
  assert.equal(writes.length, 1);
});

test('what a block showed of a document goes once that is encrypted, and comes back when it is decrypted', async () => {
  const { keeper, text, add } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET } });
  await keeper.check('Host.md');
  assert.match(await text(), /hush-one/);
  add('Secret.md', { text: SECRET, encrypted: true });
  await keeper.check('Host.md');
  assert.doesNotMatch(await text(), /hush-/);
  assert.match(await text(), /golem:live Secret\.md#Plan/);
  add('Secret.md', { text: SECRET.replace('one', 'three') });
  await keeper.check('Host.md');
  assert.match(await text(), /hush-three/);
});

test('an ordinary document that shows another that shows an encrypted one loses its text too, and takes none before the other has', async () => {
  const chain: [string, string[]][] = [['Mid.md', ['Secret.md']]];
  for (const source of ['Mid.md', 'Mid.md#Plan']) {
    const mid = { 'Mid.md': { text: `Mid.\n\n${blockOf('Secret.md')}` } };
    const made = vault(source, {}, { ...mid, 'Secret.md': { text: SECRET } }, { chain });
    await made.keeper.check('Mid.md');
    await made.keeper.check('Host.md');
    if (source === 'Mid.md') assert.match(await made.text(), /hush-one/);
    made.add('Secret.md', { text: SECRET, encrypted: true });
    made.keeper.saved('Secret.md');
    await made.keeper.flush();
    assert.doesNotMatch(await made.text('Mid.md'), /hush-/);
    assert.doesNotMatch(await made.text(), /hush-/);
  }
  // Checked by itself, while the one between still has the text: that one is read without it.
  const cleaned = vault('Mid.md', {}, { 'Mid.md': { text: `Mid.\n\n${blockOf('Secret.md')}` }, 'Secret.md': { text: SECRET } }, { chain, cleaned: (e, bytes) => cleaned.keeper.withoutEncrypted(e, bytes) });
  await cleaned.keeper.check('Mid.md');
  cleaned.add('Secret.md', { text: SECRET, encrypted: true });
  await cleaned.keeper.check('Host.md');
  assert.match(await cleaned.text('Mid.md'), /hush-one/);
  assert.match(await cleaned.text(), /Mid\./);
  assert.doesNotMatch(await cleaned.text(), /hush-/);
});

test('a copy about to be sent loses what its blocks hold of encrypted documents, and nothing else is brought up to date', async () => {
  const { keeper, bytes, add } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET } });
  await keeper.check('Host.md');
  const host = { key: 'Host.md', name: 'Host.md' };
  assert.equal(await keeper.withoutEncrypted(host, bytes()), null, 'nothing is encrypted');
  add('Plain.md', { text: PLAIN, encrypted: true });
  assert.equal(await keeper.withoutEncrypted(host, bytes()), null, 'nothing it shows is');
  add('Secret.md', { text: SECRET, encrypted: true });
  const sent = (await keeper.withoutEncrypted(host, bytes()))!;
  const said = documentToMarkdown(await WordDocument.read((await readWdoc(sent)).document!));
  assert.doesNotMatch(said, /hush-/);
  assert.match(said, /Shows:/);
  assert.equal(await keeper.withoutEncrypted(host, sent), null);
});

test('a folder’s list, timeline and count in an ordinary document leave encrypted documents out', async () => {
  const docs = { 'Secret.md': { text: SECRET, encrypted: true }, 'Plain.md': { text: PLAIN } };
  const list = vault('@list:?columns=role', {}, docs);
  await list.keeper.check('Host.md');
  assert.match(await list.text(), /Plain.*cook/);
  assert.doesNotMatch(await list.text(), /Secret|spy/);
  const count = vault('@count:?of=notes', {}, docs);
  await count.keeper.check('Host.md');
  assert.match(await count.text(), /-->\s*1\s*<!--/);
  // The words of the encrypted document itself.
  const words = vault('@count:Secret.md?of=words', {}, docs);
  await words.keeper.check('Host.md');
  assert.deepEqual(words.problems, ['encrypted']);
  // In an encrypted document they are all there.
  const sealed = vault('@list:?columns=role', { encrypted: true }, docs);
  await sealed.keeper.check('Host.md');
  assert.match(await sealed.text(), /Secret.*spy/);
});

test('a list whose only notes are encrypted since doesn’t keep their names', async () => {
  const { keeper, text, add } = vault('@list:?where=role:spy', {}, { 'Secret.md': { text: SECRET } });
  await keeper.check('Host.md');
  assert.match(await text(), /Secret/);
  add('Secret.md', { text: SECRET, encrypted: true });
  await keeper.check('Host.md');
  assert.doesNotMatch(await text(), /Secret/);
});

test('a script is told which document its result is for', async () => {
  const told: boolean[] = [];
  const script = async (_from: Entry, _path: string, ordinary: boolean): Promise<LiveResult> => (told.push(ordinary), { kind: 'value', text: 'ran' });
  for (const encrypted of [false, true]) await vault('Scripts/s.ts', { encrypted }, { 'Scripts/s.ts': { text: '' } }, { script }).keeper.check('Host.md');
  assert.deepEqual(told, [true, false]);
});

// --- The other kinds of document that hold live blocks ----------------------------------------------------------------------------

/** What blocks are given: `result` while the source is ordinary, only that it is encrypted afterwards. */
const given = (bytes: Uint8Array, name: string) => {
  const state = { encrypted: false };
  const lookup: SourceLookup = async () => (state.encrypted ? { name: '', bytes: new Uint8Array(), encrypted: true } : { name, bytes });
  return { state, lookup };
};

test('a workbook loses the cells a live range filled, and what formulas kept of an encrypted workbook', async () => {
  const book = readDelimited(encode(',\n,\n'), 'Host.csv', 'csv').book;
  const live = addSheetLive(book, 0, 0, 0, 'Costs.csv')!;
  const { state, lookup } = given(encode('a,hush\nb,1200\n'), 'Costs.csv');
  await updateSheetLive(book, lookup);
  const shown = (r: number, c: number) => String(cellScalar(book, book.sheets[0] as Worksheet, r, c));
  assert.deepEqual([shown(0, 1), shown(1, 1)], ['hush', '1200']);
  state.encrypted = true;
  assert.equal((await updateSheetLive(book, lookup)).updated, 1);
  assert.deepEqual([shown(0, 0), shown(0, 1), shown(1, 1)], ['…', '…', '…']);
  assert.equal((await updateSheetLive(book, lookup)).updated, 0);
  state.encrypted = false;
  await updateSheetLive(book, lookup);
  assert.deepEqual([shown(0, 1), shown(1, 1)], ['hush', '1200'], 'decrypted, it is filled again');
  assert.ok(live.attrs?.comment);

  const ext = { part: 'x', target: 'Bank.xlsx', sheets: ['Rates'], cells: [new Map([[1, 1200]])] } as unknown as ExternalBook;
  assert.equal(withholdExternal(ext, new Map([['rates', new Set([2])]])), true);
  assert.deepEqual([1, 2].map((key) => String((ext.cells[0]!.get(key) as FormulaError).name)), ['#REF!', '#REF!']);
  assert.equal(withholdExternal(ext, undefined), false);
});

test('a drawing and a PDF lose what they showed, and keep where it was', async () => {
  const picture = PICTURE;
  const drawing = readSvg('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><g data-golem-live="Map.png" data-golem-stamp="1"><image x="5" y="6" width="30" height="20" href="data:image/png;base64,aHVzaA=="/></g><g data-golem-live="Costs.csv" data-golem-stamp="1"><text x="1" y="9">hush</text></g></svg>');
  const { lookup } = given(picture, 'Map.png');
  const hidden: SourceLookup = async () => ({ name: '', bytes: new Uint8Array(), encrypted: true });
  assert.equal((await updateSceneLive(drawing, hidden, { unsignedMine: true })).updated, 2);
  const svg = writeSvg(drawing);
  assert.doesNotMatch(svg, /hush|aHVzaA/);
  assert.match(svg, /<image[^>]*width="30"/);
  assert.equal((await updateSceneLive(drawing, hidden, { unsignedMine: true })).updated, 0);
  await updateSceneLive(drawing, lookup, { unsignedMine: true });

  const fields = [{ name: 'total', kind: 'text', value: 'hush', live: 'live:Costs.csv stamp=1' }, { name: 'ok', kind: 'checkbox', value: 'Yes', onState: 'Yes', live: 'live:Costs.csv stamp=1' }] as unknown as FormField[];
  assert.equal((await updateFieldsLive(fields, hidden, { unsignedMine: true })).updated, 2);
  assert.deepEqual(fields.map((f) => f.value), ['…', '']);
  const edits = [{ kind: 'textbox', text: 'hush', live: 'live:Costs.csv stamp=1' }, { kind: 'image', data: 'aHVzaA==', box: [0, 0, 30, 20], live: 'live:Map.png stamp=1' }] as unknown as PdfEdit[];
  assert.equal((await updateEditsLive(edits, hidden, { unsignedMine: true })).updated, 2);
  assert.doesNotMatch(JSON.stringify(edits), /hush|aHVzaA/);
  assert.equal((await updateEditsLive(edits, hidden, { unsignedMine: true })).updated, 0);
});

test('a picture’s bytes leave the document with it', async () => {
  const docs = { 'Map.png': { text: '' } };
  const { keeper, bytes, add } = vault('Map.png', {}, docs, { read: async (e) => (e.key === 'Map.png' ? (PICTURE.slice().buffer as ArrayBuffer) : (bytes(e.key).slice().buffer as ArrayBuffer)) });
  const media = async () => [...ZipArchive.read((await readWdoc(bytes())).document!).entries.keys()].filter((n) => n.startsWith('word/media/'));
  await keeper.check('Host.md');
  assert.equal((await media()).length, 1);
  add('Map.png', { text: '', encrypted: true });
  await keeper.check('Host.md');
  assert.deepEqual(await media(), []);
});

// --- Nothing not known, waiting or merely out of date is taken for clean, or for something taken out ----------------------------------

test('a document saved just before its source is encrypted loses the text, and so does what shows it, in order', async () => {
  const chain: [string, string[]][] = [['Mid.md', ['Secret.md']]];
  const { keeper, text, add } = vault('Mid.md', {}, { 'Mid.md': { text: `Mid.\n\n${blockOf('Secret.md')}` }, 'Secret.md': { text: SECRET } }, { chain });
  await keeper.check('Mid.md');
  await keeper.check('Host.md');
  assert.match(await text(), /hush-one/);
  add('Secret.md', { text: SECRET, encrypted: true });
  for (const key of ['Host.md', 'Mid.md', 'Secret.md']) keeper.saved(key);
  await keeper.flush();
  assert.doesNotMatch(await text('Mid.md'), /hush-/);
  assert.doesNotMatch(await text(), /hush-/);
});

test('documents that show each other are each looked at once', async () => {
  const chain: [string, string[]][] = [['Mid.md', ['Host.md', 'Secret.md']]];
  const { keeper, text, writes, add } = vault('Secret.md#Plan', {}, { 'Mid.md': { text: `${blockOf('Host.md')}\n${blockOf('Secret.md')}` }, 'Secret.md': { text: SECRET } }, { chain: [...chain, ['Host.md', ['Secret.md', 'Mid.md']]] });
  await keeper.check('Host.md');
  add('Secret.md', { text: SECRET, encrypted: true });
  writes.length = 0;
  for (const key of ['Host.md', 'Mid.md', 'Secret.md']) keeper.saved(key);
  await keeper.flush();
  assert.doesNotMatch(await text(), /hush-/);
  assert.ok(writes.length <= 2, String(writes));
});

test('a copy about to be sent is looked at itself, whatever the index knows of it', async () => {
  const { keeper, bytes, add } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET } }, { linksOf: async () => [] });
  await keeper.check('Host.md');
  add('Secret.md', { text: SECRET, encrypted: true });
  const sent = await keeper.withoutEncrypted({ key: 'Host.md', name: 'Host.md' }, bytes());
  assert.ok(sent);
  assert.doesNotMatch(documentToMarkdown(await WordDocument.read((await readWdoc(sent)).document!)), /hush-/);
});

test('a list that is only out of date is sent as it is; one that names a document encrypted since is not', async () => {
  const { keeper, bytes, add } = vault('@list:?columns=role', {}, { 'Plain.md': { text: PLAIN }, 'Secret.md': { text: SECRET }, 'Old.md': { text: PLAIN, encrypted: true } });
  await keeper.check('Host.md');
  const host = { key: 'Host.md', name: 'Host.md' };
  assert.match(new TextDecoder().decode(bytes()).slice(0, 2), /PK/);
  add('Later.md', { text: PLAIN });
  assert.equal(await keeper.withoutEncrypted(host, bytes()), null);
  add('Secret.md', { text: SECRET, encrypted: true });
  const sent = await keeper.withoutEncrypted(host, bytes());
  assert.ok(sent);
  const said = documentToMarkdown(await WordDocument.read((await readWdoc(sent)).document!));
  assert.doesNotMatch(said, /Secret|spy/);
  assert.match(said, /Plain/);
});

test('sent before the note between has lost it, a copy loses what that showed too', async () => {
  const chain: [string, string[]][] = [['Mid.md', ['Secret.md']]];
  const made = vault('Mid.md', {}, { 'Mid.md': { text: `Mid.\n\n${blockOf('Secret.md')}` }, 'Secret.md': { text: SECRET } }, { chain, cleaned: (e, bytes) => made.keeper.withoutEncrypted(e, bytes) });
  await made.keeper.check('Mid.md');
  await made.keeper.check('Host.md');
  made.add('Secret.md', { text: SECRET, encrypted: true });
  const sent = await made.keeper.withoutEncrypted({ key: 'Host.md', name: 'Host.md' }, made.bytes());
  assert.ok(sent);
  assert.doesNotMatch(documentToMarkdown(await WordDocument.read((await readWdoc(sent)).document!)), /hush-/);
});

test('a document newly encrypted is taken out of those the index can’t tell about, of lists of where it was, and of pictures', async () => {
  const dropped: string[] = [];
  const learned: string[][] = [];
  let online = false;
  const { keeper, text, add } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET } }, {
    links: async () => new Map(),
    unlisted: async () => [{ key: 'Host.md', name: 'Host.md' }],
    learned: async (_e, titles) => void learned.push(titles),
    dropPictures: async (e) => online && !!dropped.push(e.key),
  });
  await keeper.check('Host.md');
  add('Secret.md', { text: SECRET, encrypted: true });
  assert.deepEqual((await keeper.hide(['Secret.md'])).done, false);
  assert.match(await text(), /hush-one/, 'its picture couldn’t go yet');
  online = true;
  const { done, leads } = await keeper.hide(['Secret.md']);
  assert.equal(done, true);
  assert.deepEqual(leads.map((e) => e.key), ['Host.md']);
  assert.deepEqual(dropped, ['Host.md']);
  assert.deepEqual(learned.at(-1), ['Secret.md']);
  assert.doesNotMatch(await text(), /hush-/);

  // Moved out of the folder a list shows, into an encrypted one.
  const files = [{ key: 'Secret.md', name: 'Secret.md' }, { key: 'Plain.md', name: 'Plain.md' }];
  const list = vault('@list:Notes', {}, { 'Secret.md': { text: SECRET }, 'Plain.md': { text: PLAIN } }, { folder: () => files });
  await list.keeper.check('Host.md');
  assert.match(await list.text(), /Secret/);
  files.shift();
  list.add('Secret.md', { text: SECRET, encrypted: true });
  await list.keeper.hide(['Secret.md']);
  assert.doesNotMatch(await list.text(), /Secret/);
  assert.match(await list.text(), /Plain/);
});

test('what can’t be read now is still to be done', async () => {
  let reads = true;
  const made = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET } }, { read: async (e) => (reads ? (made.bytes(e.key).slice().buffer as ArrayBuffer) : null) });
  await made.keeper.check('Host.md');
  made.add('Secret.md', { text: SECRET, encrypted: true });
  reads = false;
  assert.equal((await made.keeper.hide(['Secret.md'])).done, false);
  reads = true;
  assert.equal((await made.keeper.hide(['Secret.md'])).done, true);
  assert.doesNotMatch(await made.text(), /hush-/);
});

test('a block that is only signed on the way is nothing taken out', async () => {
  const owner = async () => ({ secrets: ['a'.repeat(32)], sign: 'a'.repeat(32) });
  const { keeper, bytes } = vault('Plain.md#Plan', {}, { 'Plain.md': { text: PLAIN }, 'Secret.md': { text: SECRET, encrypted: true } }, { owner });
  assert.equal(await keeper.withoutEncrypted({ key: 'Host.md', name: 'Host.md' }, bytes()), null);
});

test('a file that can’t be read as what it is holds up no other, and is not read again and again', async () => {
  const read: string[] = [];
  const names = ['Bad.svg', 'Host.md'];
  const made = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET }, 'Bad.svg': { text: '<svg xmlns="http://www.w3.org/2000/svg"><g data-golem-live="Secret.md"><rect</svg>' } }, {
    links: async () => new Map(),
    unlisted: async () => names.map((name) => ({ key: name, name })),
    read: async (e) => (read.push(e.key), made.bytes(e.key).slice().buffer as ArrayBuffer),
  });
  await made.keeper.check('Host.md');
  assert.match(await made.text(), /hush-one/);
  made.add('Secret.md', { text: SECRET, encrypted: true });
  assert.deepEqual({ ...(await made.keeper.hide(['Secret.md'])), leads: null }, { done: false, stuck: false, leads: null });
  assert.doesNotMatch(await made.text(), /hush-/);
  for (let k = 0; k < 3; k++) await made.keeper.hide(['Secret.md']);
  assert.deepEqual({ ...(await made.keeper.hide(['Secret.md'])), leads: null }, { done: false, stuck: true, leads: null });
  assert.equal(read.filter((key) => key === 'Bad.svg').length, 3);
  // And nothing of it is taken to be clean.
  await assert.rejects(made.keeper.withoutEncrypted({ key: 'Bad.svg', name: 'Bad.svg' }, made.bytes('Bad.svg')));
  const damaged = made.bytes('Host.md').slice();
  const at = new TextDecoder('latin1').decode(damaged).indexOf('document.docx') + 40;
  damaged.fill(7, at, at + 200);
  await assert.rejects(made.keeper.withoutEncrypted({ key: 'Host.md', name: 'Host.md' }, damaged));
});

test('files the index can’t tell about are fetched one at a time, and nothing waits for them', async () => {
  let fetching = 0;
  let most = 0;
  let release = (): void => {};
  const slow = new Promise<void>((resolve) => (release = resolve));
  const big = ['Big1.md', 'Big2.md', 'Big3.md'];
  const made = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET }, ...Object.fromEntries(big.map((name) => [name, { text: PLAIN }])) }, {
    unlisted: async () => big.map((name) => ({ key: name, name })),
    read: async (e) => {
      if (big.includes(e.key)) {
        most = Math.max(most, ++fetching);
        await slow;
        fetching--;
      }
      return made.bytes(e.key).slice().buffer as ArrayBuffer;
    },
  });
  await made.keeper.check('Host.md');
  made.add('Secret.md', { text: SECRET, encrypted: true });
  const hiding = made.keeper.hide(['Secret.md']);
  await wait(30);
  assert.doesNotMatch(await made.text(), /hush-/, 'what the index knows of goes at once');
  await made.keeper.check('Host.md'); // (isn't kept waiting)
  release();
  assert.equal((await hiding).done, true);
  assert.equal(most, 1);
});

test('nothing more is written once it is no longer wanted', async () => {
  let wanted = true;
  const { keeper, add, text, writes } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET } }, {
    dropPictures: async () => {
      wanted = false;
      return true;
    },
  });
  await keeper.check('Host.md');
  add('Secret.md', { text: SECRET, encrypted: true });
  writes.length = 0;
  await keeper.hide(['Secret.md'], () => wanted);
  assert.deepEqual(writes, []);
  assert.match(await text(), /hush-one/);
});

test('what a page embeds leads to an encrypted document through live blocks and embeds, in any mix', async () => {
  const docs = {
    'Secret.md': { text: SECRET, encrypted: true },
    'Embeds.md': { text: 'A\n\n![[Secret]]\n' },
    'Links.md': { text: 'A [[Secret]] and [[Embeds]]\n' },
    'LiveOfEmbeds.md': { text: blockOf('Embeds.md') },
    'EmbedsLive.md': { text: '![[Live.md]]\n' },
    'Live.md': { text: blockOf('Secret.md#Plan') },
    'Round.md': { text: '![[Round2.md]]\n' },
    'Round2.md': { text: `![[Round.md]]\n\n${blockOf('Round.md')}` },
    'Bad.docx': { text: 'PK no' },
  };
  const { keeper, bytes } = vault('Plain.md', {}, docs, { find: (title) => Object.keys(docs).map((name) => ({ key: name, name, ...(name === 'Secret.md' && { encrypted: true }) })).find((e) => e.name.replace(/\.\w+$/, '') === title.replace(/\.\w+$/, '')) });
  assert.ok(bytes());
  const page = { key: 'Page.html', name: 'Page.html' };
  const leads = (address: string) => keeper.embedsLeadTo([address], page, (e) => e?.key === 'Secret.md');
  for (const address of ['Secret.md#Plan', 'Embeds.md', 'LiveOfEmbeds.md#A', 'EmbedsLive.md', 'Live.md']) assert.equal(await leads(address), true, address);
  for (const address of ['Links.md', 'Round.md', 'Gone.md']) assert.equal(await leads(address), false, address);
});

test('a page is given what an ordinary note is: nothing of an encrypted document, itself or through a note', async () => {
  const made = vault('Mid.md', {}, { 'Mid.md': { text: `Mid.\n\n${blockOf('Secret.md')}` }, 'Secret.md': { text: SECRET } }, { cleaned: (e, b) => made.keeper.withoutEncrypted(e, b) });
  await made.keeper.check('Mid.md');
  made.add('Secret.md', { text: SECRET, encrypted: true });
  const page = { key: 'Page.html', name: 'Page.html' };
  const said = (result: LiveResult): string => (result.kind === 'blocks' ? documentToMarkdown({ ...result.from, body: result.blocks } as WordDocument) : result.kind === 'error' ? result.code : '');
  assert.equal(said(await made.keeper.produce('Secret.md#Plan', page, true)), 'encrypted');
  assert.doesNotMatch(said(await made.keeper.produce('Mid.md', page, true)), /hush-/);
  assert.match(said(await made.keeper.produce('Mid.md', page)), /hush-one/);
});

test('text put back by someone who still had it on screen is taken out again, once for each of their saves', async () => {
  const { keeper, add, put, text, writes, bytes } = vault('Secret.md#Plan', {}, { 'Secret.md': { text: SECRET }, 'Plain.md': { text: PLAIN } });
  await keeper.check('Host.md');
  const before = bytes('Host.md').slice();
  add('Secret.md', { text: SECRET, encrypted: true });
  await keeper.hide(['Secret.md']);
  assert.doesNotMatch(await text(), /hush-/);
  put('Host.md', before);
  writes.length = 0;
  const saved = [{ key: 'Host.md', name: 'Host.md', updatedAt: 5 }, { key: 'Plain.md', name: 'Plain.md', updatedAt: 5 }];
  await keeper.savedByOthers(saved);
  assert.doesNotMatch(await text(), /hush-/);
  assert.deepEqual(writes, ['Host.md']);
  put('Host.md', before);
  await keeper.savedByOthers(saved);
  assert.deepEqual(writes, ['Host.md'], 'the same version isn’t looked at twice');
  await keeper.savedByOthers([{ ...saved[0], updatedAt: 6 }]);
  assert.doesNotMatch(await text(), /hush-/);
});
