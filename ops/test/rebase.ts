// Schedules of several people editing one document through a server, for the rebase tests (rebase.test.ts): late and lost messages,
// Enter, joins, tables, undo, and someone's replica taking something out for everyone at once (`swap`, as embeds do).

import { deepEqual, equal } from 'node:assert/strict';
import { findContainer, normalizeInlines, paragraphLength, paragraphsIn, paragraphText, WordDocument, type Block, type Hyperlink, type Paragraph, type RunContent, type TableCell, type TableRow, type Wrapper } from '@golemdocs/docx';
import { blockKey, CollabServer, Engine, Replica, type ClientMessage, type Operation, type ServerMessage } from '../src/index.ts';
import { randomText, rng, type Rand } from './fuzz.ts';

const canon = (value: unknown): unknown => (Array.isArray(value) ? value.map(canon) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, canon(v)])) : value);
export const bodyOf = (doc: WordDocument): string => JSON.stringify(canon(doc.body));
export const textOf = (doc: WordDocument): string => paragraphsIn(doc.body).map(paragraphText).join('\n');

export const run = (text: string, properties: object = {}) => ({ kind: 'run' as const, properties, attrs: {}, content: [{ kind: 'text' as const, text }] });
export const para = (children: Paragraph['children']): Paragraph => ({ kind: 'paragraph', properties: {}, children, attrs: {} });
/** Stands for an embedded picture: one position, taken out for a link. */
const PICTURE: RunContent = { kind: 'raw', xml: { name: 'w:sym', attrs: { 'w:char': 'F04A' }, children: [] } } as unknown as RunContent;
const pictureRun = () => ({ kind: 'run' as const, properties: {}, attrs: {}, content: [structuredClone(PICTURE)] });
const isPicture = (item: RunContent) => item.kind !== 'text' && JSON.stringify(item).includes('F04A');
export const link = (text: string): Hyperlink => ({ kind: 'hyperlink', url: `doc:${text}`, attrs: {}, children: [run(text)] }) as unknown as Hyperlink;
/** Stands for an embedded note. */
const note = (...texts: string[]): Wrapper<Block> => ({ kind: 'wrapper', shell: { name: 'w:sdt', attrs: {}, children: [{ name: 'w:sdtPr', attrs: {}, children: [] }] }, contentElement: 'w:sdtContent', children: texts.map((t) => para([run(t)])) }) as unknown as Wrapper<Block>;
const table = (...rows: string[][]): Block => ({ kind: 'table', properties: {}, grid: rows[0]!.map(() => 3000), rows: rows.map((cells): TableRow => ({ kind: 'row', properties: {}, attrs: {}, cells: cells.map((t): TableCell => ({ kind: 'cell', properties: {}, attrs: {}, children: [para([run(t)])] })) })) });

/** Documents with everything in them; the words in <> are the ones the tests follow. */
const LAYOUTS: (() => Block[])[] = [
  () => [para([run('<one>')]), note('hidden', 'more'), para([run('<two>'), pictureRun(), run('<three>')]), para([run('<four>')])],
  () => [note('hidden'), note('hidden', 'more'), para([run('<end>')])],
  () => [para([pictureRun(), run('<after>')]), table(['<a>', '<b>'], ['<c>', '<d>']), note('hidden'), table(['<e>', '<f>']), para([])],
  () => [para([run('<one><two><three>')]), para([run('<four><five>')]), para([run('<six>')])],
];

export async function layout(n: number): Promise<Uint8Array> {
  const doc = await WordDocument.create();
  doc.body = LAYOUTS[n % LAYOUTS.length]!();
  new Replica(doc); // gives the paragraphs their ids
  return doc.write();
}

