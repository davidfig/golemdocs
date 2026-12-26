// Two computers that share a vault folder, one of which syncs after the other has followed what was renamed in the app (src/desktop/vaultFollow.ts),
// and names that change only in case: no document gets another's text, none goes to the trash, and no text is replaced without a version of it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toVaultFile } from '../src/desktop/vaultCodec.ts';
import { followChanges, followMoves } from '../src/desktop/vaultFollow.ts';
import type { CloudFile, LocalFile, ManifestEntry } from '../src/desktop/vaultPlan.ts';
import { read, world, type Doc } from './vaultWorld.ts';

/** What a document says, whichever way it is stored. */
const says = async (bytes: Uint8Array, name = 'x.txt'): Promise<string> => (bytes[0] === 0x50 && bytes[1] === 0x4b ? read((await toVaultFile(bytes, name))!) : read(bytes)).trim();

async function two(files: Record<string, string>, options: { caseless?: boolean } = {}) {
  const w = world(options);
  const [a, b] = [w.computer(), w.computer()];
  const ids = Object.entries(files).map(([name, content]) => w.add(name, content));
  await a.settle();
  await b.settle();
  const content = async (id: string) => (w.docs.has(id) ? says(w.docs.get(id)!.bytes) : 'in the trash');
  const kept = async () => Promise.all(w.kept.map((_, i) => says(w.keptBytes[i]!)));
  return { w, a, b, ids, content, kept };
}

test('a document renamed, and another given its old name: each keeps its text on every computer', async () => {
  for (const [old, next, away] of [['notes.txt', 'plan.txt', 'old notes.txt'], ['notes.md', 'plan.md', 'old notes.md'], ['x.env', 'y.env', 'z.env']] as const) {
    for (const steps of [1, 2]) for (const edited of [false, true]) {
      const label = `${old}, ${steps} syncs, ${edited ? 'edited' : 'as it was'}`;
      const { w, a, b, ids: [first, second], content } = await two({ [old]: 'first', [next]: 'second' });
      w.change(first!, { name: away });
      w.change(second!, { name: old });
      for (let i = 0; i < steps; i++) await b.sync();
      const place = old.endsWith('.env') ? `${old}.txt` : old;
      if (edited && w.disk()[place]?.trim() === 'second') w.put(place, 'second, edited');
      for (let i = 0; i < 3; i++) for (const pc of [a, b]) await pc.sync();
      const now = edited && steps === 2 ? 'second, edited' : 'second';
      assert.deepEqual([await content(first!), (await content(second!)).startsWith('second'), w.docs.size], ['first', true, 2], label);
      if (steps === 2) assert.equal(await content(second!), now, label);
      assert.deepEqual(w.trashed(), [], label);
      assert.deepEqual(Object.values(w.disk()).map((t) => t.trim()).sort(), ['first', await content(second!)], label);
      await a.settle();
      await b.settle();
    }
  }
});

test('documents that swap names, two or three of them, swap files at the first sync', async () => {
  for (const names of [['a.txt', 'b.txt'], ['a.md', 'b.md', 'F/c.md'], ['x.env', 'y.env']]) for (const caseless of [true, false]) {
    const { w, a, b, ids, content } = await two(Object.fromEntries(names.map((name, i) => [name, `text ${i}`])), { caseless });
    for (const [i, id] of ids.entries()) {
      const to = names[(i + 1) % names.length]!;
      w.change(id, { name: to.split('/').at(-1)!, dir: to.includes('/') ? 'F' : '' });
    }
    assert.deepEqual(await a.sync(), [], names.join());
    assert.deepEqual(await b.sync(), [], names.join());
    const onDisk = (name: string) => w.disk()[name.endsWith('.env') ? `${name}.txt` : name]?.trim();
    for (const [i, id] of ids.entries()) assert.deepEqual([await content(id), onDisk(names[(i + 1) % names.length]!)], [`text ${i}`, `text ${i}`], names.join());
    assert.deepEqual([w.trashed(), w.docs.size], [[], names.length]);
    await a.settle();
    await b.settle();
  }
});

