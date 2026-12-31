// What was deleted is not in the file: a sheet, the text of cells cleared or typed over, wherever in the package a copy of it
// is kept; and it is all there again when the deleting is undone, in the file saved then too.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { OpcPackage, elements, parseXml } from '@golemdocs/docx';
import type { XmlElement } from '@golemdocs/docx';
import { History } from '../src/sheet/edit.ts';
import { Engine } from '../src/sheet/formula/engine.ts';
import { mapWorkbook, workbookImage } from '../src/sheet/image.ts';
import { Kind } from '../src/sheet/model/column.ts';
import { StringPool } from '../src/sheet/model/strings.ts';
import { Workbook, isWorksheet } from '../src/sheet/model/workbook.ts';
import { Worksheet } from '../src/sheet/model/worksheet.ts';
import type { EditOp } from '../src/sheet/protocol.ts';
import { parseRange } from '../src/sheet/refs.ts';
import { readWorkbook } from '../src/sheet/xlsx/read.ts';
import { SharedStringsScanner, siftStrings } from '../src/sheet/xlsx/sharedStrings.ts';
import { writeWorkbook } from '../src/sheet/xlsx/write.ts';

const at = (name: string) => parseRange(name)!;
const FIXTURES = new URL('./fixtures/sheets/', import.meta.url);
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

class Editor {
  history: History;
  constructor(readonly book: Workbook) {
    this.history = new History(book);
  }
  do(sheet: number, op: EditOp): void {
    this.history.apply(sheet, op);
  }
  async save(): Promise<Uint8Array> {
    if (this.book.sheets.length) new Engine(this.book).recalculateAll();
    const bytes = await writeWorkbook(this.book, { recalculate: false });
    for (const s of this.book.sheets) if (isWorksheet(s)) s.dirty = { cells: false, layout: false };
    this.book.dirty = this.book.styles.dirty = false;
    return bytes;
  }
}

/** Every text in a file's parts, by part: what is between tags and in attributes (part names too). */
async function texts(bytes: Uint8Array): Promise<Map<string, string>> {
  const pkg = await OpcPackage.read(bytes);
  const out = new Map<string, string>();
  for (const name of pkg.partNames) out.set(name, /\.(xml|vml|rels)$/.test(name) ? await pkg.text(name) : new TextDecoder('latin1').decode(await pkg.bytes(name)));
  for (const owner of pkg.relationshipOwners) out.set(`${owner} rels`, JSON.stringify((await pkg.relationships(owner)).list));
  return out;
}

/** The words of a sheet's cells, notes and own name. */
function words(book: Workbook, sheet: Worksheet): Set<string> {
  const out = new Set<string>([sheet.name]);
  for (const column of sheet.grid.columns) column?.forEach(0, 100_000, (_, kind, value) => void (kind === Kind.String && out.add(book.strings.get(value))));
  for (const n of sheet.notes) out.add(n.text);
  return out;
}

const escaped = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('a sheet deleted from each sample file leaves none of its text in any part; an Undo brings back all of it, in the file too', async () => {
  let checked = 0;
  for (const file of (readdirSync(FIXTURES, { recursive: true }) as string[]).filter((f) => f.endsWith('.xlsx'))) {
    const bytes = new Uint8Array(readFileSync(new URL(file, FIXTURES)));
    const count = (await readWorkbook(bytes)).sheets.length;
    for (let i = 0; count > 1 && i < count; i++) {
      const e = new Editor(await readWorkbook(bytes));
      const sheet = e.book.sheets[i] as Worksheet;
      const before = await texts(await e.save());
      e.do(0, { kind: 'deleteSheet', sheet: i });
      const after = await texts(await e.save());
      // Words another sheet has are not looked for, nor short ones and those that are XML's or Excel's own.
      const others = new Set(e.book.sheets.filter(isWorksheet).flatMap((s) => [...words(e.book, s)]));
      const all = [...after].filter(([name]) => !/styles|theme/.test(name));
      for (const word of words(e.book, sheet)) {
        if (word.length < 4 || others.has(word) || [...others].some((o) => o.includes(word))) continue;
        // A pivot table that stays keeps the cells it was made from, as in Excel.
        const kept = e.book.sheets.filter(isWorksheet).some((s) => s.pivots.length) ? /pivot/ : /^$/;
        const where = all.filter(([name, xml]) => !kept.test(name) && (xml.includes(`>${escaped(word)}<`) || xml.includes(`"${escaped(word)}"`))).map(([name]) => name);
        assert.deepEqual(where, [], `${file}, ${sheet.name} deleted: “${word}”`);
        checked++;
      }
      e.history.undo();
      const again = await texts(await e.save());
      assert.deepEqual([...again.keys()].sort(), [...before.keys()].filter((k) => !/calcChain/.test(k)).sort(), `${file}, ${sheet.name}`);
      for (const name of ['xl/sharedStrings.xml', 'docProps/app.xml']) assert.equal(again.get(name), before.get(name), `${file}: ${name}`);
    }
  }
  assert.ok(checked > 200, `${checked} words looked for`);
});

