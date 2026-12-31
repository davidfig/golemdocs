// Embeds made links in open notes that are edited together (src/formats/embedSwap.ts, `swap` in ops/src/collab.ts): whoever does it, and
// however many at the same moment, each is one link, and what it showed is nowhere.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphLength, paragraphsIn, paragraphText, WordDocument } from '@golemdocs/docx';
import { CollabServer, Replica, type ClientMessage, type Operation, type ServerMessage } from '@golemdocs/ops';
import { embeddedParagraphs, shownEmbeds } from '../src/formats/embedMarks.ts';
import { resolveEmbeds } from '../src/formats/embeds.ts';
import { bindEmbeds, nextEmbedSwap } from '../src/formats/embedSwap.ts';
import { documentToMarkdown, markdownToDocument } from '../src/formats/markdown.ts';

function random(seed: number): () => number {
  let s = seed * 2654435761;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function png(): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes[19] = bytes[23] = 10;
  return bytes;
}

const SOURCES = [
  'One\n\n![[Secret]]\n\nTwo ![[Secret.png]] and ![[Map.png]] three\n\n![[Plan]]\n\n![[Secret]]\n\n![[Secret.png]]\n',
  '![[Secret]]\n\n![[Secret]]\n',
  '![[Secret]]\n\nEnd\n',
];
const HIDDEN = /combination|1234|table cell/;
const secret = (body: string) => body.startsWith('Secret');

/** The note with its embeds shown, as a file each client starts from. */
async function shownNote(source: string): Promise<Uint8Array> {
  const document = await markdownToDocument(source);
  await resolveEmbeds(document, async (title) => {
    if (title.endsWith('.png')) return { kind: 'image', bytes: png() };
    return { kind: 'document', document: await markdownToDocument(title === 'Secret' ? '# combination\n\n1234 here.\n\n| table cell | b |\n| --- | --- |\n| 1234 | d |\n' : 'The plan.\n') };
  });
  new Replica(document); // gives the paragraphs their ids
  return document.write();
}

function hide(replica: Replica): number {
  bindEmbeds(replica);
  const ids = { id: (p: Parameters<Replica['id']>[0]) => replica.id(p), newId: () => replica.newId() };
  let n = 0;
  for (let ops = nextEmbedSwap(replica.doc, ids, secret); ops; ops = nextEmbedSwap(replica.doc, ids, secret)) {
    replica.external(ops, { swap: true });
    if (++n > 100) throw new Error('no end to it');
  }
  return n;
}
const textOf = (document: WordDocument) => paragraphsIn(document.body).map(paragraphText).join('\n');
/** The embeds the source has, in order, whatever else was typed. */
const embedsOf = (document: WordDocument) => [...documentToMarkdown(document).matchAll(/!\[\[(.*?)\]\]/g)].map((m) => m[1]);

/** `clients` type and hide at random moments, with messages delivered in random order. */
async function together(source: string, seed: number, clients: number, hiders: number): Promise<void> {
  const rand = random(seed);
  const file = await shownNote(source);
  const server = new CollabServer();
  const peers: { replica: Replica; outbox: ClientMessage[]; inbox: ServerMessage[]; hides: number }[] = [];
  for (let c = 0; c < clients; c++) {
    const replica = new Replica(await WordDocument.read(file), { clientId: `c${c}`, random: random(seed * 31 + c) });
    const peer = { replica, outbox: [] as ClientMessage[], inbox: [] as ServerMessage[], hides: c < hiders ? 10 + Math.floor(rand() * 4) : -1 };
    server.connect((m) => peer.inbox.push(structuredClone(m)));
    replica.connect((m) => peer.outbox.push(structuredClone(m)), 0);
    peers.push(peer);
  }
  const typing = (replica: Replica): Operation[] => {
    const inEmbeds = embeddedParagraphs(replica.doc.body);
    const list = paragraphsIn(replica.doc.body).filter((p) => !inEmbeds.has(replica.id(p)) && !/Secret|Map|Plan/.test(paragraphText(p)));
    const p = list[Math.floor(rand() * list.length)];
    if (!p) return [];
    return [{ type: 'insertText', paragraph: replica.id(p), offset: Math.floor(rand() * (paragraphLength(p) + 1)), text: 'x' }];
  };
  const deliver = (peer: (typeof peers)[number], out: boolean) => {
    if (out) {
      const m = peer.outbox.shift();
      if (m) server.submit(m);
      return;
    }
    const m = peer.inbox.shift();
    if (!m) return;
    bindEmbeds(peer.replica);
    peer.replica.receive(m);
  };
  for (let i = 0; i < 120; i++) {
    for (const peer of peers) if (peer.hides === i) hide(peer.replica);
    const peer = peers[Math.floor(rand() * peers.length)]!;
    if (rand() < 0.3) {
      const ops = typing(peer.replica);
      if (ops.length) peer.replica.edit(ops);
    } else deliver(peer, rand() < 0.5);
  }
  const drain = () => {
    while (peers.some((p) => p.outbox.length || p.inbox.length)) {
      const busy = peers.filter((p) => p.outbox.length || p.inbox.length);
      const peer = busy[Math.floor(rand() * busy.length)]!;
      deliver(peer, !peer.inbox.length || (peer.outbox.length > 0 && rand() < 0.5));
    }
  };
  drain();
  const same = (when: string) => {
    const expected = JSON.stringify(peers[0]!.replica.doc.body);
    for (const { replica } of peers) {
      assert.deepEqual(replica.sync, { version: server.version, unconfirmed: 0 });
      assert.equal(JSON.stringify(replica.doc.body), expected, `everyone has the same, ${when} (seed ${seed})`);
      assert.doesNotMatch(textOf(replica.doc), HIDDEN);
      assert.ok(shownEmbeds(replica.doc.body).every((e) => !secret(e.body)));
      // (Undo of older steps is close, not exact, once others have edited beside them: it may take a letter of the link's own text.)
      assert.deepEqual(when === 'after' ? embedsOf(replica.doc) : embedsOf(replica.doc).map((e) => e!.split('|')[0]), written, `each embed once, ${when} (seed ${seed})`);
    }
  };
  const written = [...source.matchAll(/!\[\[(.*?)\]\]/g)].map((m) => m[1]);
  same('after');
  for (const { replica } of peers) while (replica.undo());
  drain();
  same('undone');
}