test('a new document under a renamed one\u2019s old name keeps its text, and so does the renamed one', async () => {
  const { w, a, b, ids: [first], content } = await two({ 'notes.txt': 'first' });
  w.change(first!, { name: 'old notes.txt' });
  const fresh = w.add('notes.txt', 'new');
  for (let i = 0; i < 2; i++) await b.sync();
  for (let i = 0; i < 2; i++) for (const pc of [a, b]) await pc.sync();
  assert.deepEqual([await content(first!), await content(fresh), w.docs.size, w.trashed()], ['first', 'new', 2, []]);
});

test('a document renamed twice keeps its last name, though this computer finds its file where another one put it in between', async () => {
  const { w, a, b, ids: [id], content } = await two({ 'notes.txt': 'text' });
  w.change(id!, { name: 'plan.txt' });
  await b.sync();
  w.change(id!, { name: 'ideas.txt' });
  await a.sync();
  assert.deepEqual([w.docs.get(id!)!.name, await content(id!), w.disk(), w.trashed()], ['ideas.txt', 'text', { 'ideas.txt': 'text' }, []]);
  await b.settle();
  await a.settle();
});

test('a document whose file another computer moved and changed is not taken for deleted', async () => {
  const { w, a, b, ids: [id], content } = await two({ 'notes.txt': 'text' });
  w.change(id!, { name: 'plan.txt' });
  await b.sync();
  w.put('plan.txt', 'edited there');
  await a.sync();
  assert.deepEqual([await content(id!), w.docs.size, w.trashed()], ['edited there', 1, []]);
});

test('a file deleted here is deleted in the account, unless the document was changed or renamed there since', async () => {
  for (const change of [null, { content: 'changed' }, { name: 'plan.txt' }]) {
    const w = world();
    const pc = w.computer();
    const id = w.add('notes.txt', 'text');
    await pc.settle();
    w.remove('notes.txt');
    if (change) w.change(id, change);
    await pc.settle();
    assert.equal(w.docs.has(id), !!change);
    assert.deepEqual(Object.keys(w.disk()), change ? [w.docs.get(id)!.name] : []);
  }
});

test('a document renamed and renamed back keeps a version of its text, whatever another computer wrote at its place in between', async () => {
  const { w, a, b, ids: [first, second], content, kept } = await two({ 'a.txt': 'first', 'c.txt': 'second' });
  w.change(first!, { name: 'd.txt' });
  w.change(second!, { name: 'a.txt' });
  await b.sync();
  await b.sync();
  assert.equal(w.disk()['a.txt']?.trim(), 'second');
  w.change(second!, { name: 'e.txt' });
  w.change(first!, { name: 'a.txt' });
  await a.sync();
  assert.ok((await content(first!)) === 'first' || (await kept()).includes('first'), w.calls.join(', '));
  assert.ok(w.docs.has(first!) && w.docs.has(second!));
});

test('a file renamed to another format on disk does not replace an edit made in the app without keeping it', async () => {
  for (const [from, to] of [['a.md', 'a.txt'], ['config.env', 'notes.txt']] as const) {
    const { w, a, ids: [id], content, kept } = await two({ [from]: 'text' });
    w.change(id!, { content: 'edited in the app' });
    w.move(from.endsWith('.env') ? `${from}.txt` : from, to);
    await a.sync();
    assert.ok((await content(id!)) === 'edited in the app' || (await kept()).includes('edited in the app'), `${from}: ${w.calls.join(', ')}`);
  }
});

test('an edit made in the app reaches a file renamed on disk at the same time', async () => {
  const { w, a, ids: [id], content } = await two({ 'a.txt': 'text' });
  w.change(id!, { content: 'edited in the app' });
  w.move('a.txt', 'b.txt');
  await a.settle();
  assert.deepEqual([w.docs.get(id!)!.name, await content(id!), w.disk()['b.txt']?.trim()], ['b.txt', 'edited in the app', 'edited in the app']);
});

