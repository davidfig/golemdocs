// Files that versions before 0.71.3 saved with old results on the sheets they did not write: calculated once when opened,
// through the sheet worker as the page drives it. And what a sheet written for its results alone keeps.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OpcPackage } from '@golemdocs/docx';
import { History } from '../src/sheet/edit.ts';
import { Engine } from '../src/sheet/formula/engine.ts';
import { Kind } from '../src/sheet/model/column.ts';
import { Workbook } from '../src/sheet/model/workbook.ts';
import { Worksheet } from '../src/sheet/model/worksheet.ts';
import type { EditOp, FromWorker, ToWorker } from '../src/sheet/protocol.ts';
import { parseRange } from '../src/sheet/refs.ts';
import { readWorkbook } from '../src/sheet/xlsx/read.ts';
import { writeWorkbook } from '../src/sheet/xlsx/write.ts';

const at = (name: string) => parseRange(name)!;

const inbox: FromWorker[] = [];
Object.assign(globalThis, { self: globalThis, postMessage: (m: FromWorker) => void inbox.push(m) });
await import('../src/sheet/worker.ts');
const send = (m: ToWorker) => (globalThis as unknown as { onmessage: (e: { data: ToWorker }) => void }).onmessage({ data: m });

/** The worker's next message of a kind (with an id, the answer to that request). */
async function answer<T extends FromWorker['t']>(t: T, id?: number): Promise<Extract<FromWorker, { t: T }>> {
  for (const until = Date.now() + 10_000; Date.now() < until; await new Promise((r) => setTimeout(r, 5))) {
    const failed = inbox.find((m) => m.t === 'error' || m.t === 'failed');
    assert.equal(failed, undefined, JSON.stringify(failed));
    const i = inbox.findIndex((m) => m.t === t && (id === undefined || ('id' in m && m.id === id)));
    if (i >= 0) return inbox.splice(i, 1)[0] as Extract<FromWorker, { t: T }>;
  }
  throw new Error(`no ${t}`);
}

let ids = 0;
/** Opens a file; its memory image when it is read (none when it was opened from one). */
async function open(file: Uint8Array, image: ArrayBuffer | null = null): Promise<ArrayBuffer | null> {
  inbox.length = 0;
  send({ t: 'open', name: 'a.xlsx', bytes: file.slice().buffer, image: image && image.slice(0) });
  const { fromImage } = await answer('opened');
  assert.equal(fromImage, !!image);
  return fromImage ? null : (await answer('image')).bytes;
}
async function edit(sheet: number, op: EditOp): Promise<void> {
  const id = ++ids;
  send({ t: 'edit', id, sheet, op });
  await answer('changed', id);
}
async function step(t: 'undo' | 'redo'): Promise<void> {
  const id = ++ids;
  send({ t, id });
  await answer('changed', id);
}
async function shows(sheet: number, name: string): Promise<string> {
  const id = ++ids;
  send({ t: 'cell', id, sheet, row: at(name).r0, col: at(name).c0 });
  return (await answer('cell', id)).content.display;
}
async function save(): Promise<Uint8Array> {
  const id = ++ids;
  send({ t: 'save', id });
  return new Uint8Array((await answer('saved', id)).file);
}

/** A cell's value in a file, as the file has it. */
async function inFile(file: Uint8Array, sheet: number, name: string): Promise<string | number> {
  const book = await readWorkbook(file);
  const column = (book.sheets[sheet] as Worksheet).grid.columns[at(name).c0]!;
  const value = column.value(at(name).r0);
  return column.kind(at(name).r0) === Kind.String ? book.strings.get(value) : value;
}

