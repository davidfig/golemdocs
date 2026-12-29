// The vault on a disk that ignores case, as most do, with folders as the disk and the account really keep them: a folder on disk keeps the
// spelling it was made with, and the account finds a folder by its exact name. Renames of case only (src/desktop/vaultFolderCase.ts), and what
// another computer that shares the folder wrote before this one synced (vaultFollow.ts).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { fromVaultFile, toVaultFile } from '../src/desktop/vaultCodec.ts';
import { vaultKeeps, vaultMaps } from '../src/desktop/vaultFormats.ts';
import { pathKey, safeName } from '../src/desktop/vaultPlan.ts';
import { syncVault, type SyncReport, type VaultHost } from '../src/desktop/vaultSync.ts';

const bytesOf = (s: string) => new TextEncoder().encode(s);
const textOf = (b: Uint8Array) => new TextDecoder().decode(b);

interface Doc { id: string; name: string; folderId: string | null; bytes: Uint8Array; createdAt: number; updatedAt: number }
interface Folder { id: string; name: string; parentId: string | null }

function setup({ caseless = true } = {}) {
  let clock = 1000;
  let ids = 0;
  const key = (path: string) => (caseless ? pathKey(path) : path);
  const files = new Map<string, { path: string; bytes: Uint8Array; mtimeMs: number }>();
  const dirs = new Map<string, string>();
  const docs = new Map<string, Doc>();
  const folders: Folder[] = [];
  const calls: string[] = [];
  const kept: string[] = [];
  let saves = 0;

  const hidden = (path: string) => path.startsWith('.');
  /** The path as the disk lists it: in folders as they are already spelled. */
  const spelled = (path: string): string => {
    const parts = path.split('/');
    let at = '';
    for (const part of parts.slice(0, -1)) {
      const dir = at ? `${at}/${part}` : part;
      if (!dirs.has(key(dir))) dirs.set(key(dir), dir);
      at = dirs.get(key(dir))!;
    }
    return at ? `${at}/${parts.at(-1)}` : parts.at(-1)!;
  };
  const inside = (dir: string) => [...files.keys(), ...dirs.keys()].some((k) => k.startsWith(`${key(dir)}/`));
  /** The folders a file leaves empty go with it, as in the app's shell. */
  const prune = (path: string) => {
    for (let cut = path.lastIndexOf('/'); cut > 0 && !inside(path.slice(0, cut)); cut = path.lastIndexOf('/', cut - 1)) dirs.delete(key(path.slice(0, cut)));
  };
  const put = (path: string, bytes: Uint8Array) => {
    const at = hidden(path) ? path : spelled(path);
    files.set(key(at), { path: files.get(key(at))?.path ?? at, bytes, mtimeMs: ++clock });
    return clock;
  };
  const remove = (path: string) => {
    if (!files.delete(key(path))) throw new Error(`no ${path} (os error 2)`);
    prune(path);
  };
  const disk: VaultHost['disk'] = {
    scan: async () => [...files.values()].filter((f) => !hidden(f.path)).map((f) => ({ path: f.path, size: f.bytes.length, mtimeMs: f.mtimeMs })),
    async read(path) {
      const file = files.get(key(path));
      if (!file) throw new Error(`no ${path} (os error 2)`);
      return file.bytes;
    },
    write: async (path, bytes) => put(path, bytes),
    remove: async (path) => remove(path),
    folders: async () => [...dirs.values()].sort(),
    makeFolder: async (path) => void spelled(`${path}/x`),
    async removeFolder(path) {
      if (inside(path)) return false;
      dirs.delete(key(path));
      return true;
    },
  };

  const at = (parentId: string | null, name: string) => folders.find((f) => f.parentId === parentId && safeName(f.name) === name);
  const folderFor = (dir: string[]): string | null => {
    let parent: string | null = null;
    for (const name of dir) {
      let folder = at(parent, name);
      if (!folder) folders.push((folder = { id: `f${++ids}`, name, parentId: parent }));
      parent = folder.id;
    }
    return parent;
  };
  const cloud: VaultHost['cloud'] = {
    list: async () => ({ docs: [...docs.values()].map(({ bytes: _, ...d }) => d), folders: folders.map((f) => ({ ...f })) }),
    download: async (id) => docs.get(id)!.bytes,
    async replace(id, bytes) {
      calls.push(`replace ${docs.get(id)!.name}`);
      Object.assign(docs.get(id)!, { bytes, updatedAt: ++clock });
      return { updatedAt: clock };
    },
    async create(dir, name, bytes) {
      calls.push(`create ${name}`);
      const id = `c${++ids}`;
      docs.set(id, { id, name, folderId: folderFor(dir), bytes, createdAt: ++clock, updatedAt: clock });
      return { id, updatedAt: clock };
    },
    async place(id, dir, name) {
      calls.push(`place ${name}`);
      Object.assign(docs.get(id)!, { name, folderId: folderFor(dir) });
    },
    keepVersion: async (id) => void kept.push(textOf(docs.get(id)!.bytes)),
    async trash(id) {
      calls.push(`trash ${docs.get(id)!.name}`);
      docs.delete(id);
    },
    async removeFolder(id) {
      folders.splice(folders.findIndex((f) => f.id === id), 1);
    },
    makeFolder: async (dir) => void folderFor(dir),
    async moveFolder(from, to) {
      const find = (dir: string[]) => dir.reduce<Folder | null | undefined>((parent, name) => (parent === undefined ? undefined : at(parent?.id ?? null, name)), null);
      const folder = find(from);
      if (!folder || find(to)) return false;
      Object.assign(folder, { parentId: folderFor(to.slice(0, -1)), name: to.at(-1)! });
      return true;
    },
  };
  const path = (d: Doc): string => {
    let out = d.name;
    for (let f = folders.find((x) => x.id === d.folderId); f; f = folders.find((x) => x.id === f!.parentId)) out = `${f.name}/${out}`;
    return out;
  };
  const place = (to: string) => {
    const parts = to.split('/');
    const name = parts.pop()!;
    return { name, folderId: folderFor(parts) };
  };
  return {
    docs,
    folders,
    cloud,
    drive: disk,
    calls,
    kept,
    saves: () => saves,
    put: (to: string, text: string) => void put(to, bytesOf(text)),
    remove,
    move(from: string, to: string) {
      const { bytes } = files.get(key(from))!;
      files.delete(key(from));
      put(to, bytes);
      prune(from);
    },
    add(to: string, text: string): string {
      const id = `a${++ids}`;
      docs.set(id, { id, ...place(to), bytes: bytesOf(text), createdAt: ++clock, updatedAt: clock });
      return id;
    },
    rename: (id: string, to: string) => void Object.assign(docs.get(id)!, place(to)),
    edit: (id: string, text: string) => void Object.assign(docs.get(id)!, { bytes: bytesOf(text), updatedAt: ++clock }),
    disk: () => Object.fromEntries([...files.values()].filter((f) => !hidden(f.path)).map((f): [string, string] => [f.path, textOf(f.bytes).trim()]).sort()),
    account: () => [...docs.values()].map(path).sort(),
    folderNames: () => folders.map((f) => f.name).sort(),
    computer() {
      let memory: string | null = null;
      let time = 0;
      const sync = (): Promise<SyncReport> =>
        syncVault({
          account: 'u1',
          now: () => (time += 60_000), // (nothing is waited for at a second look)
          hash: async (b) => createHash('sha256').update(b).digest('hex'),
          codec: { toFile: toVaultFile, fromFile: fromVaultFile, kept: vaultKeeps, mapped: vaultMaps },
          disk,
          cloud,
          memory: { load: async () => memory, save: async (text) => (saves++, void (memory = text)) },
        });
      return { sync };
    },
  };
}