/** A workbook as another program writes it: shared strings (one formatted, one shared by two sheets), and all that keeps copies. */
async function full(change: (parts: (name: string, from: string | RegExp, to: string) => Promise<void>, pkg: OpcPackage) => Promise<void> = async () => undefined): Promise<Uint8Array> {
  const pkg = OpcPackage.create();
  const root = await pkg.relationships('');
  root.add(`${REL}/officeDocument`, 'xl/workbook.xml');
  root.add(`${REL}/extended-properties`, 'docProps/app.xml');
  root.add('http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail', 'docProps/thumbnail.jpeg');
  pkg.set('docProps/thumbnail.jpeg', 'a picture of Secret', 'image/jpeg');
  pkg.set('docProps/app.xml', `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Microsoft Excel</Application><HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>Worksheets</vt:lpstr></vt:variant><vt:variant><vt:i4>3</vt:i4></vt:variant></vt:vector></HeadingPairs><TitlesOfParts><vt:vector size="3" baseType="lpstr"><vt:lpstr>Kept</vt:lpstr><vt:lpstr>Secret</vt:lpstr><vt:lpstr>Macros</vt:lpstr></vt:vector></TitlesOfParts><Company>Acme</Company></Properties>`, 'application/vnd.openxmlformats-officedocument.extended-properties+xml');
  const rels = await pkg.relationships('xl/workbook.xml');
  const ids = ['worksheets/sheet1', 'worksheets/sheet2', 'macrosheets/sheet1'].map((n, i) => (i < 2 ? rels.add(`${REL}/worksheet`, `xl/${n}.xml`) : rels.add('http://schemas.microsoft.com/office/2006/relationships/xlMacrosheet', `xl/${n}.xml`)));
  rels.add(`${REL}/sharedStrings`, 'xl/sharedStrings.xml');
  const link = rels.add(`${REL}/externalLink`, 'xl/externalLinks/externalLink1.xml');
  pkg.set('xl/workbook.xml', `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Kept" sheetId="1" r:id="${ids[0]}"/><sheet name="Secret" sheetId="2" r:id="${ids[1]}"/><sheet name="Macros" sheetId="3" r:id="${ids[2]}"/></sheets><externalReferences><externalReference r:id="${link}"/></externalReferences></workbook>`, `${TYPE}.sheet.main+xml`);
  pkg.set('xl/externalLinks/externalLink1.xml', `<externalLink xmlns="${MAIN}"><externalBook xmlns:r="${REL}" r:id="rId1"><sheetNames><sheetName val="Rates"/></sheetNames><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1" t="str"><v>borrowed</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>`, `${TYPE}.externalLink+xml`);
  (await pkg.relationships('xl/externalLinks/externalLink1.xml')).add(`${REL}/externalLinkPath`, 'Rates.xlsx', true);
  pkg.set('xl/sharedStrings.xml', `<sst xmlns="${MAIN}" count="7" uniqueCount="6"><si><t>first</t></si><si><r><rPr><b/></rPr><t>for</t></r><r><t>matted</t></r></si><si><t>private</t></si><si><t>both</t></si><si><t>in a macro</t></si><si><t xml:space="preserve"> last</t></si></sst>`, `${TYPE}.sharedStrings+xml`);
  const sheet = (rows: string) => `<worksheet xmlns="${MAIN}"><sheetData>${rows}</sheetData></worksheet>`;
  pkg.set('xl/worksheets/sheet1.xml', sheet('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>3</v></c><c r="D1" t="s"><v>5</v></c></row>'), `${TYPE}.worksheet+xml`);
  pkg.set('xl/worksheets/sheet2.xml', sheet('<row r="1"><c r="A1" t="s"><v>2</v></c><c r="B1" t="s"><v>3</v></c><c r="C1" t="str"><f>[1]Rates!A1</f><v>borrowed</v></c></row>'), `${TYPE}.worksheet+xml`);
  pkg.set('xl/macrosheets/sheet1.xml', `<xm:macrosheet xmlns="${MAIN}" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>4</v></c></row></sheetData></xm:macrosheet>`, 'application/vnd.ms-excel.macrosheet+xml');
  await change(async (name, from, to) => {
    const was = await pkg.text(name);
    assert.notEqual(was.replace(from, to), was, `${name}: ${from}`);
    pkg.set(name, was.replace(from, to));
  }, pkg);
  return pkg.write();
}

