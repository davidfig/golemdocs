// Undo across saves: what an undo brings back (a deleted sheet, a chart) is in the file saved after it, with everything that
// hangs on it. Each file is read again and compared, model and parts, with one saved before the edit.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { OpcPackage } from '@golemdocs/docx';
import { History } from '../src/sheet/edit.ts';
import { Kind } from '../src/sheet/model/column.ts';
import { Workbook, isWorksheet } from '../src/sheet/model/workbook.ts';
import { Worksheet } from '../src/sheet/model/worksheet.ts';
import type { EditOp } from '../src/sheet/protocol.ts';
import { parseRange } from '../src/sheet/refs.ts';
import { readWorkbook } from '../src/sheet/xlsx/read.ts';
import { writeWorkbook } from '../src/sheet/xlsx/write.ts';

const at = (name: string) => parseRange(name)!;
const FIXTURES = new URL('./fixtures/sheets/', import.meta.url);

/** What a workbook holds, but for where it is kept in its file (part names, relationship ids, the XML as read). */
function contents(book: Workbook): unknown {
  const WHERE = new Set(['rId', 'part', 'drawingPart', 'element', 'xml', 'drawn', 'refreshed', 'generate', 'look', 'id', 'summary']);
  // A new chart's settings that its kind has no use for (a bar chart's hole) are not in its file.
  for (const unused of ['holeSize', 'gapWidth']) WHERE.add(unused);
  const sheets = book.sheets.map((s) => {
    if (!isWorksheet(s)) return { ...s };
    const cells: unknown[] = [];
    s.grid.columns.forEach((column, c) => {
      column?.forEach(0, 2000, (r, kind, value, style) => cells.push([r, c, kind, kind === Kind.String ? book.strings.get(value) : value, style]));
      for (const f of column?.formulas ?? []) cells.push([f.first, f.last, c, f.text, f.ref]);
    });
    return {
      name: s.name, state: s.state, cells, merges: s.merges, tables: s.tables, notes: s.notes.map((n) => [n.row, n.col, n.author, n.text]), links: s.links, charts: s.charts, sparklines: s.sparklines,
      drawings: s.drawings.map((d) => [d.anchor, Object.values(d.rels).map((r) => r.target)]), pivots: s.pivots, conditional: s.conditional, validations: s.validations, pageSetup: s.pageSetup, scenarios: s.scenarios, protection: s.protection,
    };
  });
  return JSON.parse(JSON.stringify({ names: book.names, sheets }, (k, v) => (WHERE.has(k) ? undefined : v)));
}

/** The file's parts, by name, and what each points at (nothing may point at a part that is not there). */
async function parts(bytes: Uint8Array): Promise<unknown> {
  const pkg = await OpcPackage.read(bytes);
  const out: Record<string, string[]> = {};
  for (const name of ['', ...pkg.partNames]) {
    const rels = await pkg.relationships(name);
    for (const r of rels.list) if (!r.external) assert.ok(pkg.has(rels.partName(r)), `${name} points at ${r.target}, which is not in the file`);
    out[name] = rels.list.map((r) => `${r.type.split('/').pop()} ${r.external ? r.target : rels.partName(r)}`).sort();
  }
  return out;
}

/** Edits a workbook as the worker does, saving it now and then. */
class Editor {
  readonly history: History;
  constructor(readonly book: Workbook) {
    this.history = new History(book);
  }
  do(sheet: number, op: EditOp): void {
    assert.equal(this.history.apply(sheet, op).message, undefined);
  }
  async save(): Promise<{ model: unknown; parts: unknown; bytes: Uint8Array }> {
    const bytes = await writeWorkbook(this.book, { recalculate: false });
    for (const s of this.book.sheets) if (isWorksheet(s)) s.dirty = { cells: false, layout: false };
    this.book.dirty = this.book.styles.dirty = false;
    const model = contents(await readWorkbook(bytes));
    assert.deepEqual(model, contents(this.book), 'the file holds what is in memory');
    return { model, parts: await parts(bytes), bytes };
  }
}