/** Takes the pictures and notes out, each for a link, as edits whose first removal removes it. */
export function swapOut(replica: Replica): number {
  let n = 0;
  for (;;) {
    const ops = nextSwap(replica);
    if (!ops) return n;
    replica.external(ops, { swap: true });
    if (++n > 200) throw new Error('no end to swapping');
  }
}
function nextSwap(replica: Replica): Operation[] | null {
  const { body } = replica.doc;
  for (const [i, block] of body.entries()) {
    if (block.kind !== 'wrapper' || !paragraphsIn([block]).length) continue;
    const [previous, next] = [body[i - 1], body[i + 1]];
    const beside = previous?.kind === 'paragraph' ? { after: replica.id(previous) } : next?.kind === 'paragraph' ? { after: replica.id(next), before: true } : null;
    if (!beside) continue; // (between tables: the app empties it, embedSwap.ts)
    const p = para([link('note')]);
    p.attrs['w14:paraId'] = replica.newId();
    return [{ type: 'removeBlocks', ...beside, keys: [blockKey(block)] }, { type: 'insertBlocks', ...beside, blocks: [p] }];
  }
  for (const p of paragraphsIn(body)) {
    let offset = 0;
    for (const inline of p.children) {
      const own = paragraphLength(para([inline]));
      if (inline.kind === 'run') {
        for (const item of inline.content) {
          if (isPicture(item)) {
            const at = offset;
            return [{ type: 'insertContent', paragraph: replica.id(p), offset: at + 1, content: [link('picture')] }, { type: 'delete', paragraph: replica.id(p), from: at, to: at + 1 }];
          }
          offset += item.kind === 'text' ? item.text.length : 1;
        }
      } else offset += own;
    }
  }
  return null;
}

/** Any edit at all: only that everyone ends up with the same is asked of it. */
function anyEdit(replica: Replica, rand: Rand): Operation[] {
  const p = rand.pick(paragraphsIn(replica.doc.body));
  const id = replica.id(p);
  const length = paragraphLength(p);
  const at = rand.int(length + 1);
  const cell = (): TableCell => {
    const q = para(rand.bool() ? [] : normalizeInlines([run(randomText(rand, 2, 0))]));
    q.attrs['w14:paraId'] = replica.newId();
    return { kind: 'cell', properties: {}, attrs: {}, children: [q] };
  };
  const container = findContainer(replica.doc.body, p)!;
  const i = container.indexOf(p);
  const next = container[i + 1];
  const r = rand();
  if (r < 0.2) return [{ type: 'insertText', paragraph: id, offset: at, text: randomText(rand, 2, 0.1) }];
  if (r < 0.32) return [{ type: 'delete', paragraph: id, from: at, to: rand.bool(0.15) ? Number.MAX_SAFE_INTEGER : at + rand.range(1, 8) }];
  if (r < 0.38) return [{ type: 'formatText', paragraph: id, from: at, to: at + rand.range(1, 9), format: { bold: rand.bool(0.7) ? true : null } }];
  if (r < 0.54) return [{ type: 'split', paragraph: id, offset: at, id: replica.newId(), properties: structuredClone(p.properties) }];
  if (r < 0.66) return next?.kind === 'paragraph' ? [{ type: 'merge', paragraph: id, next: replica.id(next) }] : [];
  if (r < 0.7) {
    const later = container.slice(i + 2).find((b): b is Paragraph => b.kind === 'paragraph');
    return later ? [{ type: 'removeBetween', after: id, before: replica.id(later) }] : [];
  }
  if (r < 0.74) {
    const q = para([run(randomText(rand, 2, 0))]);
    q.attrs['w14:paraId'] = replica.newId();
    return [{ type: 'insertBlocks', after: id, blocks: [q], ...(rand.bool() && { before: true }) }];
  }
  if (r < 0.8) {
    const before = rand.bool();
    const some = (before ? container.slice(0, i) : container.slice(i + 1)).filter(() => rand.bool(0.4)).slice(0, 2);
    return some.length ? [{ type: 'removeBlocks', after: id, keys: some.map(blockKey), ...(before && { before }) }] : [];
  }
  const located = replica.engine.index.locate(p);
  if (!located) return [{ type: 'setParagraphProperties', paragraph: id, properties: { justification: rand.bool() ? 'center' : 'right' } }];
  if (r < 0.87) return [{ type: 'insertRow', paragraph: id, after: rand.bool(), row: { kind: 'row', properties: {}, attrs: {}, cells: located.row.cells.map(cell) } }];
  if (r < 0.92) return [{ type: 'removeRow', paragraph: id }];
  if (r < 0.96) return [{ type: 'insertCell', paragraph: id, after: rand.bool(), cell: cell() }];
  return [{ type: 'removeCell', paragraph: id }];
}