const strings = (xml: string) => [...elements(parseXml(xml))].map((si: XmlElement) => JSON.stringify(si.children).replace(/[^\w ]*"(?:name|attrs|children)":|[^\w ]/g, ' ').trim().split(/ {2,}/).join(' '));

test('a deleted sheet’s copies go wherever they are kept: shared strings, the list of sheets, the picture, another workbook’s values', async () => {
  const e = new Editor(await readWorkbook(await full()));
  const before = await texts(await e.save());
  e.do(0, { kind: 'deleteSheet', sheet: 1 });
  const after = await texts(await e.save());
  for (const word of ['private', 'Secret']) assert.deepEqual([...after].filter(([, xml]) => xml.includes(word)).map(([name]) => name), [], word);
  // The rest is as it was, in its place: formatted text, what a macro sheet has, text another sheet has too.
  assert.equal(after.get('xl/sharedStrings.xml'), before.get('xl/sharedStrings.xml')!.replace('<si><t>private</t></si>', '<si><t/></si>'));
  assert.match(after.get('docProps/app.xml')!, /<Company>Acme/);
  // What a macro sheet's formulas read isn't known: the other workbook's values go once there is none.
  assert.match(after.get('xl/externalLinks/externalLink1.xml')!, /borrowed/);
  e.do(0, { kind: 'deleteSheet', sheet: 1 });
  const alone = await texts(await e.save());
  for (const word of ['in a macro', 'borrowed']) assert.deepEqual([...alone].filter(([, xml]) => xml.includes(word)).map(([name]) => name), [], word);
  e.history.undo();
  e.history.undo();
  const again = await texts(await e.save());
  for (const name of ['xl/sharedStrings.xml', 'docProps/app.xml', 'docProps/thumbnail.jpeg']) assert.equal(again.get(name), before.get(name), name);
  const back = await readWorkbook(await e.save());
  assert.deepEqual([...words(back, back.sheets[1] as Worksheet)], ['Secret', 'private', 'both', 'borrowed']);
  assert.match(again.get('xl/externalLinks/externalLink1.xml')!, /borrowed/);
});