/** A workbook's file from cells by sheet, its results replaced by those given; `old`: as a version before 0.71.3 wrote it. */
async function file(sheets: Record<string, Record<string, string>>, results: Record<string, string> = {}, old = true): Promise<Uint8Array> {
  const book = new Workbook();
  const history = new History(book);
  Object.keys(sheets).forEach((name, i) => book.sheets.push(new Worksheet(name, i + 1)));
  Object.values(sheets).forEach((cells, i) => {
    for (const [name, text] of Object.entries(cells)) history.apply(i, { kind: 'input', range: at(name), text });
  });
  new Engine(book).recalculateAll();
  const pkg = await OpcPackage.read(await writeWorkbook(book, { recalculate: false }));
  for (const [where, value] of Object.entries(results)) {
    const [sheet, cell] = where.split('!');
    const part = `xl/worksheets/sheet${sheet}.xml`;
    const xml = await pkg.text(part);
    const formula = new RegExp(`(<c r="${cell}"(?: (?!t=)[^ >]*)*)(?: t="[^"]*")?((?: [^ >]*)*>)(<f[^>]*>[^<]*</f>).*?</c>`);
    const changed = xml.replace(formula, (_, c: string, rest: string, f: string) => `${c}${Number.isNaN(+value) ? ' t="str"' : ''}${rest}${f}<v>${value}</v></c>`);
    assert.match(xml, formula, where);
    pkg.set(part, changed);
  }
  return pkg.write(old ? {} : { stamp: 1 });
}

const TWO = { A: { A1: '7', A2: '1' }, B: { A1: '=A!A1*2', B1: '=A1+1' }, C: { A1: '=1+1' } };

test('old results in a file an older version saved are put right when it opens, and in the file with the next save', async () => {
  const stale = await file(TWO, { '2!A1': '10', '2!B1': '11' });
  const image = await open(stale);
  assert.deepEqual([await shows(1, 'A1'), await shows(1, 'B1')], ['14', '15']);
  await edit(0, { kind: 'input', range: at('A2'), text: '2' });
  const saved = await save();
  assert.deepEqual([await inFile(saved, 1, 'A1'), await inFile(saved, 1, 'B1')], [14, 15]);
  // The sheet whose results were right is not written.
  assert.equal(await (await OpcPackage.read(saved)).text('xl/worksheets/sheet3.xml'), await (await OpcPackage.read(stale)).text('xl/worksheets/sheet3.xml'));

  // Opened from the image made then, the save still puts them in the file.
  await open(stale, image);
  assert.equal(await shows(1, 'A1'), '14');
  await edit(0, { kind: 'input', range: at('A2'), text: '3' });
  assert.equal(await inFile(await save(), 1, 'A1'), 14);
});

test('results left blank for text that is still in the file, on a sheet not written, are put right', async () => {
  await open(await file({ A: { A1: '=B!A1&"!"', A2: '=COUNTIF(B!A1:A2,"T*")', A3: '=LEN(A1)' }, B: { A1: 'Other', A2: 'Two' } }, { '1!A1': '', '1!A2': '0', '1!A3': '0' }));
  assert.deepEqual([await shows(0, 'A1'), await shows(0, 'A2'), await shows(0, 'A3')], ['Other!', '1', '6']);
  await edit(1, { kind: 'input', range: at('C1'), text: '1' });
  assert.equal(await inFile(await save(), 0, 'A1'), 'Other!');
});

test('a formula an old version blocked with the values it had filled itself fills them again; one blocked by something else stays', async () => {
  // As 0.71.2 saved it after Bold and Undo on C1:C3: #SPILL!, with its own values under it.
  const blocked = async (c2: string, full = false) => {
    const bytes = await file({ A: { A1: '5', A2: '6', A3: '7', C1: '=UNIQUE(A1:A3)' } });
    return changed(bytes, async (pkg) => {
      await replaced(pkg, 'xl/worksheets/sheet1.xml', /(<c r="C1")([^>]*>)(<f[^>]*>[^<]*<\/f>)<v>5<\/v>/, '$1 t="e"$2$3<v>#SPILL!</v>');
      if (c2 !== '6') await replaced(pkg, 'xl/worksheets/sheet1.xml', /(<c r="C2"[^>]*><v>)6/, `$1${c2}`);
      if (full) await replaced(pkg, 'xl/workbook.xml', '<calcPr', '<calcPr fullCalcOnLoad="1"');
    });
  };
  const column = async () => [await shows(0, 'C1'), await shows(0, 'C2'), await shows(0, 'C3')];
  for (const full of [false, true]) {
    await open(await blocked('6', full));
    assert.deepEqual(await column(), ['5', '6', '7'], `${full}`);
    await edit(0, { kind: 'input', range: at('A2'), text: '8' });
    assert.deepEqual(await column(), ['5', '8', '7'], `${full}`);
    await open(await blocked('99', full));
    await edit(0, { kind: 'input', range: at('A2'), text: '8' });
    assert.deepEqual((await column()).slice(0, 2), ['#SPILL!', '99'], `${full}`);
  }
});