type Setup = ReturnType<typeof setup>;
type Computer = ReturnType<Setup['computer']>;

/** Syncs the computers in turn until nothing should be left to do, and checks that nothing is. */
async function settle(w: Setup, ...pcs: Computer[]): Promise<void> {
  for (let i = 0; i < 3; i++) for (const pc of pcs) await pc.sync();
  const before = w.calls.length;
  for (const pc of pcs) assert.deepEqual((await pc.sync()).errors, []);
  assert.deepEqual(w.calls.slice(before), [], 'settled');
}

test('a folder whose capitals changed in the app stays one folder, whatever is done in it on disk next', async () => {
  const next: Record<string, [(w: Setup) => void, account: string[], folders: string[]]> = {
    nothing: [() => {}, ['notes/Sub/c.md', 'notes/a.md', 'notes/b.md'], ['Sub', 'notes']],
    'a new file': [(w) => w.put('Notes/new.md', 'new'), ['notes/Sub/c.md', 'notes/a.md', 'notes/b.md', 'notes/new.md'], ['Sub', 'notes']],
    'a file renamed': [(w) => w.move('Notes/a.md', 'Notes/z.md'), ['notes/Sub/c.md', 'notes/b.md', 'notes/z.md'], ['Sub', 'notes']],
    'a file moved deeper': [(w) => w.move('Notes/a.md', 'Notes/Sub/a.md'), ['notes/Sub/a.md', 'notes/Sub/c.md', 'notes/b.md'], ['Sub', 'notes']],
    'the folder renamed': [(w) => ['a.md', 'b.md', 'Sub/c.md'].forEach((f) => w.move(`Notes/${f}`, `Jobs/${f}`)), ['Jobs/Sub/c.md', 'Jobs/a.md', 'Jobs/b.md'], ['Jobs', 'Sub']],
    'its files deleted': [(w) => ['a.md', 'b.md', 'Sub/c.md'].forEach((f) => w.remove(`Notes/${f}`)), [], []],
  };
  for (const [what, [change, account, folders]] of Object.entries(next)) for (const synced of [true, false]) {
    if (!synced && !['nothing', 'a new file'].includes(what)) continue; // (changed on both sides at once)
    const w = setup();
    const pc = w.computer();
    for (const name of ['a.md', 'b.md', 'Sub/c.md']) w.add(`Notes/${name}`, name);
    await settle(w, pc);
    const id = w.folders.find((f) => f.name === 'Notes')!.id;
    w.folders.find((f) => f.id === id)!.name = 'notes';
    if (synced) await settle(w, pc);
    change(w);
    await settle(w, pc);
    assert.deepEqual([w.account(), w.folderNames()], [account, folders], what);
    if (folders.length) assert.ok(w.folders.some((f) => f.id === id), `${what}: the same folder`);
    if (what !== 'its files deleted') assert.ok(!w.calls.some((c) => c.startsWith('trash')), what);
  }
});

