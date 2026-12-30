// Copies of folders shared with this account in the desktop vault (src/desktop/vaultShared.ts), against a folder, an account and
// the shared folders kept in memory: where they go and stay, both ways within the role, and what goes when the share ends.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { defaultExcluded, indexText, LARGE_SHARE, leftOut, newLabel, outsideDisk, relocated, syncShared, type MemoryFor, type SharedApi, type ShareTree, type VaultShare } from '../src/desktop/vaultShared.ts';
import type { LocalFile } from '../src/desktop/vaultPlan.ts';
import type { VaultCodec, VaultDisk, VaultMemory } from '../src/desktop/vaultSync.ts';

const text = (s: string) => new TextEncoder().encode(s);
const read = (b: Uint8Array) => new TextDecoder().decode(b);

/** A folder in memory: every write has a new time, and folders are the ones files are in plus those made. */
function fakeDisk() {
  let clock = 5000;
  const files = new Map<string, { bytes: Uint8Array; mtimeMs: number }>();
  const dirs = new Set<string>();
  const allDirs = () => {
    const out = new Set(dirs);
    for (const path of files.keys()) for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) out.add(path.slice(0, at));
    return [...out].filter((p) => !p.split('/').some((s) => s.startsWith('.'))).sort();
  };
  const disk: VaultDisk = {
    scan: async () => [...files].filter(([p]) => !p.split('/').some((s) => s.startsWith('.'))).map(([path, f]): LocalFile => ({ path, size: f.bytes.byteLength, mtimeMs: f.mtimeMs })),
    async read(path) {
      const f = files.get(path);
      if (!f) throw new Error(`no ${path} (os error 2)`);
      return f.bytes;
    },
    async write(path, bytes) {
      files.set(path, { bytes, mtimeMs: ++clock });
      return clock;
    },
    async remove(path) {
      files.delete(path);
    },
    folders: async () => allDirs(),
    async makeFolder(path) {
      const parts = path.split('/');
      for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    },
    async removeFolder(path) {
      if ([...files.keys(), ...dirs].some((p) => p.startsWith(`${path}/`))) return false;
      dirs.delete(path);
      return true;
    },
  };
  /** A change made by the person (or an agent) in the folder. */
  const put = (path: string, content: string) => void files.set(path, { bytes: text(content), mtimeMs: ++clock });
  const move = (from: string, to: string) => {
    files.set(to, { ...files.get(from)!, mtimeMs: files.get(from)!.mtimeMs });
    files.delete(from);
  };
  const content = (path: string) => (files.has(path) ? read(files.get(path)!.bytes) : undefined);
  const paths = () => [...files.keys()].sort();
  return { disk, files, dirs, put, move, content, paths };
}

interface Doc {
  id: string;
  name: string;
  folderId: string;
  bytes: Uint8Array;
  createdAt: number;
  updatedAt: number;
  createdByYou: boolean;
}