/** What people do with whole words, so that it is known what the document should say in the end. */
class Words {
  private count = 0;
  readonly deleted = new Set<string>();
  readonly all = new Set<string>();
  /** The words typed at the end of a line someone else might have ended: what each was typed after, in its paragraph. */
  constructor(private readonly rand: Rand, source: string) {
    for (const [word] of source.matchAll(/<\w+>/g)) this.all.add(word);
  }
  private fresh(): string {
    const word = `<w${this.count++}>`;
    this.all.add(word);
    return word;
  }
  edit(replica: Replica): Operation[] {
    const { rand } = this;
    const p = rand.pick(paragraphsIn(replica.doc.body).filter((q) => !q.children.some((c) => c.kind === 'hyperlink') && !/hidden|more/.test(paragraphText(q))));
    if (!p) return [];
    const paragraph = replica.id(p);
    // (A picture is one position, as is anything that isn't text.)
    const words: { word: string; from: number }[] = [];
    let offset = 0;
    for (const inline of p.children) {
      if (inline.kind === 'run') for (const item of inline.content) {
        if (item.kind === 'text') for (const m of item.text.matchAll(/<\w+>/g)) words.push({ word: m[0], from: offset + m.index });
        offset += item.kind === 'text' ? item.text.length : 1;
      }
    }
    const at = rand.pick([0, offset, ...words.map((w) => w.from)]);
    const r = rand();
    if (r < 0.4 || !words.length) return [{ type: 'insertText', paragraph, offset: at, text: this.fresh() }];
    if (r < 0.65) {
      const id = replica.newId();
      return [{ type: 'split', paragraph, offset: at, id, properties: {} }, ...(rand.bool() ? [{ type: 'insertText' as const, paragraph: id, offset: 0, text: this.fresh() }] : [])];
    }
    if (r < 0.75) {
      const container = findContainer(replica.doc.body, p)!;
      const next = container[container.indexOf(p) + 1];
      return next?.kind === 'paragraph' ? [{ type: 'merge', paragraph, next: replica.id(next) }] : [];
    }
    const { word, from } = rand.pick(words);
    if (r < 0.82) return [{ type: 'formatText', paragraph, from, to: from + word.length, format: { bold: true } }];
    this.deleted.add(word);
    return [{ type: 'delete', paragraph, from, to: from + word.length }, ...(rand.bool(0.3) ? [{ type: 'insertText' as const, paragraph, offset: from, text: this.fresh() }] : [])];
  }
  /** What is wrong with a document: words lost, there twice, or there still. */
  check(text: string): string[] {
    const wrong: string[] = [];
    for (const word of this.all) {
      const n = text.split(word).length - 1;
      if (this.deleted.has(word) ? n > 0 : n !== 1) wrong.push(`${word} ${this.deleted.has(word) ? 'deleted, but there' : n ? 'there' : 'lost'}${n ? ` ${n} times` : ''}`);
    }
    return wrong;
  }
}

export interface Schedule {
  layout: number;
  people: number;
  steps: number;
  /** How many of them take the pictures and notes out, each on its own. */
  swappers: number;
  /** Only with nothing of their own unconfirmed, as the app does. */
  waits?: boolean;
  /** Whole words, typed, deleted, joined and split: what is left is checked too. Else any operation. */
  words: boolean;
  undo?: boolean;
  lossy?: boolean;
}