test('what was typed under an array that had come down to one value stays, though an old version’s file says the array fills it', async () => {
  for (const [formula, first, then, calc] of [['=UNIQUE(A1:A3)', '5', '6', ''], ['=UNIQUE(A1:A3)', '5', '6', 'fullCalcOnLoad="1"'], ['=UNIQUE(A1:A3)', '5', '6', 'calcMode="manual"'], ['=UNIQUE(A1:A3)', '5', '6', 'calcMode="manual" fullCalcOnLoad="1"'], ['=IF(A1=5,A1,SEQUENCE(3))', '5', '#SPILL!', 'iterate="1"'], ['=IF(A1=5,A1,SEQUENCE(3))', '5', '#SPILL!', ''], ['=IF(A1=5,A1,SEQUENCE(3)+TODAY())', '5', '#SPILL!', '']] as const) {
    const bytes = await file({ A: { A1: '5', A2: '5', A3: '5', C1: '=IF(A1,1)', C2: 'mine' } });
    await open(
      await changed(bytes, async (pkg) => {
        await replaced(pkg, 'xl/worksheets/sheet1.xml', /<c r="C1"([^>]*)>.*?<\/c>/, `<c r="C1" cm="1"><f t="array" ref="C1:C2">${formula.slice(1).replace('UNIQUE', '_xlfn.UNIQUE').replace('SEQUENCE', '_xlfn.SEQUENCE')}</f><v>5</v></c>`);
        if (calc) await replaced(pkg, 'xl/workbook.xml', '<calcPr', `<calcPr ${calc}`);
      }),
    );
    assert.deepEqual([await shows(0, 'C1'), await shows(0, 'C2')], [first, 'mine'], `${formula} ${calc}`);
    for (const cell of ['A1', 'A2', 'A3']) await edit(0, { kind: 'input', range: at(cell), text: '6' });
    assert.deepEqual([await shows(0, 'C1'), await shows(0, 'C2')], [then, 'mine'], `${formula} ${calc}`);
  }
});

/** `file`, with changes to its parts. */
async function changed(bytes: Uint8Array, change: (pkg: OpcPackage) => Promise<void>): Promise<Uint8Array> {
  const pkg = await OpcPackage.read(bytes);
  await change(pkg);
  return pkg.write();
}
const replaced = async (pkg: OpcPackage, part: string, from: string | RegExp, to: string) => {
  const was = await pkg.text(part);
  assert.notEqual(was.replace(from, to), was, `${part}: ${from}`);
  pkg.set(part, was.replace(from, to));
};

test('only what old versions can have left old is calculated: the rest of the file stays as it is', async () => {
  const stale = await file({ A: { A1: '7', A2: '1', A3: '2' }, B: { A1: '=A!A1*2', B1: '=A1+1', C1: '=SUM(C5:C9)', C5: '4', D1: '=D5*2', D5: '3', E1: '=ROUND(E5,0)', E5: '1' } }, { '2!A1': '10', '2!B1': '11', '2!C1': '104', '2!D1': '600', '2!E1': '9' });
  await open(stale);
  // Another sheet read, what reads that, a range that may have lost its last rows; not a cell of the same sheet.
  assert.deepEqual(await Promise.all(['A1', 'B1', 'C1', 'D1', 'E1'].map((c) => shows(1, c))), ['14', '15', '4', '600', '9']);
});

