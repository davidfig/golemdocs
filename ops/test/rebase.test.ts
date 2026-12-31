// What happens to edits the server has not confirmed when someone else's come first (collab.ts, mapping.ts): nobody's text is lost,
// moved to another line or there twice, and everyone has the same. Replay a schedule with SEED=n; FUZZ_SEEDS=n runs n times as many.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphsIn, paragraphText, WordDocument, type Block, type Paragraph, type Table, type TableCell, type TableRow } from '@golemdocs/docx';
import { blockKey, CollabServer, Replica, type ClientMessage, type ServerMessage } from '../src/index.ts';
import { forSeeds } from './fuzz.ts';
import { bodyOf, layout, para, play, run, swapOut, type Schedule } from './rebase.ts';

/** Two people with one document, both messages of whom wait until `settle`. `b` is heard first. */
async function pair(file: Uint8Array) {
  const server = new CollabServer();
  const people = await Promise.all(['a', 'b'].map(async (clientId) => ({ replica: new Replica(await WordDocument.read(file), { clientId }), out: [] as ClientMessage[], in: [] as ServerMessage[] })));
  for (const p of people) {
    server.connect((m) => p.in.push(structuredClone(m)));
    p.replica.connect((m) => p.out.push(structuredClone(m)), 0);
  }
  const settle = () => {
    for (let moved = true; moved; ) {
      moved = false;
      for (const p of [...people].reverse()) {
        for (let m = p.out.shift(); m; m = p.out.shift()) moved = !!server.submit(m) || moved;
        for (const q of people) for (let m = q.in.shift(); m; m = q.in.shift()) moved = !!q.replica.receive(m) || true;
      }
    }
    const [a, b] = people.map((p) => p.replica);
    assert.equal(a!.sync!.unconfirmed + b!.sync!.unconfirmed, 0);
    assert.equal(bodyOf(a!.doc), bodyOf(b!.doc), 'both have the same');
  };
  return { a: people[0]!.replica, b: people[1]!.replica, settle };
}
async function written(...blocks: Block[]): Promise<Uint8Array> {
  const doc = await WordDocument.create();
  doc.body = blocks;
  new Replica(doc);
  return doc.write();
}
const lines = (...texts: string[]) => written(...texts.map((t) => para(t ? [run(t)] : [])));
const shown = (r: Replica) => paragraphsIn(r.doc.body).map(paragraphText);
const at = (r: Replica, i: number) => r.id(paragraphsIn(r.doc.body)[i]!);
const enter = (r: Replica, i: number, offset: number): string => {
  const id = r.newId();
  r.edit([{ type: 'split', paragraph: at(r, i), offset, id, properties: {} }]);
  return id;
};
const del = (r: Replica, i: number, from: number, to: number) => r.edit([{ type: 'delete', paragraph: at(r, i), from, to }]);
const type = (r: Replica, i: number, offset: number, text: string) => r.edit([{ type: 'insertText', paragraph: at(r, i), offset, text }]);
const replace = (r: Replica, i: number, from: number, to: number, text: string) => r.edit([{ type: 'delete', paragraph: at(r, i), from, to }, { type: 'insertText', paragraph: at(r, i), offset: from, text }]);
const bold = (r: Replica, i: number, from: number, to: number) => r.edit([{ type: 'formatText', paragraph: at(r, i), from, to, format: { bold: true } }]);
const boldIn = (r: Replica) => paragraphsIn(r.doc.body).map((p) => p.children.map((c) => (c.kind === 'run' && c.properties.bold ? c.content.map((x) => (x.kind === 'text' ? x.text : '')).join('') : '')).join(''));