/** Runs one schedule, and returns what is wrong in the end (nothing, if all is well); throws if people have different documents. */
export async function play(seed: number, s: Schedule, make: (doc: WordDocument, client: number, random: () => number) => Replica = (doc, c, random) => new Replica(doc, { clientId: `c${c}`, random })): Promise<{ wrong: string[]; rejected: number }> {
  const rand = rng(seed);
  const file = await layout(s.layout);
  const start = await WordDocument.read(file);
  const words = new Words(rand, textOf(start));
  const server = new CollabServer();
  let rejected = 0;
  const people: { replica: Replica; out: ClientMessage[]; in: ServerMessage[]; swaps: boolean }[] = [];
  for (let c = 0; c < s.people; c++) {
    const person = { replica: make(await WordDocument.read(file), c, rng(seed * 31 + c)), out: [] as ClientMessage[], in: [] as ServerMessage[], swaps: c < s.swappers };
    server.connect((m) => person.in.push(structuredClone(m)));
    person.replica.connect((m) => person.out.push(structuredClone(m)), 0);
    people.push(person);
  }
  type Person = (typeof people)[number];
  const deliver = (p: Person, out: boolean) => {
    if (out) {
      const m = p.out.shift();
      if (m && !(s.lossy && rand.bool(0.2)) && !server.submit(m)) rejected++;
    } else {
      const m = p.in.shift();
      if (m) p.replica.receive(m);
    }
  };
  const swap = (p: Person) => (s.waits && p.replica.sync!.unconfirmed ? 0 : swapOut(p.replica));
  for (let i = 0; i < s.steps; i++) {
    const p = rand.pick(people);
    if (p.swaps && i > s.steps / 6 && rand.bool(0.2)) swap(p);
    const r = rand();
    if (r < 0.36) {
      const ops = s.words ? words.edit(p.replica) : anyEdit(p.replica, rand);
      if (ops.length) p.replica.edit(ops);
    } else if (s.undo && r < 0.42) p.replica.undo();
    else if (s.undo && r < 0.46) p.replica.redo();
    else deliver(p, rand.bool());
    if (s.lossy && rand.bool(0.03)) {
      while (p.in.length) deliver(p, false);
      p.out.length = 0;
      p.replica.resubmit();
    }
  }
  const settle = () => {
    for (let guard = 0; guard < 50_000; guard++) {
      const busy = people.filter((p) => p.out.length || p.in.length);
      if (busy.length) {
        const p = rand.pick(busy);
        deliver(p, !p.in.length || (p.out.length > 0 && rand.bool()));
        continue;
      }
      const waiting = people.filter((p) => p.replica.sync!.unconfirmed > 0);
      if (!waiting.length) return;
      for (const p of waiting) p.replica.resubmit();
    }
    throw new Error('never everything confirmed');
  };
  settle();
  for (let round = 0, n = 1; s.swappers && n; round++) {
    if (round > 20) throw new Error('swapping never settles');
    n = 0;
    for (const p of people) if (p.swaps) n += swap(p);
    settle();
  }
  const log = new Engine(await WordDocument.read(file));
  for (const tx of server.log) log.apply(tx.ops);
  const expected = bodyOf(log.doc);
  for (const [c, { replica }] of people.entries()) {
    equal(bodyOf(replica.doc) === expected, true, `client ${c} has another document than the log: ${textOf(replica.doc).replaceAll('\n', ' | ')}  --  ${textOf(log.doc).replaceAll('\n', ' | ')}`);
    deepEqual(replica.sync, { version: server.version, unconfirmed: 0 });
    for (const q of paragraphsIn(replica.doc.body)) equal(replica.paragraph(replica.id(q)), q);
  }
  const wrong = s.words && !s.undo ? words.check(textOf(log.doc)) : [];
  if (s.words && !s.undo && s.swappers) {
    // Each picture and note one link, no more. (One between two others' notes has no paragraph beside it: left.)
    const count = (doc: WordDocument, kind: string) => paragraphsIn(doc.body).flatMap((p) => p.children).filter((c) => c.kind === 'hyperlink' && c.url === `doc:${kind}`).length;
    const pictures = JSON.stringify(start.body).split('F04A').length - 1;
    if (count(log.doc, 'picture') !== pictures) wrong.push(`${count(log.doc, 'picture')} links for ${pictures} pictures`);
    const notes = start.body.filter((b) => b.kind === 'wrapper').length;
    const left = log.doc.body.filter((b) => b.kind === 'wrapper').length;
    if (count(log.doc, 'note') + left !== notes) wrong.push(`${count(log.doc, 'note')} links and ${left} left, for ${notes} notes`);
  }
  return { wrong, rejected };
}