test('changing only the case of a name keeps the document and its file, on a disk that ignores case or not', async () => {
  for (const caseless of [true, false]) for (const edited of [false, true]) for (const [from, to] of [['Notes.txt', 'notes.txt'], ['Plan.md', 'PLAN.md']] as const) {
    const label = `${from}, ${caseless ? 'ignores case' : 'exact'}, ${edited ? 'edited' : 'as it was'}`;
    const { w, a, b, ids: [id], content } = await two({ [from]: 'text' }, { caseless });
    w.change(id!, { name: to, ...(edited && { content: 'edited' }) });
    for (let i = 0; i < 2; i++) for (const pc of [a, b]) await pc.sync();
    const now = edited ? 'edited' : 'text';
    assert.deepEqual([w.trashed(), await content(id!), w.docs.get(id!)!.name], [[], now, to], label);
    assert.deepEqual(Object.entries(w.disk()).map(([p, t]) => [p, t.trim()]), [[to, now]], label);
    await a.settle();
    await b.settle();
  }
});

test('changing only the case of a folder\u2019s name keeps every document in it', async () => {
  for (const caseless of [true, false]) {
    const { w, a, b, ids } = await two({ 'Work/a.txt': 'a', 'Work/b.txt': 'b', 'c.txt': 'c' }, { caseless });
    for (const id of ids.slice(0, 2)) w.change(id, { dir: 'work' });
    for (let i = 0; i < 3; i++) for (const pc of [a, b]) assert.deepEqual(await pc.sync(), []);
    assert.deepEqual([w.trashed(), [...w.docs.values()].map((d) => d.dir), Object.values(w.disk()).sort()], [[], ['work', 'work', ''], ['a', 'b', 'c']], String(caseless));
  }
});

test('a rename of case only that stops half way deletes nothing', async () => {
  const w = world({ caseless: true });
  let failing = false;
  const pc = w.computer(false, {
    ...w.ownDisk,
    write: async (path, bytes) => {
      if (failing && !path.startsWith('.')) throw new Error('the app was quit');
      return w.ownDisk.write(path, bytes);
    },
  });
  const id = w.add('Notes.txt', 'text');
  await pc.settle();
  w.change(id, { name: 'notes.txt' });
  failing = true;
  await pc.sync();
  failing = false;
  await pc.settle();
  assert.deepEqual([w.trashed(), w.docs.size, w.disk()], [[], 1, { 'notes.txt': 'text' }]);
});

test('documents renamed back after a swap that stopped half way are not taken for deleted', async () => {
  for (const quit of [false, true]) {
    const w = world();
    let failing = false;
    const pc = w.computer(false, {
      ...w.ownDisk,
      write: async (path, bytes) => {
        if (failing && !path.startsWith('.')) {
          if (quit) w.set({ quit }); // from here on nothing is written, the memory neither
          throw new Error('the disk is full');
        }
        return w.ownDisk.write(path, bytes);
      },
    });
    const [first, second] = [w.add('a.txt', 'first'), w.add('b.txt', 'second')];
    await pc.settle();
    w.change(first, { name: 'b.txt' });
    w.change(second, { name: 'a.txt' });
    failing = true;
    await pc.sync().catch(() => undefined);
    assert.deepEqual(w.disk(), {});
    failing = false;
    w.set({ quit: false });
    w.change(first, { name: 'a.txt' });
    w.change(second, { name: 'b.txt' });
    await pc.settle();
    assert.deepEqual([w.trashed(), w.docs.size, w.disk()], [[], 2, { 'a.txt': 'first', 'b.txt': 'second' }], quit ? 'quit' : 'disk full');
  }
});

test('a place that another computer gave a document is remembered, so its text is kept when it goes to another', async () => {
  const { w, a, b, ids: [first, second], content, kept } = await two({ 'a.txt': 'first', 'b.txt': 'second' }, { caseless: true });
  w.put('a.txt', 'first, edited');
  w.change(second!, { name: 'a.txt', dir: 'f' });
  await a.sync();
  w.change(first!, { dir: 'F' });
  w.change(first!, { content: 'first, edited in the app' });
  await b.sync();
  w.change(first!, { name: 'A.txt', dir: '' });
  for (let i = 0; i < 2; i++) for (const pc of [a, b]) await pc.sync();
  assert.ok((await content(second!)) === 'second' || (await kept()).includes('second'), w.calls.join(', '));
});