test('a folder renamed on disk whose capitals, and those of one in it, are others in the account: what is new in it goes to the same ones', async () => {
  const w = setup();
  const pc = w.computer();
  w.add('Notes/a.md', 'a');
  w.add('Notes/Sub/c.md', 'c');
  await settle(w, pc);
  for (const folder of w.folders) folder.name = folder.name.toLowerCase();
  await settle(w, pc);
  for (const file of ['a.md', 'Sub/c.md']) w.move(`Notes/${file}`, `Jobs/${file}`);
  w.put('Jobs/Sub/new.md', 'new');
  await settle(w, pc);
  assert.deepEqual([w.account(), w.folderNames()], [['Jobs/a.md', 'Jobs/sub/c.md', 'Jobs/sub/new.md'], ['Jobs', 'sub']]);
});

test('a computer new to the folder takes one spelled otherwise there for the same', async () => {
  const w = setup();
  w.add('Notes/a.md', 'a');
  await settle(w, w.computer());
  w.folders[0]!.name = 'notes';
  await settle(w, w.computer());
  assert.deepEqual([w.account(), w.folderNames(), Object.keys(w.disk())], [['notes/a.md'], ['notes'], ['Notes/a.md']]);
});

test('a folder whose capitals changed on disk is renamed in the account, and is the same one', async () => {
  const w = setup();
  const pc = w.computer();
  w.add('Notes/a.md', 'a');
  await settle(w, pc);
  const { id } = w.folders[0]!;
  w.move('Notes/a.md', 'tmp/a.md');
  w.move('tmp/a.md', 'NOTES/a.md');
  await settle(w, pc);
  assert.deepEqual([w.folders, w.account()], [[{ id, name: 'NOTES', parentId: null }], ['NOTES/a.md']]);
});

test('where case counts, a folder whose capitals changed in the app changes on disk', async () => {
  const w = setup({ caseless: false });
  const pc = w.computer();
  w.add('Notes/a.md', 'a');
  await settle(w, pc);
  w.folders[0]!.name = 'notes';
  await settle(w, pc);
  assert.deepEqual([w.account(), w.disk()], [['notes/a.md'], { 'notes/a.md': 'a' }]);
});

test('a file whose capitals change in the same sync as others are moved is not lost', async () => {
  const w = setup();
  const pc = w.computer();
  const [a, b] = [w.add('a.txt', 'first'), w.add('b.txt', 'second')];
  await settle(w, pc);
  w.rename(a, 'F/a.txt');
  w.rename(b, 'B.txt');
  await settle(w, pc);
  assert.deepEqual([w.account(), w.disk()], [['B.txt', 'F/a.txt'], { 'B.txt': 'second', 'F/a.txt': 'first' }]);
});