test('text cleared or typed over is not in the file; undone it is, and the next session’s saves are right too', async () => {
  const e = new Editor(await readWorkbook(await full()));
  const shared = async (bytes: Uint8Array) => (await texts(bytes)).get('xl/sharedStrings.xml')!;
  const original = await shared(await e.save());
  // An edit that takes no text away leaves the part as it is.
  e.do(0, { kind: 'input', range: at('F1'), text: '5' });
  assert.equal(await shared(await e.save()), original);
  e.do(0, { kind: 'clear', ranges: [at('A1')], what: 'contents' });
  e.do(0, { kind: 'input', range: at('B1'), text: 'new' });
  // One still on another sheet stays.
  e.do(0, { kind: 'clear', ranges: [at('C1')], what: 'contents' });
  const cleared = await e.save();
  assert.equal(await shared(cleared), original.replace('<si><t>first</t></si>', '<si><t/></si>').replace(/<si><r>.*?<\/r><\/si>/, '<si><t/></si>'));

  // Opened again, from the file and from its image: the strings after the emptied ones are still themselves.
  const source = { size: cleared.length, sha256: 'x' };
  for (const book of [await readWorkbook(cleared), (await mapWorkbook(workbookImage(e.book, source).slice(), cleared, source))!]) {
    const next = new Editor(book);
    next.do(0, { kind: 'input', range: at('F2'), text: '6' });
    const saved = await next.save();
    assert.equal(await shared(saved), await shared(cleared));
    const back = await readWorkbook(saved);
    assert.deepEqual([...words(back, back.sheets[0] as Worksheet)], ['Kept', 'new', ' last']);
  }

  e.history.undo();
  e.history.undo();
  assert.match(await shared(await e.save()), /<r><rPr><b\/><\/rPr><t>for<\/t><\/r>/);
  e.history.undo();
  assert.equal(await shared(await e.save()), original);
  assert.ok(strings(original).length === 6);
});

test('a pivot table’s copy of its source goes with both of them, and comes back with either', async () => {
  const e = new Editor(await readWorkbook(new Uint8Array(readFileSync(new URL('pivots-excel.xlsx', FIXTURES)))));
  const pivots = (parts: Map<string, string>) => [[...parts.keys()].filter((n) => /pivotCache/.test(n)).length, /<pivotCache /.test(parts.get('xl/workbook.xml')!)];
  const before = pivots(await texts(await e.save()));
  assert.equal(before[1], true);
  const pivotSheet = e.book.sheets.findIndex((s) => isWorksheet(s) && s.pivots.length);
  e.do(0, { kind: 'addSheet', at: 0, name: 'Rest' });
  e.do(0, { kind: 'deleteSheet', sheet: pivotSheet + 1 });
  assert.deepEqual(pivots(await texts(await e.save())), [0, false]);
  // A pivot table made meanwhile gets an id of its own.
  e.history.undo();
  const parts = await texts(await e.save());
  assert.deepEqual(pivots(parts), before);
  const back = await readWorkbook(await e.save());
  assert.equal((back.sheets[pivotSheet + 1] as Worksheet).pivots.length, (e.book.sheets[pivotSheet + 1] as Worksheet).pivots.length);
});

const SST = 'xl/sharedStrings.xml';
/** What the cells of a file show, by sheet. */
const shown = async (bytes: Uint8Array) => {
  const book = await readWorkbook(bytes);
  return book.sheets.filter(isWorksheet).map((s) => [...words(book, s)].slice(1));
};