/** `a` has done several things the server hasn't heard of when `b`'s come. */
const CASES: [string, string[], (a: Replica) => void, (b: Replica) => void, string[]][] = [
  ['Enter and Delete, where someone else deletes the same letter', ['Before X text after'], (a) => (enter(a, 0, 7), del(a, 1, 0, 1)), (b) => del(b, 0, 7, 8), ['Before ', ' text after']],
  ['Enter and Delete, where someone else puts another letter in its place', ['Before X text after'], (a) => (enter(a, 0, 7), del(a, 1, 0, 1)), (b) => replace(b, 0, 7, 8, 'Y'), ['Before Y', ' text after']],
  ['a word deleted by both, with an Enter in the middle of it here', ['one two three'], (a) => (enter(a, 0, 6), del(a, 0, 4, 6), del(a, 1, 0, 1)), (b) => del(b, 0, 4, 7), ['one ', ' three']],
  ['typed, Enter in it, and its first letter deleted', ['kept '], (a) => (type(a, 0, 5, 'abc'), enter(a, 0, 6), del(a, 0, 5, 6)), (b) => type(b, 0, 0, 'also '), ['also kept ', 'bc']],
  ['typed before what was just typed', ['x'], (a) => (type(a, 0, 1, 'world'), type(a, 0, 1, 'hello ')), (b) => type(b, 0, 0, '- '), ['- xhello world']],
  ['typed at the end of the line an Enter ended', ['onetwo'], (a) => (enter(a, 0, 3), type(a, 0, 3, '!')), (b) => type(b, 0, 0, '- '), ['- one!', 'two']],
  ['typed at the start of the line an Enter began', ['onetwo'], (a) => (enter(a, 0, 3), type(a, 1, 0, '!')), (b) => type(b, 0, 0, '- '), ['- one', '!two']],
  ['Enter, and the new line joined to the next', ['one', 'two'], (a) => (enter(a, 0, 3), a.edit([{ type: 'merge', paragraph: at(a, 1), next: at(a, 2) }])), (b) => type(b, 0, 0, '- '), ['- one', 'two']],
  ['lines in between deleted, while someone presses Enter in the line before them', ['first line', 'gone', 'last'], (a) => a.edit([{ type: 'removeBetween', after: at(a, 0), before: at(a, 2) }]), (b) => enter(b, 0, 5), ['first', ' line', 'last']],
  ['a selection over two lines deleted, while someone presses Enter before it', ['first line', 'second line'], (a) => a.edit([{ type: 'delete', paragraph: at(a, 0), from: 6, to: Number.MAX_SAFE_INTEGER }, { type: 'delete', paragraph: at(a, 1), from: 0, to: 7 }, { type: 'merge', paragraph: at(a, 0), next: at(a, 1) }]), (b) => enter(b, 0, 3), ['fir', 'st line']],
  ['deleted to the end of a line, while someone joins the next to it', ['one two', 'three'], (a) => del(a, 0, 3, Number.MAX_SAFE_INTEGER), (b) => b.edit([{ type: 'merge', paragraph: at(b, 0), next: at(b, 1) }]), ['onethree']],
  ['deleted to the end of a line, while someone begins a new one after it', ['one two'], (a) => del(a, 0, 3, Number.MAX_SAFE_INTEGER), (b) => (enter(b, 0, 7), type(b, 1, 0, 'new')), ['one', 'new']],
];
for (const [what, text, mine, theirs, expected] of CASES) {
  test(`${what}: nothing else goes`, async () => {
    const { a, b, settle } = await pair(await lines(...text));
    mine(a);
    theirs(b);
    settle();
    assert.deepEqual(shown(a), expected);
  });
}

test('formatting keeps to its words when both Enter and another edit come between', async () => {
  const { a, b, settle } = await pair(await lines('Before X text after'));
  enter(a, 0, 7);
  bold(a, 1, 0, 1);
  del(b, 0, 7, 8);
  settle();
  assert.deepEqual(boldIn(a), ['', '']);
  bold(a, 1, 1, 5);
  enter(b, 1, 3);
  settle();
  assert.deepEqual([shown(a), boldIn(a)], [['Before ', ' te', 'xt after'], ['', 'te', 'xt']]);
});

test('what is done to a line just begun, or in blocks just put in, stays with it', async () => {
  const { a, b, settle } = await pair(await lines('one', 'two'));
  enter(a, 0, 3);
  a.edit([{ type: 'setParagraphProperties', paragraph: at(a, 1), properties: { justification: 'center' } }]);
  const pasted: Paragraph = { ...para([run('pasted')]), attrs: { 'w14:paraId': a.newId() } };
  a.edit([{ type: 'insertBlocks', after: at(a, 2), blocks: [pasted] }]);
  type(a, 3, 6, ' here');
  del(a, 3, 0, 1);
  type(b, 0, 0, '- ');
  settle();
  assert.deepEqual(shown(a), ['- one', '', 'two', 'asted here']);
  assert.deepEqual(paragraphsIn(a.doc.body).map((p) => p.properties.justification), [undefined, 'center', undefined, undefined]);
});

test('blocks taken out from between tables go back exactly where they were, when someone else’s edit comes first', async () => {
  const table = (text: string): Block => ({ kind: 'table', properties: {}, grid: [3000], rows: [{ kind: 'row', properties: {}, attrs: {}, cells: [{ kind: 'cell', properties: {}, attrs: {}, children: [para([run(text)])] }] }] });
  for (const back of [false, true]) {
    const { a, b, settle } = await pair(await written(para([run('one')]), table('A'), table('B'), table('C'), table('D'), para([run('two')])));
    // B and D, named from a paragraph that is beside neither (or only the one).
    const keys = [a.doc.body[2]!, a.doc.body[4]!].map(blockKey);
    a.edit([back ? { type: 'removeBlocks', after: a.id(a.doc.body[5] as Paragraph), keys, before: true } : { type: 'removeBlocks', after: at(a, 0), keys }]);
    // (Found in the order they are in: put back anywhere else, B would come before A here, and be missed.)
    b.edit([{ type: 'removeBlocks', after: at(b, 0), keys: [b.doc.body[1]!, b.doc.body[2]!].map(blockKey) }]);
    settle();
    assert.deepEqual(shown(a), ['one', 'C', 'two']);
    a.undo();
    settle();
    assert.deepEqual(shown(a), ['one', 'C', 'D', 'two']);
  }
});