test('many files whose capitals changed are written again without saving the memory for each', async () => {
  const w = setup();
  const pc = w.computer();
  const ids = Array.from({ length: 250 }, (_, i) => w.add(`note ${i}.txt`, `text ${i}`));
  await settle(w, pc);
  for (const [i, id] of ids.entries()) w.rename(id, `Note ${i}.txt`);
  const before = w.saves();
  await pc.sync();
  assert.ok(w.saves() - before <= 5, `${w.saves() - before} saves`);
  await settle(w, pc);
  assert.deepEqual(Object.keys(w.disk()).filter((p) => !p.startsWith('Note ')), []);
  assert.equal(w.docs.size, 250);
});

test('names that differ only in how an accent is written are two documents with a file each', async () => {
  const w = setup();
  const pc = w.computer();
  w.add('caf\u00e9.md', 'one');
  w.add('cafe\u0301.md', 'two');
  await settle(w, pc);
  assert.deepEqual([Object.values(w.disk()).sort(), w.docs.size], [['one', 'two'], 2]);
});

test('a document made in the app, and renamed or moved after another computer wrote its file, is not made twice', async () => {
  for (const [name, text] of [['Untitled.txt', 'text'], ['Untitled.md', '* one\n* two'], ['table.csv', 'a,b\n1,2\n'], ['x.env', 'A=1\n']] as const) for (const to of [`Work/${name}`, name.replace(/^[^.]+/, 'Plan')]) for (const onDisk of [false, true]) {
    const label = `${name} to ${to}${onDisk ? ', made on disk' : ''}`;
    const w = setup();
    const [a, b] = [w.computer(), w.computer()];
    w.add('other.txt', 'other');
    await settle(w, a, b);
    if (onDisk) w.put(name.endsWith('.env') ? `${name}.txt` : name, text);
    else w.add(name, text);
    await b.sync();
    const [id, doc] = [...w.docs].find(([, d]) => d.name !== 'other.txt')!;
    w.rename(id, to.endsWith('.env') && doc.name.endsWith('.txt') ? `${to}.txt` : to);
    await settle(w, a, b);
    assert.deepEqual([w.docs.size, Object.keys(w.disk()).length], [2, 2], label);
    assert.ok(!w.calls.some((c) => c.startsWith('trash')), label);
  }
});

test('a new document whose old name went to another new one before this computer synced: each has its own text', async () => {
  const w = setup();
  const [a, b] = [w.computer(), w.computer()];
  w.add('other.txt', 'other');
  await settle(w, a, b);
  const first = w.add('p.txt', 'first');
  await b.sync();
  w.rename(first, 'q.txt');
  w.add('p.txt', 'second');
  await settle(w, a, b);
  assert.deepEqual(w.disk(), { 'other.txt': 'other', 'p.txt': 'second', 'q.txt': 'first' });
});

test('a document given the name of one only the other computer has synced settles, with no copies', async () => {
  for (const [to, edited] of [['a.txt', false], ['A.txt', false], ['a.txt', true], ['A.txt', true]] as const) {
    const w = setup();
    const [a, b] = [w.computer(), w.computer()];
    const c = w.add('c.txt', 'first');
    await settle(w, a, b);
    const n = w.add('a.txt', 'second');
    await b.sync();
    if (edited) w.edit(n, 'second, edited');
    w.rename(c, to);
    await settle(w, a, b);
    assert.ok(textOf(w.docs.get(c)!.bytes).trim() === 'first' && textOf(w.docs.get(n)!.bytes).trim() === (edited ? 'second, edited' : 'second'), to);
    // (Edited since, the file as it was is nobody's any more to this computer, and becomes a document.)
    assert.equal(w.docs.size, edited ? 3 : 2, to);
  }
});

test('an empty file, or one like two others, is not taken for a new document\u2019s', async () => {
  for (const text of ['', 'same']) {
    const w = setup();
    const pc = w.computer();
    w.add('other.txt', 'other');
    await settle(w, pc);
    w.put('mine.txt', text);
    w.add('F/one.txt', text);
    w.add('F/two.txt', text);
    await settle(w, pc);
    assert.deepEqual(Object.keys(w.disk()), ['F/one.txt', 'F/two.txt', 'mine.txt', 'other.txt']);
  }
});