/** Alice's folder `Project` (with `Notes` in it), shared with this account, and the account's own top folders. */
function fakeAccount(role: 'editor' | 'viewer' = 'viewer') {
  let clock = 100;
  let ids = 0;
  const share: VaultShare = { ownerId: 'alice-0001', folderId: 'project', name: 'Project', role, owner: { name: 'Alice', email: 'alice@example.com' }, localName: null };
  const shares: VaultShare[] = [share];
  const folders = new Map<string, ShareTree['folders'][number]>([
    ['project', { id: 'project', name: 'Project', parentId: null, createdByYou: false }],
    ['notes', { id: 'notes', name: 'Notes', parentId: 'project', createdByYou: false }],
  ]);
  const docs = new Map<string, Doc>();
  const versions: { id: string; content: string }[] = [];
  const calls: string[] = [];
  const own: string[] = [];
  const add = (name: string, folderId: string, content: string, createdByYou = false) => {
    const id = `d${++ids}`;
    docs.set(id, { id, name, folderId, bytes: text(content), createdAt: ++clock, updatedAt: clock, createdByYou });
    return id;
  };
  const api: SharedApi = {
    shares: async () => shares.map((s) => ({ ...s })),
    async tree() {
      return { folders: [...folders.values()], documents: [...docs.values()].map(({ bytes: _, ...d }) => d) };
    },
    download: async (id) => docs.get(id)!.bytes,
    async save(id, bytes, expected) {
      if (expected !== undefined && expected !== docs.get(id)!.updatedAt) throw Object.assign(new Error('changed elsewhere'), { status: 409 });
      calls.push(`save ${docs.get(id)!.name}`);
      const doc = docs.get(id)!;
      doc.bytes = bytes;
      doc.updatedAt = ++clock;
      return { updatedAt: clock };
    },
    async keepVersion(id) {
      versions.push({ id, content: read(docs.get(id)!.bytes) });
    },
    async create(_share, folderId, name, bytes) {
      calls.push(`create ${folders.get(folderId)!.name}/${name}`);
      const id = add(name, folderId, read(bytes), true);
      return { id, updatedAt: docs.get(id)!.updatedAt };
    },
    async rename(id, name) {
      calls.push(`rename ${docs.get(id)!.name} ${name}`);
      docs.get(id)!.name = name; // (as on the server, a rename leaves `updatedAt`)
    },
    async trash(id) {
      calls.push(`trash ${docs.get(id)!.name}`);
      docs.delete(id);
    },
    async putFolder(_share, id, name, parentId) {
      calls.push(`folder ${name}`);
      folders.set(id, { id, name, parentId, createdByYou: true });
    },
    async deleteFolder(_share, id) {
      calls.push(`rmdir ${folders.get(id)!.name}`);
      folders.delete(id);
    },
    async setLabel(s, label) {
      calls.push(`label ${label}`);
      shares.find((x) => x.folderId === s.folderId)!.localName = label;
    },
    topFolders: async () => own,
  };
  const plan = add('Plan.md', 'project', 'the plan');
  const idea = add('Idea.md', 'notes', 'an idea');
  return { api, share, shares, docs, folders, versions, calls, own, add, plan, idea, edit: (id: string, content: string) => Object.assign(docs.get(id)!, { bytes: text(content), updatedAt: ++clock }) };
}

/** This computer's memories, by name. */
function fakeMemory(): MemoryFor & { store: Map<string, string> } {
  const store = new Map<string, string>();
  const memoryFor = ((name: string): VaultMemory => ({ load: async () => store.get(name) ?? null, save: async (value) => void store.set(name, value) })) as MemoryFor & { store: Map<string, string> };
  memoryFor.store = store;
  return memoryFor;
}