test('every form of a string counts as one, so those emptied are the ones no cell shows', async () => {
  // (The first has the bold text's place, the private one's, the one of the macro sheet's: each is one string all the same.)
  for (const form of ['<si/>', '<si />', '<si\n/>', '<si\t><t>x</t></si>', '<si\n><t\n>x</t></si\n>', '<si><t/></si>', '<si></si>', '<!-- <si> --><si/>', '<x:si xmlns:x="urn"/>']) {
    const e = new Editor(await readWorkbook(await full(async (change) => change(SST, '<si><t>private</t></si>', form))));
    const text = /x</.test(form) ? ['x'] : [''];
    assert.deepEqual([...words(e.book, e.book.sheets[1] as Worksheet)].slice(1), [...text, 'both', 'borrowed'], form);
    e.do(0, { kind: 'clear', ranges: [at('A1')], what: 'contents' });
    const saved = await e.save();
    const xml = (await texts(saved)).get(SST)!;
    assert.ok(!xml.includes('first') && xml.includes('matted') && xml.includes('in a macro'), form);
    assert.deepEqual(await shown(saved), [['formatted', 'both', ' last'], [...text, 'both', 'borrowed']], form);
  }
  // In pieces of any size, the strings are the same.
  const source = new TextEncoder().encode('<x:sst xmlns:x="urn" uniqueCount="4"><!-- <x:si> --><x:si/><x:si\n><x:t >one</x:t></x:si ><x:si><x:rPh sb="0"><x:t>no</x:t></x:rPh><x:r><x:t>tw</x:t></x:r><x:r><x:t>o</x:t></x:r></x:si><x:si><x:t>three</x:t></x:si></x:sst>');
  for (let size = 1; size < 60; size += 7) {
    const pieces = async function* () {
      for (let i = 0; i < source.length; i += size) yield source.slice(i, i + size);
    };
    const pool = new StringPool();
    const scanner = new SharedStringsScanner(pool);
    for await (const piece of pieces()) scanner.push(piece);
    assert.deepEqual(Array.from({ length: pool.count }, (_, i) => pool.get(i)), ['', 'one', 'two', 'three'], `${size}`);
    const sift = async (count: number) => {
      let out = '';
      const decoder = new TextDecoder();
      for await (const piece of siftStrings(pieces(), count, (id) => id !== 1)) out += decoder.decode(piece, { stream: true });
      return out;
    };
    assert.equal(await sift(4), new TextDecoder().decode(source).replace('<x:si\n><x:t >one</x:t></x:si >', '<x:si><x:t/></x:si>'), `${size}`);
    await assert.rejects(sift(3), undefined, `${size}`);
  }
});

test('many strings emptied come out in few pieces, each byte in its place: every piece compressed on its own costs a save its time', async () => {
  const count = 50_000;
  const long = 'é'.repeat(100_000);
  const text = (id: number) => (id === 777 ? long : `name ${id}`);
  const strings = Array.from({ length: count }, (_, id) => `<si><t>${text(id)}</t></si>`);
  const source = new TextEncoder().encode(`<sst uniqueCount="${count}">${strings.join('')}</sst>`);
  for (const [name, keep] of [['none', () => true], ['all', () => false], ['every other', (id: number) => id % 2 === 1], ['all but a few', (id: number) => id % 9999 === 777]] as [string, (id: number) => boolean][]) {
    const pieces = async function* () {
      for (let i = 0; i < source.length; i += 65_536) yield source.slice(i, i + 65_536);
    };
    const out: Uint8Array[] = [];
    for await (const piece of siftStrings(pieces(), count, keep)) out.push(piece);
    // (All kept until the end: no piece is written over by a later one.)
    const sifted = Buffer.concat(out);
    assert.ok(sifted.equals(Buffer.from(`<sst uniqueCount="${count}">${strings.map((s, id) => (keep(id) ? s : '<si><t/></si>')).join('')}</sst>`)), name);
    assert.ok(out.length <= 2 * Math.ceil(sifted.length / 65_536) + 2, `${name}: ${out.length} pieces of ${sifted.length} bytes`);
  }
});