test('many documents deleted, and others given their names, are all in place after one sync', async () => {
  for (const made of ['new', 'renamed']) {
    const w = setup();
    const pc = w.computer();
    const old = Array.from({ length: 8 }, (_, i) => w.add(`${i}.md`, `old ${i}`));
    const others = made === 'renamed' ? old.map((_, i) => w.add(`next ${i}.md`, `new ${i}`)) : [];
    await settle(w, pc);
    for (const id of old) w.docs.delete(id);
    if (made === 'new') old.forEach((_, i) => w.add(`${i}.md`, `new ${i}`));
    others.forEach((id, i) => w.rename(id, `${i}.md`));
    const report = await pc.sync();
    assert.deepEqual([report.errors, report.blocked], [[], undefined], made);
    assert.deepEqual(w.disk(), Object.fromEntries(old.map((_, i) => [`${i}.md`, `new ${i}`])), made);
  }
});

test('a file renamed on disk to the name of a document just made in the app: both keep their text', async () => {
  const w = setup();
  const [a, b] = [w.computer(), w.computer()];
  const first = w.add('a.txt', 'first');
  await settle(w, a, b);
  w.move('a.txt', 'b.txt');
  const second = w.add('b.txt', 'second');
  await settle(w, a, b);
  assert.deepEqual([first, second].map((id) => textOf(w.docs.get(id)!.bytes)), ['first', 'second']);
  assert.deepEqual([w.docs.size, Object.values(w.disk()).sort()], [2, ['first', 'second']]);
});

test('an edit that could not be saved is not passed over because its document was renamed too', async () => {
  const w = setup();
  const pc = w.computer();
  const id = w.add('a.txt', 'text');
  await settle(w, pc);
  w.rename(id, 'b.txt');
  w.put('a.txt', 'edit'); // as long as it was, so only its bytes say so
  const { replace } = w.cloud;
  w.cloud.replace = async () => {
    throw new Error('offline');
  };
  await pc.sync();
  w.cloud.replace = replace;
  await settle(w, pc);
  assert.deepEqual([textOf((await toVaultFile(w.docs.get(id)!.bytes, 'b.txt'))!).trim(), w.disk()], ['edit', { 'b.txt': 'edit' }]);
});

const textAt = async (w: Setup, id: string): Promise<string> => (w.docs.has(id) ? textOf((await toVaultFile(w.docs.get(id)!.bytes, w.docs.get(id)!.name))!).trim() : 'gone');
const failing = (message: string) => async (): Promise<never> => {
  throw new Error(message);
};

test('files that take each other\u2019s names on disk: each document keeps its text, and none is deleted', async () => {
  const renames: Record<string, [from: string, to: string][]> = {
    'one makes way for another': [['notes.txt', 'old notes.txt'], ['plan.txt', 'notes.txt']],
    'two swap': [['notes.txt', 'x.txt'], ['plan.txt', 'notes.txt'], ['x.txt', 'plan.txt']],
    'into a folder': [['notes.txt', 'Old/notes.txt'], ['plan.txt', 'notes.txt']],
  };
  for (const [what, moves] of Object.entries(renames)) for (const others of [0, 1]) {
    const w = setup();
    const pcs = [w.computer(), ...(others ? [w.computer()] : [])];
    const [notes, plan] = [w.add('notes.txt', 'the notes'), w.add('plan.txt', 'the plan')];
    await settle(w, ...pcs);
    for (const [from, to] of moves) w.move(from, to);
    await settle(w, ...pcs);
    assert.deepEqual([await textAt(w, notes), await textAt(w, plan), w.docs.size], ['the notes', 'the plan', 2], what);
    assert.deepEqual(w.account(), Object.keys(w.disk()), what);
    assert.ok(!w.calls.some((c) => /^(trash|create|replace)/.test(c)), what);
  }
});

test('names that change places on disk while the account cannot be reached for one of them: the next sync finishes it', async () => {
  const w = setup();
  const pc = w.computer();
  const [notes, plan] = [w.add('notes.txt', 'the notes'), w.add('plan.txt', 'the plan')];
  await settle(w, pc);
  w.move('notes.txt', 'old notes.txt');
  w.move('plan.txt', 'notes.txt');
  const { place } = w.cloud;
  w.cloud.place = (id, ...to) => (id === notes ? failing('offline')() : place(id, ...to));
  await pc.sync();
  w.cloud.place = place;
  await settle(w, pc);
  assert.deepEqual([await textAt(w, notes), await textAt(w, plan), w.account()], ['the notes', 'the plan', ['notes.txt', 'old notes.txt']]);
});