test('Enter on either side of a picture that both take out for a link: each stays on its line, and the link is there once', async () => {
  const file = await layout(0); // … <two>PICTURE<three> …
  for (const [offset, expected] of [[5, ['<two>', 'picture<three>']], [6, ['<two>picture', '<three>']]] as const) {
    for (const order of ['Enter, then the link', 'only the link', 'the other does both'] as const) {
      const { a, b, settle } = await pair(file);
      const press = (r: Replica) => enter(r, paragraphsIn(r.doc.body).findIndex((p) => paragraphText(p).startsWith('<two>')), offset);
      if (order === 'Enter, then the link') press(a);
      swapOut(a);
      if (order !== 'Enter, then the link') press(b);
      if (order !== 'only the link') swapOut(b);
      settle();
      assert.deepEqual(shown(a), ['<one>', 'note', ...expected, '<four>'], `Enter at ${offset}: ${order}`);
    }
  }
});

test('the caret before a picture stays there when someone else’s link comes in instead of this one’s', async () => {
  const { a, b } = await pair(await layout(0));
  const caret = { paragraph: at(a, 3), offset: 5 };
  const moved: { paragraph: string; offset: number }[] = [];
  let here = caret;
  a.onMapping = (mapping) => moved.push((here = (({ paragraph, offset }) => ({ paragraph, offset }))(mapping.map(here, 1))));
  swapOut(a);
  b.connect((m) => void a.receive({ type: 'transactions', version: 0, transactions: structuredClone(m.transactions) }), 0);
  swapOut(b);
  assert.ok(moved.length > 1);
  assert.deepEqual(here, caret);
});

const cellOf = (text: string, id?: string): TableCell => ({ kind: 'cell', properties: {}, attrs: {}, children: [{ ...para(text ? [run(text)] : []), attrs: id ? { 'w14:paraId': id } : {} }] });
const rowOf = (...cells: TableCell[]): TableRow => ({ kind: 'row', properties: {}, attrs: {}, cells });
const gridOf = (...rows: TableRow[]): Table => ({ kind: 'table', properties: {}, grid: [1500, 1500], rows });

/** What the editor does to split or merge cells: the table goes, and another with the same paragraphs comes. */
function replaceTable(r: Replica, change: (cells: TableCell[][]) => TableCell[][]): void {
  const old = r.doc.body[1] as Table;
  const cells = structuredClone(old.rows.map((row) => (row as TableRow).cells as TableCell[]));
  const after = r.id(r.doc.body[0] as Paragraph);
  r.edit([{ type: 'removeBlocks', after, keys: [blockKey(old)] }, { type: 'insertBlocks', after, blocks: [{ ...old, rows: change(cells).map((row) => rowOf(...row)) }] }]);
}
const tableEdits: [string, (r: Replica) => void][] = [
  ['deletes the first row', (r) => r.edit([{ type: 'removeRow', paragraph: at(r, 1) }])],
  ['deletes the first column', (r) => r.edit([{ type: 'removeCell', paragraph: at(r, 1) }, { type: 'removeCell', paragraph: at(r, 3) }])],
  ['adds a row above', (r) => r.edit([{ type: 'insertRow', paragraph: at(r, 1), after: false, row: rowOf(cellOf('', r.newId()), cellOf('', r.newId())) }])],
  ['adds a column on the left', (r) => r.edit([{ type: 'insertCell', paragraph: at(r, 1), after: false, cell: cellOf('', r.newId()) }, { type: 'insertCell', paragraph: at(r, 3), after: false, cell: cellOf('', r.newId()) }])],
];
for (const [what, theirs] of tableEdits) {
  test(`text typed in a cell just split, while someone else ${what}: it is still there, once`, async () => {
    const { a, b, settle } = await pair(await written(para([run('one')]), gridOf(rowOf(cellOf('a'), cellOf('b')), rowOf(cellOf('c'), cellOf('d'))), para([run('two')])));
    replaceTable(a, ([first, [c, d]]) => [first!, [c!, d!, cellOf('', a.newId())]]);
    type(a, 5, 0, 'TYPED');
    theirs(b);
    settle();
    assert.equal(shown(a).join().split('TYPED').length, 2, shown(a).join());
  });
  test(`text typed in cells just merged, while someone else ${what}: it stays in the cell it was typed in`, async () => {
    const { a, b, settle } = await pair(await written(para([run('one')]), gridOf(rowOf(cellOf('a'), cellOf('b')), rowOf(cellOf('c'), cellOf('d'))), para([run('two')])));
    const kept = at(a, 4);
    replaceTable(a, ([first, [c, d]]) => [first!, [{ ...d!, children: [...d!.children, ...c!.children] }]]);
    type(a, 3, 1, 'TYPED');
    theirs(b);
    settle();
    assert.equal(paragraphText(a.paragraph(kept)!), 'dTYPED');
  });
}