test('a result this app may not know better than the file stays when an old file opens', async () => {
  const cells: Record<string, [string, string]> = {
    // Another workbook, by number and by name; its names.
    B1: ['=[1]S!A1*2', '84'], B2: ['=SUM([1]S!A1:A9)', '7'], B3: ["=[1]!Rate*A!A1", '9'], B4: ['=[3]S!A1+A!A1', '5'], B5: ['=[1]Kept!A1+A!A1', '3'],
    // A plain formula in which Excel takes all of a range, or one cell of it.
    C1: ['=SUM(IF(A!A1:A3>2,A!A1:A3))', '3.26'], C2: ['=SUMPRODUCT((A!A1:A3>2)*A!A1:A3)', '99'],
    // What is not in the cells.
    D1: ['=PHONETIC(A!A1)', 'カナ'], D2: ['=CELL("filename",A!A1)', 'x.xlsx'], D3: ['=INFO("osversion")&A!A1', 'Windows'], D4: ['=TEXT(A!A1,"TT.MM.JJJJ")', '07.01.1900'], D5: ['=TODAY()+A!A1', '40000'], D6: ['=MYFUNC(A!A1)', '70'], D7: ['=Nobody*A!A1', '6'], D8: ['=Gone!A1', '8'], D9: ['=GETPIVOTDATA("x",A!A1)', '12'],
    // Its own circle.
    E1: ['=E2+SUM(A!A1:A2)', '1'], E2: ['=E1+1', '2'],
    // These are certain.
    F1: ['=A!A1*2', '14'], F2: ['=[1]Kept!B1+A!A1', '49'], F3: ['=TEXT(A!A1,"0.0")', '7.0'], F4: ['=IFERROR(VLOOKUP(8,A!A1:B3,2,FALSE),"none")', 'none'],
  };
  const formulas = Object.fromEntries(Object.entries(cells).map(([c, [f]]) => [c, f]));
  const results = Object.fromEntries(Object.entries(cells).map(([c, [, v]]) => [`2!${c}`, c.startsWith('F') ? '0' : v]));
  const stale = await changed(await file({ A: { A1: '7', A2: '1', A3: '6' }, B: formulas }, results), async (pkg) => {
    const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    pkg.set('xl/externalLinks/externalLink1.xml', `<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><externalBook r:id="rId1"><sheetNames><sheetName val="S"/><sheetName val="Kept"/></sheetNames><sheetDataSet><sheetData sheetId="0"/><sheetData sheetId="1"><row r="1"><cell r="B1"><v>42</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml');
    (await pkg.relationships('xl/externalLinks/externalLink1.xml')).add(`${REL}/externalLinkPath`, 'Book.xlsx', true);
    const id = (await pkg.relationships('xl/workbook.xml')).add(`${REL}/externalLink`, 'xl/externalLinks/externalLink1.xml');
    await replaced(pkg, 'xl/workbook.xml', '</sheets>', `</sheets><externalReferences><externalReference r:id="${id}"/></externalReferences>`);
  });
  await open(stale);
  // (What is certain was old, and is put right.)
  for (const [c, [f, v]] of Object.entries(cells)) assert.equal(await shows(1, c), c === 'D5' ? '7/6/2009' : v, `${c} ${f}`);
});

test('a right result is not worked out again from one that is kept in doubt, in whatever order they come', async () => {
  // S was saved with its results right, T with old ones: A1 was 5, and is 7.
  const S: Record<string, [string, string]> = {
    C1: ['=T!D1+1', '8'], C2: ['=SUM(T!D1:D2)', '14'], C3: ['=C1*2', '16'], C4: ['=IF(TRUE,T!D1,0)', '7'],
    // A function not known; a circle; references made of text that lead nowhere, seen by IFERROR.
    C5: ['=T!E1+1', '71'], C6: ['=T!E2+1', '31'], C7: ['=T!E4+1', '10'], C8: ['=T!E5+1', '10'], C9: ['=IFERROR(INDIRECT("Gone!A1"),0)', '4'], C10: ['=IFERROR(INDIRECT("[1]S!A1"),0)', '4'], C11: ['=IFERROR(INDIRECT("Nobody"),0)', '4'],
    // One more cell of an array; what is found to be in doubt only once an array before it has grown.
    C12: ['=T!F2+1', '3'], C13: ['=T!H1+1', '8'], C14: ['=SUM(T!H1:H2)', '7'],
    // A cell in doubt that has no result in the file.
    C15: ['=T!D3+1', '9'],
    // Certain.
    B1: ['=T!B1+1', '15'],
  };
  const T: Record<string, [string, string]> = {
    B1: ['=S!A1*2', '10'], D1: ['=VALUE(S!A1&"")', '5'], D2: ['=VALUE(S!A1&"")', '5'], D3: ['=VALUE(S!A1&"")', ''],
    E1: ['=MYFUNC(S!A1)', '50'], E2: ['=E3+S!A1', '20'], E3: ['=E2+1', '21'], E4: ['=INDIRECT("Gone!A"&S!A1)', '9'], E5: ['=OFFSET(S!A1,-1,0)', '9'],
    F1: ['=VALUE(S!A1:A2&"")', '5'], G1: ['=SEQUENCE(S!A1)', '1'], H1: ['=VALUE(G7&"")', '0'],
  };
  const cells = (of: Record<string, [string, string]>) => Object.fromEntries(Object.entries(of).map(([c, [f]]) => [c, f]));
  for (const flip of [false, true]) {
    const [s, t] = flip ? [2, 1] : [1, 2];
    const results = Object.fromEntries([...Object.entries(S).map(([c, [, v]]) => [`${s}!${c}`, v]), ...Object.entries(T).map(([c, [, v]]) => [`${t}!${c}`, v])]);
    const sheets = { S: { A1: '7', A2: '2', ...cells(S) }, T: cells(T) };
    // (The arrays as they were when A1 was 5: G1's had five cells.)
    const stale = await changed(await file(flip ? { T: sheets.T, S: sheets.S } : sheets, results), async (pkg) => {
      const part = `xl/worksheets/sheet${t}.xml`;
      await replaced(pkg, part, 'ref="G1:G7"', 'ref="G1:G5"');
      await replaced(pkg, part, /<c r="G[67]"[^>]*>.*?<\/c>/g, '');
      await replaced(pkg, part, /(<c r="D3"[^>]*>.*?<\/f>)<v>[^<]*<\/v>/, '$1');
    });
    await open(stale);
    for (const [c, [f, v]] of Object.entries(S)) assert.equal(await shows(s - 1, c), v, `${c} ${f} ${flip ? 'after' : 'before'} T`);
    assert.deepEqual(await Promise.all(['B1', 'D1', 'F1', 'F2', 'G5', 'G7', 'H1'].map((c) => shows(t - 1, c))), ['14', '5', '5', '2', '5', '7', '0']);
    // What was tried on the way is not in the file either.
    await edit(s - 1, { kind: 'input', range: at('A20'), text: '1' });
    assert.equal(await inFile(await save(), t - 1, 'H1'), 0);
  }
});

test('a result that reads a What-if data table stays until the table is calculated', async () => {
  const stale = await changed(await file({ S: { A1: '7', C1: '=T!D2+1', C2: '=SUM(T!D2:D3)', C3: '=T!D1' }, T: { A1: '1', C2: '2', C3: '3', D1: '=A1*S!A1', D2: '10', D3: '15' } }, { '1!C1': '15', '1!C2': '35', '2!D1': '5' }), async (pkg) => {
    await replaced(pkg, 'xl/worksheets/sheet2.xml', /(<c r="D2"[^>]*>)<v>/, '$1<f t="dataTable" ref="D2:D3" dt2D="0" dtr="0" r1="A1"/><v>');
  });
  await open(stale);
  assert.deepEqual(await Promise.all(['C1', 'C2', 'C3'].map((c) => shows(0, c))), ['15', '35', '7']);
  await edit(1, { kind: 'input', range: at('A20'), text: '1' });
  assert.deepEqual(await Promise.all([shows(1, 'D2'), shows(1, 'D3'), shows(0, 'C1'), shows(0, 'C2')]), ['14', '21', '15', '35']);
});

test('a formula that reads a tab whose contents were lost keeps its result', async () => {
  const stale = await changed(await file({ A: { A1: '7' }, B: { A1: '=A!A1*2' }, C: { A1: '=A!A1' } }, {}), async (pkg) => {
    const rels = await pkg.relationships('xl/workbook.xml');
    const id = /name="A"[^>]*r:id="([^"]+)"/.exec(await pkg.text('xl/workbook.xml'))![1];
    pkg.delete(rels.partName(rels.byId(id)!));
    rels.remove(id);
  });
  await open(stale);
  assert.deepEqual([await shows(1, 'A1'), await shows(2, 'A1')], ['14', '7']);
});

test('a file that is calculated in another way, or only when asked, is left as it is', async () => {
  for (const calc of ['fullPrecision="0"', 'iterate="1"', 'calcMode="manual"']) {
    await open(await changed(await file(TWO, { '2!A1': '10' }), async (pkg) => {
      const xml = await pkg.text('xl/workbook.xml');
      if (xml.includes('<calcPr')) await replaced(pkg, 'xl/workbook.xml', '<calcPr', `<calcPr ${calc}`);
      else await replaced(pkg, 'xl/workbook.xml', '</workbook>', `<calcPr ${calc}/></workbook>`);
    }));
    assert.equal(await shows(1, 'A1'), '10', calc);
  }
});

test('a file saved by this version, or by another program, is not calculated when it opens', async () => {
  await open(await file(TWO, { '2!A1': '10' }, false));
  assert.equal(await shows(1, 'A1'), '10');
  // (Another program's: its archive has another date.)
  const other = await file(TWO, { '2!A1': '10' });
  const view = new DataView(other.buffer);
  view.setUint16(view.getUint32(other.length - 6, true) + 14, 0x5c21, true);
  await open(other);
  assert.equal(await shows(1, 'A1'), '10');
  // What this version saves says so.
  await edit(1, { kind: 'input', range: at('C5'), text: 'x' });
  assert.equal((await OpcPackage.read(await save())).stamp, 1);
});

test('what cannot be calculated here keeps the result in the file: on opening, and when what it reads changes', async () => {
  const cells = { S: { A1: '5' }, T: { A1: '=MYFUNC(S!A1)', B1: '=A1*2', C1: '=IFERROR(MYFUNC(S!A1),0)', D1: '=S!A1' } };
  const custom = await file(cells, { '2!A1': '70', '2!B1': '1', '2!C1': 'kept', '2!D1': '1' });
  await open(custom);
  // (What reads such a result, which may be old itself, is brought up to date with the next edit.)
  assert.deepEqual([await shows(1, 'A1'), await shows(1, 'B1'), await shows(1, 'C1'), await shows(1, 'D1')], ['70', '1', 'kept', '5']);
  await edit(0, { kind: 'input', range: at('A1'), text: '6' });
  const saved = await save();
  assert.deepEqual([await inFile(saved, 1, 'A1'), await inFile(saved, 1, 'B1'), await inFile(saved, 1, 'C1'), await inFile(saved, 1, 'D1')], [70, 140, 'kept', 6]);
  // Excel, which may know the function, is asked to calculate it.
  assert.match(await (await OpcPackage.read(saved)).text('xl/workbook.xml'), /fullCalcOnLoad="1"/);
  // Typed here, or copied to read another cell, it has no result to keep.
  await edit(1, { kind: 'input', range: at('A3'), text: '=MYFUNC(S!A1)' });
  await edit(1, { kind: 'pasteCells', from: 1, source: at('A1'), at: { row: 4, col: 0 }, what: 'all', transpose: false });
  assert.deepEqual([await shows(1, 'A3'), await shows(1, 'A5')], ['#NAME?', '#NAME?']);
  // A name of the formula's own is no unknown function.
  await edit(1, { kind: 'input', range: at('A7'), text: '=LET(f,LAMBDA(x,x+S!A1),f(1))' });
  await edit(0, { kind: 'input', range: at('A1'), text: '8' });
  assert.equal(await shows(1, 'A7'), '9');
});

test('the first edit after opening deletes the last row a total reads: the total follows, here, on another sheet, and undone', async () => {
  await open(await file({ S: { A1: '1', A2: '10', A3: '100', C1: '=SUM(A1:A3)', D1: '=A3' }, T: { A1: '=SUM(S!A1:A3)', A2: '=A1*2' } }, {}, false));
  const all = async () => [await shows(0, 'C1'), await shows(0, 'D1'), await shows(1, 'A1'), await shows(1, 'A2')];
  await edit(0, { kind: 'deleteRows', at: 2, count: 1 });
  assert.deepEqual(await all(), ['11', '#REF!', '11', '22']);
  const saved = await save();
  assert.deepEqual([await inFile(saved, 0, 'C1'), await inFile(saved, 1, 'A2')], [11, 22]);
  await step('undo');
  assert.deepEqual(await all(), ['111', '100', '111', '222']);
  await step('redo');
  assert.deepEqual(await all(), ['11', '#REF!', '11', '22']);
});

test('a formula that names a sheet not there yet reads it once it is added, and is #REF! again when that is undone', async () => {
  await open(await file({ S: { A1: '=New!A1', A2: '=IFERROR(A1,"none")' } }, {}, false));
  assert.equal(await shows(0, 'A2'), 'none');
  await edit(0, { kind: 'addSheet', at: 0, name: 'New' });
  assert.equal(await shows(1, 'A2'), '0');
  await step('undo');
  assert.equal(await shows(0, 'A2'), 'none');
});

test('a sheet written again for its results alone keeps text with a look of its own, furigana and escapes in its cells', async () => {
  const pkg = await OpcPackage.read(await file({ S: { A1: '5' }, T: { A1: '=S!A1' } }, {}, false));
  const part = 'xl/worksheets/sheet2.xml';
  const cells = [
    '<c r="B1" t="inlineStr"><is><r><rPr><b/></rPr><t>Bold</t></r><r><t xml:space="preserve"> plain</t></r></is></c>',
    '<c r="C1" t="inlineStr"><is><t>漢字</t><rPh sb="0" eb="2"><t>かんじ</t></rPh></is></c>',
    '<c r="D1" t="inlineStr"><is><t>a_x000D_b_x005F_x0041_c</t></is></c>',
  ];
  pkg.set(part, (await pkg.text(part)).replace('</row>', `${cells.join('')}</row>`));
  const image = await open(await pkg.write({ stamp: 1 }));
  const check = async () => {
    assert.deepEqual([await shows(1, 'B1'), await shows(1, 'C1')], ['Bold plain', '漢字']);
    await edit(0, { kind: 'input', range: at('A1'), text: '6' });
    await edit(1, { kind: 'pasteCells', from: 1, source: at('B1'), at: { row: 3, col: 1 }, what: 'all', transpose: false });
    const saved = await save();
    assert.equal(await inFile(saved, 1, 'A1'), 6);
    const xml = await (await OpcPackage.read(saved)).text(part);
    for (const cell of cells) assert.ok(xml.includes(cell), cell);
    assert.ok(xml.includes(cells[0].replace('B1', 'B4')), 'a copy has the look too');
    assert.equal(await inFile(saved, 1, 'D1'), 'a\rb_x0041_c');
  };
  await check();
  await open(await pkg.write({ stamp: 1 }), image);
  await check();
});