test('a file saved by way of another one is a change to its document, as many programs save', async () => {
  // The new text is written beside it, and synced there, and then takes its name; the old one may be kept as a backup.
  for (const backup of [false, true]) {
    const w = setup();
    const pc = w.computer();
    const notes = w.add('notes.txt', 'old');
    await settle(w, pc);
    if (backup) w.put('notes.bak.txt', 'old');
    w.put('notes.txt', 'new');
    await settle(w, pc);
    assert.deepEqual([await textAt(w, notes), w.account()], ['new', backup ? ['notes.bak.txt', 'notes.txt'] : ['notes.txt']]);
  }
  const w = setup();
  const pc = w.computer();
  const [notes] = [w.add('notes.txt', 'old'), w.add('notes new.txt', 'new')];
  await settle(w, pc);
  w.move('notes new.txt', 'notes.txt');
  await settle(w, pc);
  assert.deepEqual([await textAt(w, notes!), w.account(), w.kept], ['new', ['notes.txt'], ['old']]);
});

test('documents renamed in the app, and one renamed back, before this computer synced: none is trashed or changed', async () => {
  const w = setup();
  const [a, b] = [w.computer(), w.computer()];
  const [one, two] = [w.add('a.txt', 'first'), w.add('c.txt', 'second')];
  await settle(w, a, b);
  w.rename(two, 'G/F/a.txt');
  w.rename(one, 'c.txt');
  await a.sync();
  w.rename(two, 'b.txt');
  w.rename(one, 'a.txt');
  await b.sync();
  await settle(w, a, b);
  assert.deepEqual([await textAt(w, one), await textAt(w, two), w.docs.size], ['first', 'second', 2]);
  assert.ok(!w.calls.some((c) => /^(trash|replace|create)/.test(c)), w.calls.join(', '));
});

test('a file whose capitals change on disk is still its document\u2019s, though others say the same or it was changed as well', async () => {
  const w = setup();
  const pc = w.computer();
  const ids = [w.add('a.txt', ''), w.add('b.txt', ''), w.add('c.txt', 'text')];
  await settle(w, pc);
  for (const [from, to] of [['a.txt', 'A.txt'], ['b.txt', 'B.txt'], ['c.txt', 'C.txt']] as const) w.move(from, to);
  w.put('C.txt', 'more');
  const { replace } = w.cloud;
  w.cloud.replace = failing('offline');
  await pc.sync(); // (the new name arrives, the text does not yet)
  w.cloud.replace = replace;
  await settle(w, pc);
  assert.deepEqual([ids.map((id) => w.docs.get(id)?.name), await textAt(w, ids[2]!), w.docs.size], [['A.txt', 'B.txt', 'C.txt'], 'more', 3]);
});

test('a document and a file made at once, alike but for the case of their names, are one', async () => {
  for (const caseless of [true, false]) for (const text of ['', 'same']) {
    const w = setup({ caseless });
    const pcs = [w.computer(), w.computer()];
    w.add('other.txt', 'other');
    await settle(w, ...pcs);
    w.add('c.txt', text);
    w.put('C.txt', text);
    await settle(w, ...pcs);
    assert.equal(w.docs.size, 2);
  }
});

test('a file that cannot be read or removed holds up only itself', async () => {
  const w = setup();
  const pc = w.computer();
  const id = w.add('a.txt', 'text');
  await settle(w, pc);
  const { read, remove } = w.drive;
  w.drive.remove = (path) => (path === 'a.txt' ? failing('locked')() : remove(path));
  w.drive.read = (path) => (path === 'mine.txt' ? failing('not allowed')() : read(path));
  w.rename(id, 'b.txt');
  w.put('mine.txt', 'mine, and longer');
  for (const name of ['one.txt', 'two.txt', 'three.txt']) {
    w.add(name, name);
    assert.deepEqual((await pc.sync()).errors.map((e) => e.message).sort(), ['locked', 'not allowed']);
    assert.equal(w.disk()[name], name);
  }
  assert.ok(!w.calls.some((c) => /^(trash|create)/.test(c)), w.calls.join(', '));
  Object.assign(w.drive, { read, remove });
  await settle(w, pc);
  assert.deepEqual([w.docs.size, w.disk()['b.txt'], w.disk()['a.txt']], [5, 'text', undefined]);
});