test('no string is emptied when it is not certain which are used', async () => {
  const doubts: Record<string, Parameters<typeof full>[0]> = {
    'a number of strings that is not theirs': (change) => change(SST, 'uniqueCount="6"', 'uniqueCount="7"'),
    'a cell that names a string past the last': (change) => change('xl/worksheets/sheet2.xml', '<v>3</v>', '<v>6</v>'),
    'a cell that names one by no number': (change) => change('xl/worksheets/sheet2.xml', '<v>3</v>', '<v>3.0</v>'),
    'a macro sheet’s that does': (change) => change('xl/macrosheets/sheet1.xml', '<v>4</v>', '<v>44</v>'),
    'a macro sheet that can’t be read': (change) => change('xl/macrosheets/sheet1.xml', 'r="A1"', 'r="A9999999"'),
    'a string that does not end': (change) => change(SST, ' last</t></si>', ' last</t>'),
  };
  for (const [name, change] of Object.entries(doubts)) {
    const file = await full(change);
    const e = new Editor(await readWorkbook(file));
    e.do(0, { kind: 'clear', ranges: [at('A1')], what: 'contents' });
    const saved = await e.save();
    assert.equal((await texts(saved)).get(SST), (await texts(file)).get(SST), name);
    // From the image too, which knows what the reading found.
    const from = { size: file.length, sha256: 'x' };
    const next = new Editor((await mapWorkbook(workbookImage(await readWorkbook(file), from).slice(), file, from))!);
    next.do(0, { kind: 'clear', ranges: [at('A1')], what: 'contents' });
    assert.equal((await texts(await next.save())).get(SST), (await texts(file)).get(SST), `${name}, from the image`);
  }
  // Doubt that comes after some were emptied: all are there again.
  const e = new Editor(await readWorkbook(await full()));
  const original = (await texts(await e.save())).get(SST);
  e.do(0, { kind: 'clear', ranges: [at('A1')], what: 'contents' });
  assert.notEqual((await texts(await e.save())).get(SST), original);
  e.book.source!.badIndex = true;
  e.do(0, { kind: 'input', range: at('F1'), text: '5' });
  assert.equal((await texts(await e.save())).get(SST), original);
  // The doubt gone, they are emptied again; and so they are when a text is deleted, brought back and deleted once more.
  e.book.source!.badIndex = false;
  e.do(0, { kind: 'input', range: at('F1'), text: '6' });
  assert.ok(!(await texts(await e.save())).get(SST)!.includes('first'));
  const again = new Editor(await readWorkbook(await full(async (change) => change(SST, '<si><t>private</t></si>', '<si><t>kept</t></si>'))));
  for (let i = 0; i < 3; i++) {
    again.do(0, { kind: 'clear', ranges: [at('A1')], what: 'contents' });
    const without = await texts(await again.save());
    assert.ok(!without.get(SST)!.includes('first'), `${i}`);
    assert.ok(![...without.keys()].some((n) => n.includes('thumbnail')), `${i}`);
    again.history.undo();
    const back = await texts(await again.save());
    assert.ok(back.get(SST)!.includes('first'), `${i}`);
    assert.ok([...back.keys()].some((n) => n.includes('thumbnail')), `${i}`);
  }
});

test('another workbook’s values stay while anything may read them, however it names the book', async () => {
  const MACROS = /<sheet name="Macros"[^>]*>/;
  const values = async (change: Parameters<typeof full>[0], typed: string | null) => {
    const e = new Editor(await readWorkbook(await full(async (c, pkg) => {
      await c('xl/workbook.xml', MACROS, '');
      await c('docProps/app.xml', '<vt:lpstr>Macros</vt:lpstr>', '');
      await change!(c, pkg);
    })));
    if (typed) e.do(0, { kind: 'input', range: at('H1'), text: typed });
    // The sheet whose formula reads it goes.
    e.do(0, { kind: 'deleteSheet', sheet: 1 });
    return /borrowed/.test((await texts(await e.save())).get('xl/externalLinks/externalLink1.xml')!);
  };
  const as = async () => undefined;
  assert.equal(await values(as, null), false, 'nothing reads it');
  assert.equal(await values(as, '=SUM(Table1[Amount])'), false, 'a table’s column is no book');
  for (const formula of ['=[1]Rates!A1', '=[Rates.xlsx]Rates!A1&"!"', "='C:\\d\\[Rates.xlsx]Rates'!A1", '=[1]!Name', '=[Other.xlsx]Rates!A1', '=INDIRECT("[Rates.xlsx]Rates!A1")', '=INDIRECT(A1)']) assert.equal(await values(as, formula), true, formula);
  const EXT = '</sheetData><extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:dataValidations count="1" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:dataValidation type="list"><x14:formula1><xm:f>[1]Rates!$A$1:$A$3</xm:f></x14:formula1><xm:sqref>A1</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>';
  assert.equal(await values((c) => c('xl/worksheets/sheet1.xml', '</sheetData>', EXT), null), true, 'a rule in an extension');
  assert.equal(await values((c) => c('xl/worksheets/sheet1.xml', '</sheetData>', '</sheetData><conditionalFormatting sqref="A1"><cfRule type="expression" priority="1"><formula>[1]Rates!$A$1="x"</formula></cfRule></conditionalFormatting>'), null), true, 'a conditional format');
  assert.equal(await values((c) => c('xl/workbook.xml', '</externalReferences>', "</externalReferences><definedNames><definedName name=\"Rate\">'[1]Rates'!$A$1</definedName></definedNames>"), null), true, 'a name');
  assert.equal(await values(async (_, pkg) => void pkg.set('xl/drawings/drawing9.xml', '<a textlink="[1]Rates!$A$1"/>', 'application/xml'), null), true, 'a drawing');
});