/** Three sheets that read each other, the middle one with something of everything that has a part of its own. */
function made(): Editor {
  const book = new Workbook();
  ['First', 'Middle', 'Last'].forEach((name, i) => book.sheets.push(new Worksheet(name, i + 1)));
  const e = new Editor(book);
  const type = (sheet: number, name: string, text: string) => e.do(sheet, { kind: 'input', range: at(name), text });
  type(0, 'A1', '=Middle!A2');
  type(2, 'A1', 'last');
  [['k', 'v'], ['a', '1'], ['b', '2']].forEach(([k, v], i) => (type(1, `A${i + 1}`, k), type(1, `B${i + 1}`, v)));
  e.do(1, { kind: 'createTable', range: at('A1:B3') });
  e.do(1, { kind: 'note', row: 5, col: 0, text: 'a note', author: 'Ada' });
  e.do(1, { kind: 'link', range: at('A8'), link: { target: 'https://example.com/' } });
  e.do(1, { kind: 'insertChart', chart: 'column', range: at('A1:B3') });
  return e;
}

test('Delete Sheet, saved, undone and saved again: the sheet is in the file, with all it had', async () => {
  const e = made();
  // As a file opened, saved before and never saved: the sheet's part is in it, or only now made.
  const before = await e.save();
  e.do(1, { kind: 'deleteSheet', sheet: 1 });
  const without = await e.save();
  assert.ok(!JSON.stringify(without.parts).includes('table'), 'nor are its parts left in the file without it');
  e.history.undo();
  const undone = await e.save();
  assert.deepEqual(undone.model, before.model);
  assert.deepEqual(undone.parts, before.parts);
  e.history.redo();
  assert.deepEqual((await e.save()).parts, without.parts);
  e.history.undo();
  assert.deepEqual((await e.save()).parts, before.parts);
  // Edited afterwards, it is written with the edit.
  e.do(1, { kind: 'input', range: at('D9'), text: 'more' });
  await e.save();
});

test('two sheets deleted come back one by one; so does one with a sheet added, renamed or moved since', async () => {
  const two = made();
  const all = await two.save();
  two.do(2, { kind: 'deleteSheet', sheet: 2 });
  const one = await two.save();
  two.do(1, { kind: 'deleteSheet', sheet: 1 });
  await two.save();
  two.history.undo();
  assert.deepEqual((await two.save()).parts, one.parts);
  two.history.undo();
  assert.deepEqual((await two.save()).parts, all.parts);
  two.do(1, { kind: 'deleteSheet', sheet: 1 });
  two.do(1, { kind: 'deleteSheet', sheet: 1 });
  await two.save();
  two.history.undo();
  two.history.undo();
  assert.deepEqual(await two.save().then((x) => x.model), all.model);

  for (const last of [1, 2]) {
    for (const since of [
      { kind: 'addSheet', at: 1, name: 'New' },
      // The deleted sheet's name, taken by another.
      { kind: 'renameSheet', sheet: 0, name: last === 1 ? 'Middle' : 'Last' },
      { kind: 'moveSheet', from: 1, to: 0 },
    ] as EditOp[]) {
      const e = made();
      const before = await e.save();
      e.do(last, { kind: 'deleteSheet', sheet: last });
      const edits = since.kind === 'addSheet' ? 3 : 2;
      await e.save();
      e.do(0, since);
      if (since.kind === 'addSheet') e.do(1, { kind: 'input', range: at('A1'), text: 'new' });
      const later = await e.save();
      for (let i = 0; i < edits; i++) e.history.undo();
      const undone = await e.save();
      assert.deepEqual([undone.model, undone.parts], [before.model, before.parts], `${since.kind}, sheet ${last}`);
      for (let i = 0; i < edits; i++) e.history.redo();
      assert.deepEqual((await e.save()).model, later.model);
    }
  }
});