test('an account with no room for versions still gets its documents to the folder', async () => {
  const w = setup();
  const pc = w.computer();
  w.rename(w.add('a.txt', 'first'), 'a.txt');
  await settle(w, pc);
  w.rename([...w.docs.keys()][0]!, 'old a.txt');
  w.add('a.txt', 'second');
  w.cloud.keepVersion = failing('no room');
  assert.deepEqual((await pc.sync()).errors, []);
  await settle(w, pc);
  assert.deepEqual(w.disk(), { 'a.txt': 'second', 'old a.txt': 'first' });
});

test('nothing is written over a file that waits for its encrypted document, or a video that is only here', async () => {
  const w = setup();
  const pc = w.computer();
  const secret = w.add('a.txt', 'text');
  await settle(w, pc);
  w.put('a.txt', 'edited here');
  const { list, replace } = w.cloud;
  w.cloud.list = async () => {
    const all = await list();
    return { ...all, docs: all.docs.filter((d) => d.id !== secret), encrypted: [secret] };
  };
  w.cloud.replace = (id, bytes) => (id === secret ? failing('locked')() : replace(id, bytes));
  w.add('a.txt', 'another');
  const { scan } = w.drive;
  w.put('clip.mp4', 'the video');
  w.drive.scan = async () => (await scan()).map((f) => (f.path === 'clip.mp4' ? { ...f, size: 3e9 } : f));
  w.add('clip.mp4', 'small');
  for (let i = 0; i < 2; i++) await pc.sync();
  assert.deepEqual(w.disk(), { 'a.txt': 'edited here', 'clip.mp4': 'the video' });
  w.cloud.replace = replace;
  for (let i = 0; i < 2; i++) await pc.sync();
  assert.deepEqual([await textAt(w, secret), w.disk()['a.txt']], ['edited here', 'another']);
});

test('a document whose file may be one that cannot be read now is not taken for deleted', async () => {
  const w = setup();
  const pc = w.computer();
  const id = w.add('a.txt', 'text');
  await settle(w, pc);
  w.move('a.txt', 'b.txt');
  const { read } = w.drive;
  w.drive.read = (path) => (path === 'b.txt' ? failing('not allowed')() : read(path));
  assert.equal((await pc.sync()).errors.length, 1);
  w.drive.read = read;
  await settle(w, pc);
  assert.deepEqual([w.docs.get(id)?.name, w.docs.size], ['b.txt', 1]);
});

test('files that take each other\u2019s names on disk, one of them renamed in the app too: it gets the name it has there', async () => {
  const w = setup();
  const pc = w.computer();
  const [notes, plan] = [w.add('notes.txt', 'the notes'), w.add('plan.txt', 'the plan')];
  await settle(w, pc);
  w.move('notes.txt', 'old notes.txt');
  w.move('plan.txt', 'notes.txt');
  w.rename(notes, 'mine.txt');
  await settle(w, pc);
  assert.deepEqual([await textAt(w, notes), await textAt(w, plan)], ['the notes', 'the plan']);
  assert.deepEqual(w.disk(), { 'mine.txt': 'the notes', 'notes.txt': 'the plan' });
});

test('a file listed with other capitals than it was written with is not taken for a new document\u2019s', async () => {
  const w = setup();
  const pc = w.computer();
  w.rename(w.add('a.txt', 'same'), 'F/a.txt');
  w.folders[0]!.name = 'f';
  w.add('F/a.txt', 'same'); // the account has both folders, the disk one
  await pc.sync();
  w.add('A.txt', 'same');
  await settle(w, pc);
  assert.equal(w.docs.size, 3);
  assert.ok(!w.calls.some((c) => c.startsWith('trash')), w.calls.join(', '));
});

test('two files swap names on disk, and one document gets, but for its case, the other\u2019s name in the app: neither text is written over', async () => {
  const w = setup();
  const pc = w.computer();
  const [one, two] = [w.add('F/a.txt', 'first'), w.add('a.txt', 'second')];
  await settle(w, pc);
  w.move('a.txt', 'x.txt');
  w.move('F/a.txt', 'a.txt');
  w.move('x.txt', 'F/a.txt');
  w.edit(two, 'second, edited');
  w.rename(two, 'A.txt');
  await settle(w, pc);
  assert.deepEqual([await textAt(w, one), await textAt(w, two)], ['first', 'second, edited']);
  assert.deepEqual(Object.values(w.disk()).sort(), ['first', 'second, edited']);
});