test('when two tabs had one part, the parts nothing points to stay, whatever is deleted', async () => {
  const e = new Editor(new Workbook());
  for (const [i, name] of ['T0', 'T1', 'T2'].entries()) {
    e.book.sheets.push(new Worksheet(name, i + 1));
    e.do(i, { kind: 'input', range: at('A1'), text: `text${i}` });
  }
  const pkg = await OpcPackage.read(await e.save());
  const xml = await pkg.text('xl/workbook.xml');
  const ids = [...xml.matchAll(/r:id="([^"]+)"/g)].map((m) => m[1]);
  const rels = await pkg.relationships('xl/workbook.xml');
  rels.remove(ids[1]);
  rels.remove(ids[2]);
  pkg.set('xl/workbook.xml', xml.replace(`r:id="${ids[2]}"`, `r:id="${ids[0]}"`));
  const file = await pkg.write();
  const from = { size: file.length, sha256: 'x' };
  for (const book of [await readWorkbook(file), (await mapWorkbook(workbookImage(await readWorkbook(file), from).slice(), file, from))!]) {
    const d = new Editor(book);
    d.do(1, { kind: 'deleteSheet', sheet: 1 });
    d.do(0, { kind: 'deleteSheet', sheet: 0 });
    const all = [...(await texts(await d.save()))].map(([, x]) => x).join();
    for (const text of ['text1', 'text2']) assert.ok(all.includes(text), text);
  }
});

test('what a chart keeps of a deleted sheet is back with the sheet, in its title too; a name of a book is no deleted sheet', async () => {
  const e = new Editor(await readWorkbook(new Uint8Array(readFileSync(new URL('charts.xlsx', FIXTURES)))));
  e.do(0, { kind: 'addSheet', at: 1, name: 'Titles' });
  e.do(1, { kind: 'input', range: at('A1'), text: 'Secret title' });
  await e.save();
  const { pkg } = e.book.source!;
  const part = (e.book.sheets[0] as Worksheet).charts[0].part;
  const ref = (f: string, text: string) => `<c:tx><c:strRef><c:f>${f}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${text}</c:v></c:pt></c:strCache></c:strRef></c:tx>`;
  const xml = (await pkg.text(part)).replace(/<c:chart>(<c:title>.*?<\/c:title>)?/s, () => `<c:chart><c:title>${ref('Titles!$A$1', 'Secret title')}</c:title>`).replace('</c:valAx>', `<c:title>${ref('Book.xlsx!Axis', 'an axis')}</c:title></c:valAx>`);
  assert.ok(xml.includes('an axis') && xml.includes('Secret title'));
  pkg.set(part, xml);
  const chart = async () => (await texts(await e.save())).get(part)!;
  e.do(1, { kind: 'deleteSheet', sheet: 1 });
  const without = await chart();
  assert.ok(!without.includes('Secret title') && without.includes('an axis') && without.includes('Book.xlsx!Axis'));
  e.history.undo();
  const back = await chart();
  assert.ok(back.includes('Titles!$A$1') && back.includes('Secret title') && back.includes('an axis'));
});