test('each sheet of the sample files deleted and brought back across saves keeps charts, pictures, notes, pivots and print settings', async () => {
  for (const name of readdirSync(FIXTURES).filter((f) => /\.xls[xm]$/.test(f))) {
    const open = async () => new Editor(await readWorkbook(new Uint8Array(readFileSync(new URL(name, FIXTURES)))));
    const { sheets } = (await open()).book;
    if (sheets.length < 2) continue;
    for (let i = 0; i < sheets.length; i++) {
      const e = await open();
      const was = await parts(new Uint8Array(readFileSync(new URL(name, FIXTURES))));
      const model = contents(e.book);
      if (e.history.apply(i, { kind: 'deleteSheet', sheet: i }).message) continue;
      const write = async () => {
        const bytes = await writeWorkbook(e.book, { recalculate: false });
        for (const s of e.book.sheets) if (isWorksheet(s)) s.dirty = { cells: false, layout: false };
        e.book.dirty = false;
        return bytes;
      };
      await parts(await write());
      e.history.undo();
      const bytes = await write();
      assert.deepEqual(contents(await readWorkbook(bytes)), model, `${name}, sheet ${i + 1}`);
      const now = (await parts(bytes)) as Record<string, string[]>;
      // Excel's list of the order of calculation goes with any change of a formula.
      const listed = (x: unknown) => JSON.stringify(Object.entries(x as Record<string, string[]>).filter(([k]) => !/calcChain/.test(k)).map(([k, v]) => [k, v.filter((r) => !/calcChain/.test(r))]).sort());
      assert.equal(listed(now), listed(was), `${name}, sheet ${i + 1}`);
    }
  }
});

test('a chart deleted and brought back across saves is in the file again, in its place', async () => {
  const e = made();
  e.do(1, { kind: 'insertChart', chart: 'line', range: at('A1:B3') });
  const before = await e.save();
  e.do(1, { kind: 'chart', index: 0, change: { remove: true } });
  const without = await e.save();
  e.history.undo();
  const undone = await e.save();
  assert.deepEqual([undone.model, undone.parts], [before.model, before.parts]);
  e.history.redo();
  assert.deepEqual((await e.save()).parts, without.parts);
  e.history.undo();
  // The sheet deleted too, in between.
  e.do(1, { kind: 'deleteSheet', sheet: 1 });
  await e.save();
  e.history.undo();
  assert.deepEqual((await e.save()).parts, before.parts);
});

test('a sheet added, saved, undone, saved and redone is whole in the file: a pivot table, notes', async () => {
  const pivot = made();
  await pivot.save();
  pivot.do(1, { kind: 'insertPivot', range: at('A1:B3'), choice: { rows: [0], cols: [], values: [{ field: 1, fn: 'sum' }], filters: [] } });
  const withPivot = await pivot.save();
  pivot.history.undo();
  await pivot.save();
  pivot.history.redo();
  const again = await pivot.save();
  assert.deepEqual([again.model, again.parts], [withPivot.model, withPivot.parts]);

  // Changed before its first save, saved and changed back: still one pivot table, in the same parts.
  const changed = made();
  changed.do(1, { kind: 'insertPivot', range: at('A1:B3'), choice: { rows: [0], cols: [], values: [{ field: 1, fn: 'sum' }], filters: [] } });
  const on = changed.book.activeSheet;
  changed.do(on, { kind: 'pivotField', index: 0, field: 0, sort: 'descending' });
  const first = await changed.save();
  changed.history.undo();
  assert.deepEqual((await changed.save()).parts, first.parts);

  const e = made();
  await e.save();
  e.do(0, { kind: 'addSheet', at: 0, name: 'New' });
  e.do(0, { kind: 'input', range: at('A1:B3'), text: '4' });
  e.do(0, { kind: 'note', row: 0, col: 0, text: 'here', author: 'Ada' });
  e.do(0, { kind: 'insertChart', chart: 'column', range: at('A1:B2') });
  const all = await e.save();
  for (let i = 0; i < 4; i++) e.history.undo();
  await e.save();
  for (let i = 0; i < 4; i++) e.history.redo();
  assert.deepEqual((await e.save()).model, all.model);
});

/** A file as versions before 0.71.3 saved it after Delete Sheet, a save and an Undo: the tab is listed, its part points nowhere. */
async function damaged(e: Editor, indexes: number[]): Promise<Uint8Array> {
  const { bytes } = await e.save();
  const pkg = await OpcPackage.read(bytes);
  const rels = await pkg.relationships('xl/workbook.xml');
  for (const i of indexes) rels.remove(e.book.source!.parts[i].rId);
  return pkg.write();
}