for (const [i, source] of SOURCES.entries()) {
  test(`one hides them while others type (${i + 1})`, async () => {
    for (let seed = 1; seed <= 20; seed++) await together(source, seed, 3, 1);
  });
  test(`all hide them at the same moment (${i + 1})`, async () => {
    for (let seed = 1; seed <= 40; seed++) await together(source, seed, 3, 3);
  });
}

test('hidden once, there is nothing more to hide', async () => {
  for (const source of SOURCES) {
    const replica = new Replica(await WordDocument.read(await shownNote(source)));
    assert.ok(hide(replica) > 0);
    assert.equal(hide(replica), 0);
    assert.equal(documentToMarkdown(replica.doc), source);
    // Nor once written and read again.
    assert.equal(hide(new Replica(await WordDocument.read(await replica.doc.write()))), 0);
  }
});

test('an edit made in an embedded note is not put back elsewhere by Undo, when someone else’s copy hides it', async () => {
  const file = await shownNote(SOURCES[0]!);
  const server = new CollabServer();
  const [a, b] = await Promise.all(['a', 'b'].map(async (clientId) => new Replica(await WordDocument.read(file), { clientId })));
  const queues = [[], []] as ServerMessage[][];
  const sent: ClientMessage[] = [];
  [a!, b!].forEach((r, i) => {
    server.connect((m) => queues[i]!.push(structuredClone(m)));
    r.connect((m) => sent.push(structuredClone(m)), 0);
  });
  const settle = () => {
    while (sent.length || queues.some((q) => q.length)) {
      while (sent.length) server.submit(sent.shift()!);
      [a!, b!].forEach((r, i) => {
        bindEmbeds(r);
        while (queues[i]!.length) r.receive(queues[i]!.shift()!);
      });
    }
  };
  const p = paragraphsIn(b!.doc.body).find((x) => paragraphText(x).startsWith('1234'))!;
  b!.edit([{ type: 'delete', paragraph: b!.id(p), from: 0, to: 4 }]);
  settle();
  hide(a!);
  settle();
  while (b!.undo());
  settle();
  for (const r of [a!, b!]) assert.doesNotMatch(textOf(r.doc), HIDDEN);
});

test('what is still on its way in an embedded note does not land beside it when someone else’s copy hides it first, though this one hid it too', async () => {
  for (const mine of ['deleted and undone', 'typed'])
    for (const hides of [false, true]) {
      const file = await shownNote('Before\n\n![[Secret]]\n\nAfter\n');
      const server = new CollabServer();
      const [a, b] = await Promise.all(['a', 'b'].map(async (clientId) => new Replica(await WordDocument.read(file), { clientId })));
      const out: ClientMessage[][] = [[], []];
      const inbox: ServerMessage[][] = [[], []];
      [a!, b!].forEach((r, i) => {
        server.connect((m) => inbox[i]!.push(structuredClone(m)));
        r.connect((m) => out[i]!.push(structuredClone(m)), 0);
      });
      const p = a!.id(paragraphsIn(a!.doc.body).find((x) => paragraphText(x).startsWith('1234'))!);
      bindEmbeds(a!);
      if (mine === 'typed') a!.edit([{ type: 'insertText', paragraph: p, offset: 4, text: ' combination' }]);
      else {
        a!.edit([{ type: 'delete', paragraph: p, from: 0, to: 10 }]);
        a!.undo();
      }
      if (hides) hide(a!);
      // Someone else types, then hides it: what is on its way here is made again twice.
      b!.edit([{ type: 'insertText', paragraph: b!.id(paragraphsIn(b!.doc.body)[0]!), offset: 0, text: 'Well ' }]);
      const settle = () => {
        for (let n = 0; n < 6; n++)
          for (const i of [1, 0]) {
            for (let m = out[i]!.shift(); m; m = out[i]!.shift()) server.submit(m);
            const r = [a!, b!][i]!;
            for (let m = inbox[i]!.shift(); m; m = inbox[i]!.shift()) {
              bindEmbeds(r);
              r.receive(m);
            }
          }
      };
      for (let m = out[1]!.shift(); m; m = out[1]!.shift()) server.submit(m);
      for (const [i, r] of [a!, b!].entries()) for (let m = inbox[i]!.shift(); m; m = inbox[i]!.shift()) (bindEmbeds(r), r.receive(m));
      hide(b!);
      settle();
      const what = `${mine}${hides ? ', hidden here too' : ''}`;
      for (const r of [a!, b!]) assert.equal(textOf(r.doc), 'Well Before\nSecret\nAfter', what);
      while (a!.undo());
      settle();
      for (const r of [a!, b!]) assert.equal(textOf(r.doc), 'Well Before\nSecret\nAfter', `${what}, all undone`);
    }
});