/** `followMoves` with each file's text for its hash; `account`: what each document says there. */
const follow = (entries: ManifestEntry[], docs: Record<string, [place: string, text: string]>, files: Record<string, string>, written: Record<string, string> = {}) =>
  followMoves({
    entries,
    cloud: Object.entries(docs).map(([id, [path]]): CloudFile => ({ id, path, updatedAt: 1 })),
    local: Object.entries(files).map(([path, text]): LocalFile => ({ path, size: text.length, mtimeMs: 1 })),
    hashAt: async (path) => files[path]!,
    accountHash: async (id) => docs[id]![1],
    writtenHash: async (path) => written[path] ?? files[path]!,
  });
const link = (id: string, path: string, text: string, cloudUpdatedAt = 1): ManifestEntry => ({ id, path, hash: text, size: text.length, mtimeMs: 1, cloudUpdatedAt });
const linksOf = ({ entries, stale }: Awaited<ReturnType<typeof follow>>) => [Object.fromEntries(entries.map((e) => [e.id, e.path])), stale.map((s) => s.path)];

test('followChanges: a file changed to just what its document says by now needs nothing more; another\u2019s change is not taken for it', async () => {
  const input = (here: string) => ({
    entries: [{ ...link('one', 'a.txt', 'old'), size: 1 }],
    cloud: [{ id: 'one', path: 'a.txt', updatedAt: 2 }],
    local: [{ path: 'a.txt', size: here.length, mtimeMs: 7 }],
    hashAt: async () => here,
    accountHash: async () => 'new',
    writtenHash: async () => here,
  });
  assert.deepEqual(await followChanges(input('new')), [{ id: 'one', path: 'a.txt', hash: 'new', size: 3, mtimeMs: 7, cloudUpdatedAt: 2 }]);
  assert.deepEqual(await followChanges(input('mine')), input('mine').entries);
  const doubted = { ...input('new'), entries: input('new').entries.map((e) => ({ ...e, cloudUpdatedAt: -1 })) }; // (as `followMoves` leaves one)
  assert.deepEqual((await followChanges(doubted))[0]!.cloudUpdatedAt, 2);
  // Two that say the same, written differently, did not change places when each is where the other was written.
  const alike = await followChanges({
    entries: [link('one', 'a.md', '* x'), link('two', 'b.md', '- x')],
    cloud: [{ id: 'one', path: 'a.md', updatedAt: 1 }, { id: 'two', path: 'b.md', updatedAt: 1 }],
    local: [{ path: 'a.md', size: 3, mtimeMs: 7 }, { path: 'b.md', size: 3, mtimeMs: 7 }],
    hashAt: async (path) => (path === 'a.md' ? '- x' : '* x'),
    accountHash: async () => '- x',
    writtenHash: async () => '- x',
  });
  assert.deepEqual(alike.map((e) => e.hash), ['- x', '* x']);
});

test('followMoves removes the file a document left behind, but not one that is another document\u2019s text at its place', async () => {
  const entries = [link('one', 'a.txt', 'old', 0), link('two', 'x.txt', 'else', 0)];
  assert.deepEqual(linksOf(await follow(entries, { one: ['b.txt', 'new'], two: ['x.txt', 'else'] }, { 'a.txt': 'old', 'b.txt': 'new', 'x.txt': 'else' })), [{ one: 'b.txt', two: 'x.txt' }, ['a.txt']]);
  assert.deepEqual(linksOf(await follow(entries, { one: ['b.txt', 'new'], two: ['A.txt', 'old'] }, { 'a.txt': 'old', 'b.txt': 'new' })), [{ one: 'b.txt', two: 'a.txt' }, []]);
});

test('followMoves knows a file for a document\u2019s though the account would write it differently', async () => {
  const docs = { one: ['Work/a.md', '- one\n'] } satisfies Parameters<typeof follow>[1];
  assert.deepEqual(linksOf(await follow([], docs, { 'a.md': '* one' }, { 'a.md': '- one\n' })), [{ one: 'a.md' }, []]);
  assert.deepEqual(linksOf(await follow([], docs, { 'a.md': '* two' }, { 'a.md': '- two\n' })), [{}, []]);
  // Its own old file is still here too.
  assert.deepEqual(linksOf(await follow([link('one', 'b.md', 'old', 0)], docs, { 'b.md': 'old', 'Work/a.md': '* one' }, { 'Work/a.md': '- one\n' })), [{ one: 'Work/a.md' }, ['b.md']]);
});