test('a tab whose contents nothing in the file points to gets them back, when only one part can be them', async () => {
  const e = made();
  const whole = await e.save();
  const file = await damaged(e, [1]);
  const book = await readWorkbook(file);
  assert.deepEqual(contents(book), whole.model);
  // Saved, the file is whole.
  const saved = await new Editor(book).save();
  assert.deepEqual([saved.model, saved.parts], [whole.model, whole.parts]);

  // Which part is which of two tabs is a guess: neither is touched, and saving loses neither part.
  const two = await readWorkbook(await damaged(made(), [1, 2]));
  assert.deepEqual(two.sheets.map(isWorksheet), [true, false, false]);
  two.dirty = true;
  const kept = (await OpcPackage.read(await writeWorkbook(two))).partNames;
  assert.equal(kept.filter((n) => n.startsWith('xl/worksheets/')).length, 3);
});

test('no tab is given another’s contents: not when two share an id, nor when the parts’ numbers don’t agree', async () => {
  // What a version before 0.71.3 saved after Delete Sheet, a save, Undo, Add Sheet and a save: the new sheet took the id.
  const shared = async () => {
    const e = made();
    e.do(0, { kind: 'addSheet', at: 3, name: 'New' });
    e.do(3, { kind: 'input', range: at('A1'), text: 'new' });
    const pkg = await OpcPackage.read((await e.save()).bytes);
    const rels = await pkg.relationships('xl/workbook.xml');
    const [, middle, , added] = e.book.source!.parts;
    rels.remove(middle.rId);
    const xml = await pkg.text('xl/workbook.xml');
    return { pkg, middle, added, xml, rels };
  };
  // The first sheet's part lost its relationship too, so one tab is lost and one part (not that tab's) is loose.
  const { pkg, middle, added, xml, rels } = await shared();
  const first = rels.list.find((r) => r.target.endsWith('sheet1.xml'))!;
  pkg.delete(middle.part);
  rels.remove(first.id);
  pkg.set('xl/workbook.xml', xml.replace(`"${first.id}"`, `"${added.rId}"`));
  const book = await readWorkbook(await pkg.write());
  assert.deepEqual(book.sheets.map(isWorksheet), [true, false, true, true]);

  // The lost tab's own part is gone, and the loose one is another sheet's: only its number tells.
  const other = await shared();
  other.pkg.delete(other.middle.part);
  other.pkg.set('xl/worksheets/sheet9.xml', await other.pkg.text('xl/worksheets/sheet1.xml'), other.pkg.contentType('xl/worksheets/sheet1.xml'));
  assert.deepEqual((await readWorkbook(await other.pkg.write())).sheets.map(isWorksheet), [true, false, true, true]);
});

test('lost tabs deleted take the loose parts out of the file with them, and an Undo brings both back', async () => {
  const sheetsIn = async (bytes: Uint8Array) => (await OpcPackage.read(bytes)).partNames.filter((n) => n.startsWith('xl/worksheets/')).length;
  const e = new Editor(await readWorkbook(await damaged(made(), [1, 2])));
  e.do(0, { kind: 'input', range: at('C1'), text: 'x' });
  assert.equal(await sheetsIn((await e.save()).bytes), 3);
  e.do(1, { kind: 'deleteSheet', sheet: 1 });
  assert.equal(await sheetsIn((await e.save()).bytes), 3, 'one tab is still lost');
  e.do(1, { kind: 'deleteSheet', sheet: 1 });
  assert.equal(await sheetsIn((await e.save()).bytes), 1);
  e.history.undo();
  assert.equal(await sheetsIn((await e.save()).bytes), 3);
  e.history.redo();
  assert.equal(await sheetsIn((await e.save()).bytes), 1);
});

test('a lost tab whose id is another part’s now can be deleted without that part', async () => {
  const pkg = await OpcPackage.read((await made().save()).bytes);
  const rels = await pkg.relationships('xl/workbook.xml');
  const id = (end: string) => rels.list.find((r) => r.target.endsWith(end))!.id;
  const xml = (await pkg.text('xl/workbook.xml')).replace(`"${id('sheet2.xml')}"`, `"${id('styles.xml')}"`);
  rels.remove(id('sheet2.xml'));
  pkg.set('xl/workbook.xml', xml);
  const e = new Editor(await readWorkbook(await pkg.write()));
  e.do(1, { kind: 'deleteSheet', sheet: 1 });
  const saved = await OpcPackage.read((await e.save()).bytes);
  assert.ok(saved.has('xl/styles.xml'));
  assert.ok((await saved.relationships('xl/workbook.xml')).list.some((r) => r.target.endsWith('styles.xml')));
});