const codec: VaultCodec = { toFile: async (b) => b, fromFile: async (b) => b, kept: () => true };
const hash = async (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function setup(role: 'editor' | 'viewer' = 'viewer') {
  const disk = fakeDisk();
  const account = fakeAccount(role);
  const memory = fakeMemory();
  const wantedOff = new Set<string>();
  const choices = new Map<string, string[]>();
  const sync = (extra: Partial<Parameters<typeof syncShared>[0]> = {}) =>
    syncShared({ ...extra, disk: disk.disk, memory, api: account.api, codec, hash, account: 'me', wanted: (s) => !wantedOff.has(s.folderId), excluded: (s) => choices.get(s.folderId) ?? null, setExcluded: (s, ids) => void choices.set(s.folderId, ids) });
  return { ...disk, ...account, memory, sync, wantedOff, choices };
}

test('a shared folder is copied under Shared/<owner>/<folder>, and its label is kept in the account', async () => {
  const t = setup();
  const report = await t.sync();
  assert.equal(report.root, 'Shared');
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Notes/Idea.md', 'Shared/Alice/Project/Plan.md']);
  assert.equal(t.content('Shared/Alice/Project/Plan.md'), 'the plan');
  assert.deepEqual(t.calls, ['label Alice/Project']);
  // Changes in the account come down.
  t.edit(t.plan, 'the new plan');
  await t.sync();
  assert.equal(t.content('Shared/Alice/Project/Plan.md'), 'the new plan');
});

test('the label stays put when the owner’s name or the folder’s changes, and a new computer finds it in the account', async () => {
  const t = setup();
  await t.sync();
  t.shares[0]!.owner.name = 'Alice Liddell';
  t.shares[0]!.name = 'Renamed';
  t.folders.get('project')!.name = 'Renamed';
  await t.sync();
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Notes/Idea.md', 'Shared/Alice/Project/Plan.md']);

  // Another computer: no memory, the label from the account.
  const other = fakeDisk();
  await syncShared({ disk: other.disk, memory: fakeMemory(), api: t.api, codec, hash, account: 'me', wanted: () => true });
  assert.deepEqual(other.paths(), ['Shared/Alice/Project/Notes/Idea.md', 'Shared/Alice/Project/Plan.md']);
});

test('a viewer’s changes are put back, and their own files are left alone and never sent', async () => {
  const t = setup('viewer');
  await t.sync();
  t.calls.length = 0;
  t.put('Shared/Alice/Project/Plan.md', 'scribbled');
  t.files.delete('Shared/Alice/Project/Notes/Idea.md');
  t.put('Shared/Alice/Project/Mine.md', 'my own note');
  const report = await t.sync();
  assert.equal(t.content('Shared/Alice/Project/Plan.md'), 'the plan');
  assert.equal(t.content('Shared/Alice/Project/Notes/Idea.md'), 'an idea');
  assert.equal(t.content('Shared/Alice/Project/Mine.md'), 'my own note');
  assert.equal(report.kept, 1);
  assert.deepEqual(t.calls, []);
  assert.equal(read(t.docs.get(t.plan)!.bytes), 'the plan');

  // A rename or move is put back too.
  t.move('Shared/Alice/Project/Plan.md', 'Shared/Alice/Project/Notes/Plan.md');
  await t.sync();
  assert.equal(t.content('Shared/Alice/Project/Plan.md'), 'the plan');
  assert.equal(t.content('Shared/Alice/Project/Notes/Plan.md'), undefined);
  assert.deepEqual(t.calls, []);
});

test('a viewer deletes a file and makes one of the same size under its name in other capitals: the owner’s text comes back', async () => {
  const t = setup('viewer');
  await t.sync();
  t.calls.length = 0;
  t.files.delete('Shared/Alice/Project/Plan.md');
  t.put('Shared/Alice/Project/plan.md', 'THE PLAN');
  for (let i = 0; i < 3; i++) await t.sync();
  assert.equal(t.content('Shared/Alice/Project/Plan.md'), 'the plan');
  assert.equal(read(t.docs.get(t.plan)!.bytes), 'the plan');
  assert.deepEqual(t.calls, []);
});

test('a text document whose name the vault does not know is in the copy as that name plus .txt, and a viewer’s edit of it is put back', async () => {
  const t = setup('viewer');
  const id = t.add('config.env', 'project', 'KEY=1');
  const known: VaultCodec = { ...codec, kept: (name) => /\.(md|txt)$/.test(name), mapped: (name) => !/\.(md|txt)$/.test(name) };
  const sync = (memory: MemoryFor) => syncShared({ disk: t.disk, memory, api: t.api, codec: known, hash, account: 'me', wanted: () => true });
  await sync(t.memory);
  const path = 'Shared/Alice/Project/config.env.txt';
  assert.equal(t.content(path), 'KEY=1');
  t.put(path, 'KEY=mine');
  await sync(t.memory);
  assert.equal(t.content(path), 'KEY=1');
  // A computer with no memory of the copy knows the file for the document's.
  t.calls.length = 0;
  const report = await sync(fakeMemory());
  assert.deepEqual([report.kept, report.copies[0]!.report.errors, t.calls, t.content(path), read(t.docs.get(id)!.bytes)], [0, [], [], 'KEY=1', 'KEY=1']);
});

test('the owner adds a file where a viewer changed theirs: it arrives, and the change is put back, as any of a viewer’s', async () => {
  const t = setup('viewer');
  t.add('config.env', 'project', 'KEY=1');
  const known: VaultCodec = { ...codec, kept: (name) => /\.(md|txt)$/.test(name), mapped: (name) => !/\.(md|txt)$/.test(name) };
  const sync = () => syncShared({ disk: t.disk, memory: t.memory, api: t.api, codec: known, hash, account: 'me', wanted: () => true });
  await sync();
  t.put('Shared/Alice/Project/config.env.txt', 'KEY=mine');
  t.add('config.env.txt', 'project', 'the owner’s');
  for (let i = 0; i < 3; i++) assert.deepEqual((await sync()).copies.flatMap((c) => c.report.errors), []);
  assert.equal(t.content('Shared/Alice/Project/config.env.txt')?.trim(), 'the owner’s');
  assert.deepEqual(t.calls.filter((c) => !c.startsWith('label')), []);
});

test('an editor’s edits and new files go up as the owner’s; they rename and delete only what they added', async () => {
  const t = setup('editor');
  await t.sync();
  t.calls.length = 0;
  t.put('Shared/Alice/Project/Plan.md', 'a better plan');
  t.put('Shared/Alice/Project/Notes/Draft.md', 'a draft');
  await t.sync();
  assert.equal(read(t.docs.get(t.plan)!.bytes), 'a better plan');
  assert.deepEqual(t.calls, ['save Plan.md', 'create Notes/Draft.md']);
  const draft = [...t.docs.values()].find((d) => d.name === 'Draft.md')!;
  assert.equal(draft.createdByYou, true);

  // Their own addition: renamed, then deleted, in the account.
  t.calls.length = 0;
  t.move('Shared/Alice/Project/Notes/Draft.md', 'Shared/Alice/Project/Notes/Final.md');
  await t.sync();
  assert.deepEqual(t.calls, ['rename Draft.md Final.md']);
  t.files.delete('Shared/Alice/Project/Notes/Final.md');
  await t.sync();
  assert.deepEqual(t.calls, ['rename Draft.md Final.md', 'trash Final.md']);

  // The owner's: a delete and a move are put back, and nothing is sent.
  t.calls.length = 0;
  t.files.delete('Shared/Alice/Project/Notes/Idea.md');
  t.move('Shared/Alice/Project/Plan.md', 'Shared/Alice/Project/Notes/Plan.md');
  await t.sync();
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Notes/Idea.md', 'Shared/Alice/Project/Plan.md']);
  assert.ok(t.docs.has(t.idea));
});

test('with no memory the account wins: an editor’s different file is kept as a version, and the account’s copy is written', async () => {
  const t = setup('editor');
  t.put('Shared/Alice/Project/Plan.md', 'an old copy');
  await t.sync();
  assert.equal(t.content('Shared/Alice/Project/Plan.md'), 'the plan');
  assert.equal(read(t.docs.get(t.plan)!.bytes), 'the plan');
  assert.ok(t.versions.some((v) => v.id === t.plan && v.content === 'an old copy'));
});

test('a copy whose share ends is removed, edits and all, and files that never reached the account stay', async () => {
  const t = setup('viewer');
  await t.sync();
  t.put('Shared/Alice/Project/Plan.md', 'not sent yet');
  t.put('Shared/Alice/Project/Mine.md', 'my own note');
  t.shares.length = 0;
  const report = await t.sync();
  assert.deepEqual(report.removed, ['Alice/Project']);
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Mine.md']);
  assert.equal(report.kept, 1);
});

test('turning off "Keep a copy in my vault" removes the copy and keeps the share; turning it on brings it back', async () => {
  const t = setup('viewer');
  await t.sync();
  t.wantedOff.add('project');
  await t.sync();
  assert.deepEqual(t.paths(), []);
  t.wantedOff.clear();
  await t.sync();
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Notes/Idea.md', 'Shared/Alice/Project/Plan.md']);
});

test('a copy renamed on disk is followed, and the new name is kept in the account; nothing is deleted there', async () => {
  const t = setup('editor');
  await t.sync();
  t.calls.length = 0;
  for (const path of t.paths()) t.move(path, path.replace('Shared/Alice/Project/', 'Shared/Alice/Our project/'));
  await t.sync();
  assert.deepEqual(t.calls, ['label Alice/Our project']);
  assert.deepEqual(t.paths(), ['Shared/Alice/Our project/Notes/Idea.md', 'Shared/Alice/Our project/Plan.md']);
  // A copy deleted from disk altogether comes back, and the owner's documents stay.
  for (const path of t.paths()) t.files.delete(path);
  await t.sync();
  assert.deepEqual(t.paths(), ['Shared/Alice/Our project/Notes/Idea.md', 'Shared/Alice/Our project/Plan.md']);
  assert.equal(t.docs.size, 2);
});

test('an account with a Shared folder of its own keeps the copies in "Shared with me", and the vault’s own sync never sees them', async () => {
  const t = setup();
  t.own.push('Shared');
  const report = await t.sync();
  assert.equal(report.root, 'Shared with me');
  assert.deepEqual(t.paths(), ['Shared with me/Alice/Project/Notes/Idea.md', 'Shared with me/Alice/Project/Plan.md']);
  t.put('Shared/Mine.md', 'mine');
  const outside = outsideDisk(t.disk, 'Shared with me');
  assert.deepEqual((await outside.scan()).map((f) => f.path), ['Shared/Mine.md']);
  assert.deepEqual(await outside.folders!(), ['Shared']);
});

test('labels: two owners of one name, and two folders of one name, are told apart', () => {
  const share = (ownerId: string, name: string): VaultShare => ({ ownerId, folderId: name, name, role: 'viewer', owner: { name: 'Sam', email: null }, localName: null });
  assert.equal(newLabel(share('a', 'Notes'), []), 'Sam/Notes');
  assert.equal(newLabel(share('b', 'Notes'), [{ ownerId: 'a', label: 'Sam/Notes' }]), 'Sam (2)/Notes');
  assert.equal(newLabel(share('a', 'Notes'), [{ ownerId: 'a', label: 'Sam/Notes' }]), 'Sam/Notes (2)');
  assert.equal(newLabel({ ...share('c', 'a:b'), owner: { name: null, email: 'kim@example.com' } }, []), 'kim/a_b');
});

test('a moved copy is found by its files', () => {
  const files = [{ path: 'Shared/A/New/x.md', size: 1, mtimeMs: 1 }, { path: 'Shared/A/New/n/y.md', size: 1, mtimeMs: 1 }, { path: 'Shared/B/Other/z.md', size: 1, mtimeMs: 1 }];
  assert.equal(relocated(files, [{ path: 'x.md' }, { path: 'n/y.md' }], 'Shared', () => true), 'A/New');
  assert.equal(relocated(files, [{ path: 'q.md' }], 'Shared', () => true), null);
});

test('a folder left out of the vault is removed from the copy, an index of its files takes its place, and nothing is sent', async () => {
  const t = setup('editor');
  await t.sync();
  assert.deepEqual(t.choices.get('project'), []);
  t.calls.length = 0;
  t.choices.set('project', ['notes']);
  await t.sync();
  const index = 'Shared/Alice/Project/Notes (not in vault).md';
  assert.deepEqual(t.paths(), [index, 'Shared/Alice/Project/Plan.md']);
  assert.match(t.content(index)!, /^# Notes \(not in this vault\)/);
  assert.match(t.content(index)!, /^- `Idea\.md`$/m);
  assert.ok(!t.dirs.has('Shared/Alice/Project/Notes'));
  // The account keeps the folder and its documents: nothing was trashed, deleted or made.
  assert.deepEqual(t.calls, []);
  assert.ok(t.docs.has(t.idea) && t.folders.has('notes'));

  // The index follows the account, and is written only when it changes; an edit to it is not kept.
  t.add('Later.md', 'notes', 'later');
  await t.sync();
  assert.match(t.content(index)!, /^- `Later\.md`$/m);
  t.put(index, 'scribbled');
  await t.sync();
  assert.match(t.content(index)!, /^- `Idea\.md`$/m);
  assert.deepEqual(t.calls, []);

  // Taken back in: the files come back and the index goes.
  t.choices.set('project', []);
  await t.sync();
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Notes/Idea.md', 'Shared/Alice/Project/Notes/Later.md', 'Shared/Alice/Project/Plan.md']);
});

test('a changed file in a folder left out stays and is never sent, nor is a file put there; a removed copy takes its index along', async () => {
  const t = setup('editor');
  await t.sync();
  t.put('Shared/Alice/Project/Notes/Idea.md', 'an edit not sent yet');
  t.choices.set('project', ['notes']);
  t.calls.length = 0;
  let report = await t.sync();
  assert.equal(t.content('Shared/Alice/Project/Notes/Idea.md'), 'an edit not sent yet');
  assert.equal(report.kept, 1);
  t.put('Shared/Alice/Project/Notes/New.md', 'mine');
  report = await t.sync();
  assert.equal(report.kept, 2);
  assert.deepEqual(t.calls, []);
  assert.equal(read(t.docs.get(t.idea)!.bytes), 'an idea');

  t.wantedOff.add('project');
  await t.sync();
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Notes/Idea.md', 'Shared/Alice/Project/Notes/New.md']);
});

test('the first copy of a shared folder says where it is, as the vault\u2019s own sync does', async () => {
  const t = setup('viewer');
  const steps: string[] = [];
  await t.sync({ progress: (p) => void steps.push(`${p.phase} ${p.path}`) });
  assert.ok(steps.includes('apply Shared/Alice/Project/Plan.md'), steps.join('\n'));
});

test('a large shared folder keeps only its top level to start with, and the choice is kept', async () => {
  const t = setup('viewer');
  const tree = t.api.tree.bind(t.api);
  t.api.tree = async (share) => {
    const listed = await tree(share);
    return { ...listed, documents: listed.documents.map((d) => ({ ...d, size: d.name === 'Plan.md' ? LARGE_SHARE.bytes : 10 })) };
  };
  await t.sync();
  assert.deepEqual(t.choices.get('project'), ['notes']);
  assert.deepEqual(t.paths(), ['Shared/Alice/Project/Notes (not in vault).md', 'Shared/Alice/Project/Plan.md']);
});

test('what is left out: the folders under a chosen one, and the topmost of them; the default for a large folder', () => {
  const folder = (id: string, parentId: string | null, name = id) => ({ id, name, parentId, createdByYou: false });
  const doc = (id: string, folderId: string, size = 1) => ({ id, name: `${id}.md`, folderId, createdAt: 1, updatedAt: 1, createdByYou: false, size });
  const tree: ShareTree = { folders: [folder('top', null), folder('a', 'top', 'A'), folder('b', 'a', 'B'), folder('c', 'top', 'C')], documents: [doc('x', 'b')] };
  const out = leftOut(tree, ['a', 'b', 'top', 'gone']);
  assert.deepEqual([...out.folders].sort(), ['a', 'b']);
  assert.deepEqual(out.tops, [{ id: 'a', name: 'A', path: 'A' }]);
  assert.deepEqual(defaultExcluded(tree), []);
  assert.deepEqual(defaultExcluded({ ...tree, documents: Array.from({ length: LARGE_SHARE.documents + 1 }, (_, i) => doc(`d${i}`, 'top')) }), ['a', 'c']);

  const share = { name: 'Project' } as VaultShare;
  const many = Array.from({ length: 1002 }, (_, i) => `f${i}.md`);
  const text = indexText(share, { name: 'A' }, many);
  assert.equal(text.match(/^- `/gm)!.length, 1000);
  assert.match(text, /^- …and 2 more$/m);
  assert.match(indexText(share, { name: 'A' }, []), /It has no files yet\./);
});

test('an editor’s file and the owner’s document both changed: the owner’s stays, the editor’s is a conflicted copy beside it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  const s = setup('editor');
  await s.sync();
  s.put('Shared/Alice/Project/Notes/Idea.md', 'mine');
  s.edit(s.idea, 'theirs');
  // (Once the file has been left alone.)
  assert.deepEqual((await s.sync()).copies[0]!.report.waiting, [{ name: 'Idea.md', waited: 0 }]);
  t.mock.timers.tick(6000);
  const report = await s.sync();
  assert.deepEqual(report.copies[0]!.report.errors, []);
  assert.equal(read(s.docs.get(s.idea)!.bytes), 'theirs');
  assert.equal(s.content('Shared/Alice/Project/Notes/Idea.md'), 'theirs');
  assert.equal(s.content('Shared/Alice/Project/Notes/Idea (conflicted copy).md'), 'mine');
  assert.ok(s.calls.includes('create Notes/Idea (conflicted copy).md'));
});

test('a new file in a copy after the app ended with an encrypted folder decrypted into the vault is held, until the person says it is an ordinary one', async () => {
  const t = setup('editor');
  await t.sync();
  const hashOf = (s: string) => hash(text(s));
  t.put('Shared/Alice/Project/Real name.md', 'a secret, moved here');
  const report = await t.sync({ watch: { run: 'two', unclean: true } });
  assert.deepEqual(report.copies.map((c) => c.report.held), [{ files: ['Real name.md'], ask: ['Real name.md'], locked: [] }]);
  assert.deepEqual(t.calls.filter((c) => c.startsWith('create')), []);
  // Still held at the next start, put off; and one held elsewhere in the vault is held when it is moved here.
  await t.sync({ watch: { run: 'three', putOff: ['Shared/Alice/Project/Real name.md'] } });
  t.put('Shared/Alice/Project/Moved.md', 'held elsewhere');
  const next = await t.sync({ watch: { run: 'three', heldElsewhere: [{ path: 'Moved.md.old', hash: await hashOf('held elsewhere'), size: 14, mtimeMs: 1 }] } });
  assert.deepEqual(next.copies.map((c) => c.report.held), [{ files: ['Moved.md', 'Real name.md'], ask: ['Moved.md'], locked: [] }]);
  assert.deepEqual(t.calls.filter((c) => c.startsWith('create')), []);
  // (Only what it says counts: a place elsewhere is no place in this copy.)
  t.put('Shared/Alice/Project/Todo.md', 'an ordinary one');
  const other = await t.sync({ watch: { run: 'three', heldElsewhere: [{ path: 'Todo.md', hash: await hashOf('something else'), size: 14, mtimeMs: 1 }] } });
  assert.deepEqual(other.copies.map((c) => c.report.held?.files), [['Moved.md', 'Real name.md']]);
  await t.sync({ watch: { run: 'three', answers: new Map([['Shared/Alice/Project/Real name.md', 'upload' as const], ['Moved.md', 'upload' as const]]) } });
  assert.deepEqual(t.calls.filter((c) => c.startsWith('create')), ['create Project/Todo.md', 'create Project/Real name.md'], 'only the one that was answered for');
});

/** A vault's own sync and then its copies', in the service's order, with a file held in a copy that the person said is an encrypted folder's. */
async function answeredInCopy() {
  const { syncVault } = await import('../src/desktop/vaultSync.ts');
  const t = setup('editor');
  await t.sync();
  const path = 'Shared/Alice/Project/New.md';
  t.put(path, 'new');
  await t.sync({ watch: { run: 'two', unclean: true } });
  const made: string[] = [];
  const createIn = async (folder: string, name: string, bytes: Uint8Array) => ({ id: `e${made.push(`${folder}/${name}: ${read(bytes)}`)}`, updatedAt: 5 });
  let memory: string | null = null;
  const cloud = { list: async () => ({ docs: [], folders: [], encrypted: [], encryptedPaths: ['Taxes'], decryptedPaths: [], tops: [{ id: 'F', path: 'Taxes' }] }), createIn, sealed: () => true, makeFolder: async () => {}, removeFolder: async () => {} } as unknown as Parameters<typeof syncVault>[0]['cloud'];
  const both = async (answers: ReadonlyMap<string, 'upload' | { folder: string }> = new Map()) => {
    const root = await syncVault({ disk: outsideDisk(t.disk, 'Shared'), memory: { load: async () => memory, save: async (x) => void (memory = x) }, cloud, codec, hash, account: 'me' }, { run: 'two', answers });
    const { copies } = await t.sync({ watch: { run: 'two', answers, createIn, heldElsewhere: root.watch?.held } });
    return { root, copy: copies[0]!.report };
  };
  return { t, path, made, both };
}

test('a file held in a copy and said to be an encrypted folder’s is encrypted by the copy’s sync alone, once', async () => {
  const { t, path, made, both } = await answeredInCopy();
  const { root, copy } = await both(new Map([[path, { folder: 'F' }]]));
  assert.deepEqual([made, root.errors, root.notEncrypted, copy.errors, copy.notEncrypted, copy.held], [['F/New.md: new'], [], undefined, [], undefined, undefined]);
  assert.ok(!t.paths().includes(path));
});

test('one that can’t be removed once it is encrypted is not encrypted again, nor asked about: it goes when it can', async () => {
  const { t, path, made, both } = await answeredInCopy();
  const { remove } = t.disk;
  t.disk.remove = async () => Promise.reject(new Error('Operation not permitted (os error 1)'));
  const answers = new Map([[path, { folder: 'F' }]]);
  const first = await both(answers);
  assert.deepEqual([made.length, first.copy.errors.length, first.copy.notEncrypted, first.copy.held], [1, 1, undefined, undefined]);
  await both(answers); // (said again)
  assert.equal(made.length, 1);
  t.disk.remove = remove;
  const last = await both();
  assert.deepEqual([made.length, last.copy.errors, last.copy.held, t.paths().includes(path)], [1, [], undefined, false]);
});

test('one that changes before it can be removed is asked about as it is now', async () => {
  const { t, path, made, both } = await answeredInCopy();
  const { remove } = t.disk;
  t.disk.remove = async () => Promise.reject(new Error('Operation not permitted (os error 1)'));
  await both(new Map([[path, { folder: 'F' }]]));
  t.disk.remove = remove;
  t.put(path, 'new, and more');
  const { copy } = await both();
  assert.deepEqual([made.length, copy.held?.ask, t.paths().includes(path)], [1, ['New.md'], true]);
  assert.deepEqual(t.calls.filter((c) => c.startsWith('create')), []);
});