test('followMoves does not take a changed file for a renamed document\u2019s when it may be another\u2019s', async () => {
  // Its own file is still here, under a third name.
  assert.deepEqual(linksOf(await follow([link('one', 'a.txt', 'old')], { one: ['b.txt', 'old'] }, { 'b.txt': 'mine', 'c.txt': 'old' }))[0], { one: 'a.txt' });
  // The document linked to it was renamed in the account, and its file has not been moved yet.
  const entries = [link('one', 'a.txt', 'first'), link('two', 'b.txt', 'second')];
  assert.deepEqual(linksOf(await follow(entries, { one: ['b.txt', 'first'], two: ['c.txt', 'second'] }, { 'b.txt': 'second, edited' }))[0], { one: 'a.txt', two: 'b.txt' });
});

test('followMoves leaves a file alone when another is where its document goes, unless that one goes too', async () => {
  const docs = { one: ['b.txt', 'first'], two: ['a.txt', 'second'] } satisfies Parameters<typeof follow>[1];
  assert.deepEqual(linksOf(await follow([], docs, { 'a.txt': 'first', 'b.txt': 'second' })), [{ one: 'a.txt', two: 'b.txt' }, []]);
  assert.deepEqual(linksOf(await follow([], docs, { 'a.txt': 'first', 'b.txt': 'mine' })), [{}, []]);
});

test('whatever two computers and the app do, it settles, and no text is replaced by another document\u2019s without a version of it', async () => {
  for (const [names, caseless] of [[['a.txt', 'b.txt', 'c.txt', 'F/a.txt', 'e.md'], false], [['x.env', 'x.env.txt', 'y.env', 'y.env.txt', 'F/x.env'], false], [['a.txt', 'A.txt', 'b.txt', 'B.txt', 'F/a.txt'], true]] as const) {
    for (let seed = 1; seed <= 250; seed++) {
      let x = (seed * 2654435761) >>> 0;
      const random = (n: number) => {
        x ^= x << 13;
        x >>>= 0;
        x ^= x >>> 17;
        x ^= x << 5;
        x >>>= 0;
        return x % n;
      };
      const { w, a, b, ids } = await two({ [names[0]]: 'A0', [names[2]]: 'B0' }, { caseless });
      const path = (d: Doc) => (d.dir ? `${d.dir}/${d.name}` : d.name);
      const log: string[] = [];
      let n = 0;
      for (let i = 0; i < 10; i++) {
        const [op, id] = [random(8), ids[random(2)]!];
        const doc = w.docs.get(id);
        const files = Object.keys(w.disk());
        if (op < 3) log.push(`sync ${op % 2}`), await [a, b][op % 2]!.sync();
        else if (op === 3 && doc) {
          const next = (await says(doc.bytes))[0]! + ++n;
          log.push(`app: ${path(doc)} = ${next}`), w.change(id, { content: next });
        } else if (op < 7 && doc) {
          const to = names[random(names.length)]!;
          if ([...w.docs.values()].some((d) => path(d) === to)) continue;
          log.push(`app: ${path(doc)} -> ${to}`), w.change(id, { name: to.split('/').at(-1)!, dir: to.includes('/') ? 'F' : '' });
        } else if (files.length) {
          const file = files[random(files.length)]!;
          const next = w.disk()[file]!.trim()[0]! + ++n;
          log.push(`disk: ${file} = ${next}`), w.put(file, next);
        }
      }
      for (let i = 0; i < 5; i++) for (const pc of [a, b]) await pc.sync();
      const settled = w.calls.length;
      for (const pc of [a, b]) assert.deepEqual(await pc.sync(), [], `an error that stays (seed ${seed}): ${log.join('; ')}`);
      assert.deepEqual(w.calls.slice(settled), [], `never settles (seed ${seed}): ${log.join('; ')}`);
      const kept = await Promise.all(w.keptBytes.map((bytes) => says(bytes)));
      for (const { was, now } of w.replaced) {
        const [before, after] = [await says(was), await says(now)];
        assert.ok(before[0] === after[0] || kept.includes(before), `${before} replaced by ${after} without a version (seed ${seed}): ${log.join('; ')}`);
      }
    }
  }
});