test('what is still on its way in a note shown inside another goes with it when someone else takes the note out, and nowhere else', async () => {
  for (const change of ['typed', 'deleted, and undone', 'an Enter, and typed'] as const) {
    const { a, b, settle } = await pair(await lines('Before', 'SECRET', 'After'));
    a.history.bound = new Set([at(a, 1)]);
    if (change === 'typed') type(a, 1, 6, ' MORE');
    else if (change === 'an Enter, and typed') a.history.bound = new Set([at(a, 1), (enter(a, 1, 3), type(a, 2, 0, 'MORE'), at(a, 2))]);
    else {
      del(a, 1, 0, 6);
      a.undo();
    }
    b.edit([{ type: 'removeBetween', after: at(b, 0), before: at(b, 2) }]);
    settle();
    assert.deepEqual(shown(a).filter(Boolean), ['Before', 'After'], change);
    while (a.undo());
    settle();
    assert.deepEqual(shown(a).filter(Boolean), ['Before', 'After'], `${change}, all undone`);
  }
  // In an ordinary document it goes beside where it was.
  const { a, b, settle } = await pair(await lines('Before', 'line', 'After'));
  type(a, 1, 4, ' MORE');
  b.edit([{ type: 'removeBetween', after: at(b, 0), before: at(b, 2) }]);
  settle();
  assert.match(shown(a).join(), /MORE/);
});

test('Undo takes back what was typed, and no more, when the file changed outside since and someone else’s edit comes', async () => {
  for (const confirmed of [false, true])
    for (const theirsAt of [0, 7, 13]) {
      const { a, b, settle } = await pair(await lines('one two three'));
      type(a, 0, 4, 'NEW ');
      if (confirmed) settle();
      a.external([{ type: 'insertText', paragraph: at(a, 0), offset: 0, text: 'OUTSIDE ' }]);
      type(b, 0, confirmed && theirsAt ? theirsAt + 4 : theirsAt, '!');
      settle();
      const before = shown(a)[0]!;
      a.undo();
      settle();
      assert.equal(shown(a)[0], before.replace('NEW ', ''), `${confirmed ? 'confirmed' : 'on its way'}, theirs at ${theirsAt}`);
    }
});

test('a note taken out here, with what was deleted in it still on its way: Undo puts none of it beside it', async () => {
  const { a, b, settle } = await pair(await lines('Before', 'SECRET', 'After'));
  a.history.bound = new Set([at(a, 1)]);
  del(a, 1, 0, 6);
  a.external([{ type: 'removeBetween', after: at(a, 0), before: at(a, 2) }]);
  type(b, 0, 0, '- ');
  settle();
  while (a.undo());
  settle();
  assert.deepEqual(shown(a), ['- Before', 'After']);
});

const TOGETHER: [string, number, Omit<Schedule, 'layout'>][] = [
  ['words typed, deleted, formatted, joined and split by three', 250, { people: 3, steps: 90, swappers: 0, words: true }],
  ['the same, with messages lost', 150, { people: 3, steps: 90, swappers: 0, words: true, lossy: true }],
  ['the same, while three take the pictures and notes out for links', 250, { people: 3, steps: 90, swappers: 3, words: true }],
  ['the same, with messages lost, two of them', 150, { people: 3, steps: 90, swappers: 2, words: true, lossy: true }],
  ['any edit, undo and redo', 250, { people: 3, steps: 120, swappers: 0, words: false, undo: true }],
  ['any edit, undo and redo, with messages lost, while two take pictures and notes out', 250, { people: 3, steps: 120, swappers: 2, words: false, undo: true, lossy: true }],
];
for (const [what, count, schedule] of TOGETHER) {
  test(`property: ${what}: everyone has the same${schedule.words ? ', and every word is there once unless deleted' : ''}`, async () => {
    let rejected = 0;
    await forSeeds(what, count, async (seed) => {
      const result = await play(seed, { ...schedule, layout: seed });
      assert.deepEqual(result.wrong, []);
      rejected += result.rejected;
    });
    if (!process.env.SEED) assert.ok(rejected > count, `the schedules must have edits cross (${rejected} rejected)`);
  });
}