test('names swapped on disk after another computer saved a change to one: both computers end with the same, and stop', async () => {
  for (const [what, before] of Object.entries({
    'a document new to this one': (w: Setup) => void w.add('b.txt', 'second'),
    'an edit': (w: Setup) => w.put('a.txt', 'first, edited'),
  })) {
    const w = setup();
    const [a, b] = [w.computer(), w.computer()];
    w.add('a.txt', 'first');
    if (what === 'an edit') w.add('b.txt', 'second');
    await settle(w, a, b);
    before(w);
    await b.sync();
    const texts = Object.values(w.disk()).sort();
    w.move('a.txt', 'x.txt');
    w.move('b.txt', 'a.txt');
    w.move('x.txt', 'b.txt');
    const disk = w.disk();
    await settle(w, a, b);
    assert.deepEqual([w.disk(), w.docs.size], [disk, 2], what);
    assert.deepEqual((await Promise.all([...w.docs.keys()].map((id) => textAt(w, id)))).sort(), texts, what);
    assert.ok(!w.calls.some((c) => /^(trash|create)/.test(c)), what);
  }
});

test('notes.txt edited, then renamed to make way for plan.txt: a computer that had not seen the edit keeps both documents', async () => {
  const w = setup();
  const [a, b] = [w.computer(), w.computer()];
  const [notes, plan] = [w.add('notes.txt', 'the notes'), w.add('plan.txt', 'the plan')];
  await settle(w, a, b);
  w.put('notes.txt', 'the notes, edited');
  await b.sync();
  w.move('notes.txt', 'old notes.txt');
  w.move('plan.txt', 'notes.txt');
  await settle(w, a, b);
  assert.deepEqual([await textAt(w, notes), await textAt(w, plan), w.account()], ['the notes, edited', 'the plan', ['notes.txt', 'old notes.txt']]);
});

test('a file deleted, and another made with the same name in other capitals: what it said is kept as a version', async () => {
  for (const caseless of [true, false]) {
    const w = setup({ caseless });
    const pc = w.computer();
    w.add('Notes.txt', 'first');
    await settle(w, pc);
    w.remove('Notes.txt');
    w.put('notes.txt', 'another');
    await settle(w, pc);
    assert.deepEqual([w.kept, w.disk()], [['first'], { 'notes.txt': 'another' }]);
  }
});

test('a document trashed in the app, and a new one made with its name in other capitals, is one document on every computer', async () => {
  const w = setup();
  const [a, b] = [w.computer(), w.computer()];
  const old = w.add('Todo.txt', 'old');
  await settle(w, a, b);
  w.docs.delete(old);
  w.add('todo.txt', 'new');
  await b.sync();
  await settle(w, a, b);
  assert.deepEqual([w.account(), Object.values(w.disk())], [['todo.txt'], ['new']]);
});

test('a document renamed and edited in the app arrives, though the connection dropped after its file was moved', async () => {
  const w = setup();
  const pc = w.computer();
  const id = w.add('b.txt', 'first');
  await settle(w, pc);
  w.edit(id, 'edited in the app');
  w.rename(id, 'c.txt');
  const { download } = w.cloud;
  w.cloud.download = failing('offline');
  await pc.sync();
  w.cloud.download = download;
  await settle(w, pc);
  assert.deepEqual(w.disk(), { 'c.txt': 'edited in the app' });
});

test('Markdown written by hand, saved by another computer, then renamed over another: it is known though the account writes it otherwise', async () => {
  const bullets = (w: Setup, id: string) => textAt(w, id).then((text) => text.replaceAll('* ', '- '));
  for (const swap of [true, false]) {
    const w = setup();
    const [a, b] = [w.computer(), w.computer()];
    const [notes, plan] = [w.add('notes.md', 'the notes'), w.add('plan.md', 'the plan')];
    await settle(w, a, b);
    w.put('notes.md', '* one\n* two\n');
    if (swap) w.put('plan.md', '* red\n* blue\n');
    await b.sync();
    w.move('notes.md', swap ? 'x.md' : 'old notes.md');
    w.move('plan.md', 'notes.md');
    if (swap) w.move('x.md', 'plan.md');
    await settle(w, a, b);
    assert.deepEqual([await bullets(w, notes), await bullets(w, plan), w.docs.size], ['- one\n- two', swap ? '- red\n- blue' : 'the plan', 2]);
    assert.deepEqual(w.account(), swap ? ['notes.md', 'plan.md'] : ['notes.md', 'old notes.md']);
    assert.ok(!w.calls.some((c) => /^(trash|create)/.test(c)), w.calls.join(', '));
  }
});
