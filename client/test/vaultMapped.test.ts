// Text documents whose names the vault doesn't know ("config.env"), on disk as that name plus ".txt" (src/desktop/vaultMapped.ts): the
// sync with the real converters, against a folder and an account in memory that several computers may share.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromVaultFile } from '../src/desktop/vaultCodec.ts';
import { vaultMaps } from '../src/desktop/vaultFormats.ts';
import { nameFromFile } from '../src/desktop/vaultMapped.ts';
import { read, text, world } from './vaultWorld.ts';

const BINARY = '\u0001\u0002\u0000\u0000binary';

test('config.env is config.env.txt on disk, and edits go both ways byte for byte', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'KEY=one\r\nTWO=2\n');
  w.add('Work/Makefile', 'all:\n');
  w.add('.env', 'A=1\n');
  await pc.settle();
  assert.deepEqual(w.disk(), { 'Work/Makefile.txt': 'all:\n', '_env.txt': 'A=1\n', 'config.env.txt': 'KEY=one\r\nTWO=2\n' });

  w.put('config.env.txt', 'KEY=disk\r\n');
  await pc.settle();
  assert.equal(w.docs.get(id)!.name, 'config.env', 'the document keeps its name');
  assert.equal(read(w.docs.get(id)!.bytes), 'KEY=disk\r\n');
  w.change(id, { content: 'KEY=app\n' });
  await pc.settle();
  assert.equal(w.disk()['config.env.txt'], 'KEY=app\n');
  assert.equal(w.docs.size, 3);
  // Deleted in the app: the file goes.
  w.docs.delete(id);
  await pc.settle();
  assert.equal(w.disk()['config.env.txt'], undefined);
});

test('renaming config.env.txt to config.env in the app leaves the file as it is, with an edit not synced yet too', async () => {
  for (const edited of [false, true]) {
    const w = world();
    const pc = w.computer();
    w.put('config.env.txt', 'KEY=one\n');
    await pc.settle();
    const [id] = [...w.docs.keys()];
    w.change(id, { name: 'config.env' });
    if (edited) w.put('config.env.txt', 'KEY=edited\n');
    await pc.settle();
    const now = edited ? 'KEY=edited\n' : 'KEY=one\n';
    assert.deepEqual(w.disk(), { 'config.env.txt': now });
    assert.deepEqual(await w.account(), [['config.env', now]]);
  }
});

test('a file renamed or moved on disk renames the document by the same rule', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'KEY=one\n');
  await pc.settle();
  const names: string[] = [];
  for (const [from, to] of [
    ['config.env.txt', 'settings.env.txt'],
    ['settings.env.txt', 'Work/settings.env.txt'],
    ['Work/settings.env.txt', 'notes.txt'],
  ]) {
    w.move(from, to);
    await pc.settle();
    assert.deepEqual(w.disk(), { [to]: 'KEY=one\n' });
    names.push([w.docs.get(id)!.dir, w.docs.get(id)!.name].filter(Boolean).join('/'));
  }
  assert.deepEqual(names, ['settings.env', 'Work/settings.env', 'notes.txt']);
  assert.deepEqual(w.trashed(), []);

  const codec = { mapped: vaultMaps };
  assert.equal(nameFromFile('config.md', ['config.env'], codec), 'config.md');
  assert.equal(nameFromFile('Rules.txt', ['Makefile'], codec), 'Rules');
  assert.equal(nameFromFile('_env.txt', ['.env'], codec), '.env');
  assert.equal(nameFromFile('data.json.txt', ['config.env'], codec), 'data.json.txt');
});

test('a file renamed and edited on disk, or renamed to a name the vault does not know, loses nothing', async () => {
  const w = world();
  const pc = w.computer();
  w.add('config.env', 'KEY=one\n');
  await pc.settle();
  w.remove('config.env.txt');
  w.put('settings.env.txt', 'KEY=two, edited\n');
  await pc.settle();
  assert.deepEqual(await w.account(), [['config.env', 'KEY=one\n'], ['settings.env.txt', 'KEY=two, edited\n']]);
  assert.deepEqual(w.disk(), { 'settings.env.txt': 'KEY=two, edited\n' });

  const v = world();
  const other = v.computer();
  v.add('config.env', 'KEY=one\n');
  await other.settle();
  v.move('config.env.txt', 'config.env');
  await other.settle();
  assert.deepEqual(v.disk(), { 'config.env': 'KEY=one\n' }, 'a file with an unknown name is the person’s');
  assert.deepEqual(await v.account(), [['config.env', 'KEY=one\n']]);
});

test('a file deleted on disk leaves the document in the app, and comes back once the document changes or the file is put back', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'KEY=one\n');
  await pc.settle();
  w.remove('config.env.txt');
  await pc.settle();
  assert.deepEqual([w.disk(), await w.account()], [{}, [['config.env', 'KEY=one\n']]]);
  w.put('config.env.txt', 'KEY=one\n'); // Undo in Finder
  await pc.settle();
  assert.equal(w.docs.size, 1);
  w.remove('config.env.txt');
  await pc.settle();
  w.change(id, { content: 'KEY=two\n' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'config.env.txt': 'KEY=two\n' });
  // Deleted, and renamed in the app to a name the vault knows, between two syncs.
  w.remove('config.env.txt');
  w.change(id, { name: 'config.json' });
  await pc.settle();
  assert.deepEqual([w.disk(), w.trashed()], [{ 'config.json': 'KEY=two\n' }, []]);
});

test('a new config.env.txt is a document of that name, and a place that is taken keeps a mapped document out', async () => {
  const w = world();
  const pc = w.computer();
  w.put('foo.env.txt', 'person\n');
  await pc.settle();
  assert.deepEqual(await w.account(), [['foo.env.txt', 'person\n']]);
  // foo.env in the app: its place is another document's.
  const id = w.add('foo.env', 'app\n');
  await pc.settle();
  w.change(id, { content: 'app 2\n' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'foo.env.txt': 'person\n' });
  assert.deepEqual(await w.account(), [['foo.env', 'app 2\n'], ['foo.env.txt', 'person\n']]);
  // The other one renamed: the place is free, and the document takes it once it changes.
  w.change([...w.docs.values()].find((d) => d.name === 'foo.env.txt')!.id, { name: 'bar.txt' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'bar.txt': 'person\n' });
  w.change(id, { content: 'app 3\n' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'bar.txt': 'person\n', 'foo.env.txt': 'app 3\n' });

  // A file already there when the document is first seen.
  const v = world();
  const first = v.computer();
  v.add('foo.env', 'app\n');
  v.put('foo.env.txt', 'person\n');
  await first.settle();
  assert.deepEqual(v.disk(), { 'foo.env.txt': 'person\n' });
  assert.deepEqual(await v.account(), [['foo.env', 'app\n'], ['foo.env.txt', 'person\n']]);
});

test('a document that takes a mapped one’s name on disk overwrites nothing that is not saved', async () => {
  for (const failing of [false, true]) {
    const w = world();
    const pc = w.computer();
    const id = w.add('config.env', 'mapped\n');
    await pc.settle();
    w.put('config.env.txt', 'mapped, edited here\n');
    w.add('config.env.txt', 'the other one\n');
    if (failing) {
      w.set({ failWrites: true });
      assert.equal((await pc.sync()).length, 1);
      assert.deepEqual(w.disk(), { 'config.env.txt': 'mapped, edited here\n' });
      w.set({ failWrites: false });
    }
    await pc.settle();
    // The edit may be either's, as far as this computer can tell: it is a document of its own, once.
    assert.equal(read(w.docs.get(id)!.bytes), 'mapped\n');
    assert.deepEqual(w.disk(), { 'config.env (2).txt': 'mapped, edited here\n', 'config.env.txt': 'the other one\n' });
    assert.equal(w.docs.size, 3);
    assert.deepEqual(w.trashed(), []);
  }
  // Renamed in the app to a name whose place holds a file of the person's.
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'mapped\n');
  await pc.settle();
  w.put('other.env.txt', 'person\n');
  w.change(id, { name: 'other.env' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'other.env.txt': 'person\n' });
  assert.deepEqual(await w.account(), [['other.env', 'mapped\n'], ['other.env.txt', 'person\n']]);
});

test('files with names the vault does not know are never read, changed, sent or removed', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'KEY=one\n');
  const private_ = { 'config.env': 'KEY=one\n', 'id_rsa': 'secret\n', 'tool.bin': BINARY, 'settings.env': 'mine\n' };
  for (const [p, content] of Object.entries(private_)) w.put(p, content);
  await pc.settle();
  w.change(id, { name: 'settings.env' });
  await pc.settle();
  w.remove('settings.env.txt');
  await pc.settle();
  w.docs.delete(id);
  await pc.settle();
  assert.deepEqual(w.disk(), private_);
  assert.equal(w.docs.size, 0);
  assert.deepEqual(w.reads.filter((p) => p in private_), []);
});

test('a document with an unknown name that is not text stays out, and is read once until it changes', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('data.xyz', BINARY);
  w.add('Report v1.2', await fromVaultFile(text('# Hi'), 'a.md'));
  w.add('old.zip', 'not looked at');
  await pc.settle();
  assert.deepEqual(w.calls, ['download data.xyz', 'download Report v1.2']);
  assert.deepEqual(w.disk(), {});
  w.change(id, { content: 'text now\n' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'data.xyz.txt': 'text now\n' });
  assert.equal(w.calls.length, 3);
});

test('while a document can not be read, it and its file are left as they are', async () => {
  const w = world();
  const pc = w.computer();
  const other = w.computer();
  const id = w.add('config.env', 'KEY=one\n');
  await pc.settle();
  w.change(id, { content: 'KEY=two\n' });
  w.set({ offline: true });
  assert.deepEqual(await pc.sync(), ['offline']);
  assert.deepEqual(await other.sync(), ['offline'], 'one that has not seen the folder makes nothing of the file');
  assert.deepEqual(w.disk(), { 'config.env.txt': 'KEY=one\n' });
  assert.equal(w.docs.size, 1);
  w.set({ offline: false });
  await pc.settle();
  await other.settle();
  assert.deepEqual([w.disk(), w.docs.size], [{ 'config.env.txt': 'KEY=two\n' }, 1]);
});

test('on a disk that ignores case, a name that differs only in case is never written over', async () => {
  const w = world({ caseless: true });
  const pc = w.computer();
  w.put('Config.env.txt', 'person\n');
  w.put('Config.env', 'private\n');
  const id = w.add('config.env', 'app\n');
  await pc.settle();
  assert.deepEqual(w.disk(), { 'Config.env': 'private\n', 'Config.env.txt': 'person\n' });
  assert.equal(read(w.docs.get(id)!.bytes), 'app\n');

  const v = world({ caseless: true });
  const other = v.computer();
  const mine = v.add('config.env', 'app\n');
  v.add('CONFIG.env', 'second\n');
  await other.settle();
  v.change(mine, { name: 'Config.env' });
  await other.settle();
  assert.deepEqual(v.disk(), { 'config.env.txt': 'app\n' });
  assert.deepEqual([v.docs.size, v.trashed()], [2, []]);
});

test('in an encrypted folder: there while it is decrypted, saved under its own name and taken out when it is locked', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('Secret/config.env', 'KEY=one\n', true);
  await pc.settle();
  assert.deepEqual(w.disk(), {});
  w.set({ decrypted: ['Secret'] });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'Secret/config.env.txt': 'KEY=one\n' });
  w.put('Secret/config.env.txt', 'KEY=two\r\n');
  w.put('Secret/left.bin', BINARY);
  w.set({ decrypted: [], locked: true });
  assert.deepEqual(await pc.sync(), ['locked']);
  assert.deepEqual(w.disk(), { 'Secret/config.env.txt': 'KEY=two\r\n', 'Secret/left.bin': BINARY }, 'the edit waits; what no document holds stays');
  w.set({ locked: false });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'Secret/left.bin': BINARY });
  assert.deepEqual([w.docs.get(id)!.name, read(w.docs.get(id)!.bytes)], ['config.env', 'KEY=two\r\n']);
});

test('a document staying out does not take the place of one that is linked', async () => {
  const w = world();
  const pc = w.computer();
  const a = w.add('a/Makefile', 'text a\n');
  const b = w.add('b/Makefile', 'text b\n');
  await pc.settle();
  w.remove('a/Makefile.txt');
  await pc.settle();
  w.change(a, { dir: 'b' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'b/Makefile.txt': 'text b\n' });
  w.change(b, { content: 'text b, from the app\n' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'b/Makefile.txt': 'text b, from the app\n' });
  w.put('b/Makefile.txt', 'text b, from disk\n');
  await pc.settle();
  assert.deepEqual([read(w.docs.get(a)!.bytes), read(w.docs.get(b)!.bytes)], ['text a\n', 'text b, from disk\n']);
  // The other one moved away: its place there is free.
  w.change(a, { dir: 'c' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'b/Makefile.txt': 'text b, from disk\n', 'c/Makefile.txt': 'text a\n' });
});

test('while the document that takes its place can not be written, a mapped one stays as it is, and edits are not lost', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'mapped\n');
  await pc.settle();
  const other = w.add('config.env.txt', 'the other one\n');
  // No file in the account yet: the place is still the mapped one's, and edits go both ways.
  w.set({ missing: other });
  assert.deepEqual(await pc.sync(), []);
  w.change(id, { content: 'app\n' });
  assert.deepEqual(await pc.sync(), []);
  assert.deepEqual(w.disk(), { 'config.env.txt': 'app\n' });
  w.set({ missing: '' });
  // It can not be written, while the app's text changes too: the app's is never taken for older than the file.
  w.change(id, { content: 'app 2\n' });
  w.set({ failWrites: true });
  assert.equal((await pc.sync()).length, 1);
  assert.equal((await pc.sync()).length, 1);
  w.docs.delete(other);
  w.set({ failWrites: false });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'config.env.txt': 'app 2\n' });
});

test('a document renamed while an older one stays out of its place keeps its file, with an edit not synced yet too', async () => {
  for (const edited of [false, true]) for (const taken of [false, true]) {
    const label = `${edited ? 'edited' : 'as it was'}, its new place ${taken ? 'taken' : 'free'}`;
    const w = world();
    const pc = w.computer();
    const older = w.add('config.env', 'the older one\n');
    const id = w.add('config.env.txt', 'mine\n');
    if (taken) w.add('settings.env.txt', 'a third\n');
    await pc.settle();
    assert.equal(w.disk()['config.env.txt'], 'mine\n', label);
    const count = w.docs.size;
    if (edited) w.put('config.env.txt', 'mine, edited\n');
    w.change(id, { name: 'settings.env' });
    await pc.settle();
    const now = edited ? 'mine, edited\n' : 'mine\n';
    // Its place taken, it stays out, and leaves no file behind that nothing would keep in step.
    assert.deepEqual(w.disk(), { 'settings.env.txt': taken ? 'a third\n' : now }, label);
    assert.deepEqual([read(w.docs.get(id)!.bytes), read(w.docs.get(older)!.bytes), w.docs.size], [now, 'the older one\n', count], label);
    if (taken) continue;
    // Edits go on both ways.
    w.change(id, { content: 'from the app\n' });
    await pc.settle();
    assert.deepEqual(w.disk(), { 'settings.env.txt': 'from the app\n' }, label);
    w.put('settings.env.txt', 'from disk\n');
    await pc.settle();
    assert.deepEqual([read(w.docs.get(id)!.bytes), w.docs.size], ['from disk\n', count], label);
  }
});

test('the older one’s text, written at its place by another computer, never goes into the renamed document', async () => {
  for (const edited of [false, true]) {
    const w = world();
    const pc = w.computer();
    const older = w.add('config.env', 'the older one\n');
    const id = w.add('config.env.txt', 'mine\n');
    await pc.settle();
    w.change(id, { name: 'settings.env' });
    // The other computer followed the rename, and wrote the older document where the file was.
    w.move('config.env.txt', 'settings.env.txt');
    w.put('config.env.txt', edited ? 'the older one, edited\n' : 'the older one\n');
    await pc.settle();
    assert.deepEqual([read(w.docs.get(id)!.bytes), read(w.docs.get(older)!.bytes)], ['mine\n', 'the older one\n']);
    assert.equal(w.disk()['settings.env.txt'], 'mine\n');
    assert.deepEqual(w.trashed(), []);
    if (edited) assert.ok((await w.account()).some(([, content]) => content === 'the older one, edited\n'));
    else assert.deepEqual([w.disk()['config.env.txt'], w.docs.size], ['the older one\n', 2]);
    // And the renamed one is linked to its own file.
    w.put('settings.env.txt', 'from disk\n');
    await pc.settle();
    assert.equal(read(w.docs.get(id)!.bytes), 'from disk\n');
  }
});

test('when the older one’s edited text ends up in a renamed document, what that had is kept as a version', async () => {
  for (const then of ['deleted', 'renamed again', 'renamed back', 'renamed back, deleted'] as const) {
    const w = world();
    const [a, b] = [w.computer(), w.computer()];
    const older = w.add('config.env', 'the older one\n');
    const id = w.add('config.env.txt', 'mine\n');
    await a.settle();
    await b.settle();
    w.change(older, { content: 'the older one, changed\n' });
    assert.deepEqual(await a.sync(), []);
    // The other computer follows a rename, and writes the older one where the file was; it is edited there. This one syncs only later,
    // when the renamed document's own file is not where it could be found.
    w.change(id, { name: 'settings.env' });
    assert.deepEqual(await b.sync(), []);
    assert.equal(w.disk()['config.env.txt'], 'the older one, changed\n', then);
    w.put('config.env.txt', 'the older one, edited\n');
    if (then.endsWith('deleted')) w.remove('settings.env.txt');
    if (then !== 'deleted') w.change(id, { name: then === 'renamed again' ? 'other.env' : 'config.env.txt' });
    for (let i = 0; i < 3; i++) for (const pc of [a, b]) assert.deepEqual(await pc.sync(), [], then);
    const everything = [...w.kept, ...(await w.account()).map(([, content]) => content)];
    for (const content of ['mine\n', 'the older one, changed\n', 'the older one, edited\n']) assert.ok(everything.includes(content), `${then}: ${content} of ${JSON.stringify(everything)} ${w.calls.join(', ')}`);
  }
});

test('a mapped document keeps its text as a version when a document it never met was written at its place', async () => {
  const w = world();
  const [a, b] = [w.computer(), w.computer()];
  const id = w.add('config.env', 'mine\n');
  await a.settle();
  await b.settle();
  const other = w.add('config.env.txt', 'the other one\n');
  await b.settle();
  w.change(other, { name: 'plan.txt' });
  assert.deepEqual(await a.sync(), []);
  assert.ok(read(w.docs.get(id)!.bytes) === 'mine\n' || w.kept.includes('mine\n'), w.calls.join(', '));
  assert.ok(w.docs.has(id) && w.docs.has(other));
});

test('text that may be another document’s is kept as a document of its own, never put in a mapped one', async () => {
  for (const moved of [false, true]) {
    const w = world();
    const [a, b] = [w.computer(), w.computer()];
    const id = w.add('config.env', 'mapped\n');
    await a.settle();
    await b.settle();
    // A second document takes the place, on one computer; there its file is edited, with the app closed; then the other one syncs.
    if (moved) w.change(id, { name: 'moved.env' });
    const other = w.add('config.env.txt', 'the other one\n');
    await a.settle();
    assert.equal(w.disk()['config.env.txt'], 'the other one\n');
    w.put('config.env.txt', 'the other one, edited\n');
    for (let i = 0; i < 3; i++) for (const pc of [b, a]) assert.deepEqual(await pc.sync(), []);
    assert.equal(read(w.docs.get(id)!.bytes), 'mapped\n');
    assert.equal(w.disk()['moved.env.txt'], moved ? 'mapped\n' : undefined);
    assert.ok((await w.account()).some(([, content]) => content === 'the other one, edited\n'));
    // (Moved, it is found at its new place, so the edited file can only be the second one's; else it may be either's.)
    assert.ok(w.docs.has(other) && w.docs.size === (moved ? 2 : 3), (await w.account()).join(' '));
    assert.deepEqual(w.trashed(), []);
    await a.settle();
    await b.settle();
  }
});

test('a document that can not be written as text takes no place, and edits of the file still reach the mapped one', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'one\n');
  await pc.settle();
  w.add('config.env.txt', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]));
  await pc.settle();
  for (const content of ['two\n', 'three\n', 'four\n']) {
    w.put('config.env.txt', content);
    await pc.settle();
    assert.deepEqual([read(w.docs.get(id)!.bytes), w.disk(), w.docs.size], [content, { 'config.env.txt': content }, 2]);
  }
  // One that only could not be read this time may have been written by another computer: nothing is done until it can be.
  const v = world();
  const other = v.computer();
  const mine = v.add('config.env', 'one\n');
  await other.settle();
  v.add('config.env.txt', 'other\n');
  v.put('config.env.txt', 'whose?\n');
  v.set({ offline: true });
  assert.deepEqual(await other.sync(), ['offline']);
  assert.deepEqual([read(v.docs.get(mine)!.bytes), v.disk(), v.docs.size], ['one\n', { 'config.env.txt': 'whose?\n' }, 2]);
});

test('a mapped document edited down to little but control characters is still text, and its file stays', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', `${'text '.repeat(100)}\u0001`);
  await pc.settle();
  w.change(id, { content: 'x\u0001' });
  await pc.settle();
  assert.deepEqual(w.disk(), { 'config.env.txt': 'x\u0001' });
  w.put('config.env.txt', 'y\u0001');
  await pc.settle();
  assert.equal(read(w.docs.get(id)!.bytes), 'y\u0001');
});

test('an edit saved before a mapped document leaves its place keeps the account’s text as a version', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'app\n');
  await pc.settle();
  w.put('config.env.txt', 'disk\n');
  w.put('other.env.txt', 'person\n');
  w.change(id, { name: 'other.env' });
  await pc.settle();
  assert.equal(read(w.docs.get(id)!.bytes), 'disk\n');
  assert.deepEqual(w.kept, ['app\n']);
});

test('the first look at many documents says how far it is, and one let go of part way is not begun again', async () => {
  const w = world();
  const pc = w.computer();
  for (let i = 0; i < 60; i++) w.add(`n${i}.xyz`, `${i}\n`);
  w.set({ stopAfter: 45 });
  await assert.rejects(pc.sync(), /let go/);
  assert.equal(new Set(w.paths.filter(Boolean)).size >= 46, true, 'one step for each');
  w.set({ stopAfter: Infinity });
  w.paths.length = 0;
  await pc.settle();
  assert.equal(Object.keys(w.disk()).length, 60);
  assert.equal(new Set(w.paths.filter(Boolean)).size, 20, 'the 40 looked at and saved before are not looked at again');
  assert.equal(w.calls.filter((c) => c === 'download n59.xyz').length, 1, 'looked at and written with one download');
});

test('a mapped file that is no longer text is left alone, without an error at every sync', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'KEY=1\n');
  await pc.settle();
  w.put('config.env.txt', BINARY);
  w.change(id, { content: 'KEY=2\n' });
  await pc.settle();
  assert.deepEqual([w.disk(), read(w.docs.get(id)!.bytes), w.docs.size], [{ 'config.env.txt': BINARY }, 'KEY=2\n', 1]);
  w.put('config.env.txt', 'KEY=3\n');
  await pc.settle();
  // Text again, and the document changed too: both are kept.
  assert.equal(read(w.docs.get(id)!.bytes), 'KEY=2\n');
  assert.deepEqual(w.disk(), { 'config (conflicted copy).env.txt': 'KEY=3\n', 'config.env.txt': 'KEY=2\n' });

  // In an encrypted folder that is locked again: the document takes it, its text kept as a version, and nothing readable is left.
  const v = world();
  const other = v.computer();
  const secret = v.add('Secret/config.env', 'KEY=1\n', true);
  v.set({ decrypted: ['Secret'] });
  await other.settle();
  v.put('Secret/config.env.txt', BINARY);
  await other.settle();
  v.set({ decrypted: [] });
  await other.settle();
  assert.deepEqual([v.disk(), read(v.docs.get(secret)!.bytes), v.kept], [{}, BINARY, ['KEY=1\n']]);
});

test('a mapped document moved to where another document is, changed in the account and its file changed here: the file’s text is a conflicted copy', async () => {
  const w = world();
  const pc = w.computer();
  const id = w.add('config.env', 'KEY=1\n');
  w.add('b/config.env.txt', 'another\n');
  await pc.settle();
  w.put('config.env.txt', 'KEY=3\n');
  w.change(id, { dir: 'b', content: 'KEY=2\n' });
  await pc.settle();
  assert.equal(read(w.docs.get(id)!.bytes), 'KEY=2\n');
  assert.deepEqual([...w.docs.values()].map((d) => [d.name, read(d.bytes)]).filter(([name]) => name!.includes('conflicted')), [['config (conflicted copy).env', 'KEY=3\n']]);
});

test('two up-to-date computers share a folder: one document, one file, whoever edits, renames or deletes', async () => {
  const w = world();
  const [a, b] = [w.computer(), w.computer()];
  const id = w.add('config.env', '0\n');
  const both = async (disk: Record<string, string>, name: string) => {
    for (let i = 0; i < 3; i++) for (const pc of [a, b]) assert.deepEqual(await pc.sync(), []);
    assert.deepEqual(w.disk(), disk);
    assert.deepEqual([...w.docs.values()].map((d) => d.name), [name]);
  };
  await both({ 'config.env.txt': '0\n' }, 'config.env');
  w.put('config.env.txt', '1\n');
  await both({ 'config.env.txt': '1\n' }, 'config.env');
  w.change(id, { content: '2\n' });
  await both({ 'config.env.txt': '2\n' }, 'config.env');
  w.change(id, { name: 'app.env' });
  await both({ 'app.env.txt': '2\n' }, 'app.env');
  w.move('app.env.txt', 'disk.env.txt');
  await both({ 'disk.env.txt': '2\n' }, 'disk.env');
  w.remove('disk.env.txt');
  await both({}, 'disk.env');
  w.change(id, { content: '3\n' });
  await both({ 'disk.env.txt': '3\n' }, 'disk.env');
});

// ---- An older page on another computer (or an old tab on this one) sharing the folder ----

type World = ReturnType<typeof world>;
/** What happens at a given round, and how many documents there may be at the end: the one it began with, and what an older page made of its file. */
const MIXED: { what: string; start: string; steps: Record<number, (w: World, id: string) => void>; most: number; texts: string[] }[] = [
  { what: 'config.env.txt renamed to config.env in the app', start: 'config.env.txt', steps: { 1: (w, id) => w.change(id, { name: 'config.env' }) }, most: 1, texts: ['start\n'] },
  { what: 'config.env made in the app', start: 'config.env', steps: {}, most: 2, texts: ['start\n'] },
  { what: 'edited in the app', start: 'config.env', steps: { 3: (w, id) => w.change(id, { content: 'app\n' }) }, most: 2, texts: ['app\n'] },
  { what: 'edited on disk', start: 'config.env', steps: { 3: (w) => w.put('config.env.txt', 'disk\n') }, most: 2, texts: ['disk\n'] },
  { what: 'edited on both sides at once', start: 'config.env', steps: { 3: (w, id) => (w.change(id, { content: 'app\n' }), w.put('config.env.txt', 'disk\n')) }, most: 2, texts: ['app\n', 'disk\n'] },
  { what: 'renamed in the app', start: 'config.env', steps: { 3: (w, id) => w.change(id, { name: 'other.env' }) }, most: 3, texts: ['start\n'] },
  { what: 'renamed on disk', start: 'config.env', steps: { 3: (w) => w.move('config.env.txt', 'other.env.txt') }, most: 3, texts: ['start\n'] },
  // The copy an older page made is deleted or renamed: the document stays out until it changes, so no older page makes another.
  { what: 'its copy deleted in the app', start: 'config.env', steps: { 3: (w, id) => w.dropCopies(id) }, most: 2, texts: ['start\n'] },
  { what: 'its copy renamed in the app', start: 'config.env', steps: { 3: (w, id) => w.renameCopies(id) }, most: 2, texts: ['start\n'] },
  { what: 'renamed twice in the app', start: 'config.env.txt', steps: { 1: (w, id) => w.change(id, { name: 'config.env' }), 4: (w, id) => w.change(id, { name: 'other.env' }) }, most: 2, texts: ['start\n'] },
  { what: 'moved in the app', start: 'config.env', steps: { 3: (w, id) => w.change(id, { dir: 'Work' }) }, most: 3, texts: ['start\n'] },
  { what: 'renamed, then edited in the app', start: 'config.env.txt', steps: { 1: (w, id) => w.change(id, { name: 'config.env' }), 4: (w, id) => w.change(id, { content: 'app\n' }) }, most: 2, texts: ['app\n'] },
];

for (const { what, start, steps, most, texts } of MIXED) {
  test(`an older page shares the folder: ${what}`, async () => {
    for (const updatedAt of [6, 12]) for (const oldFirst of [false, true]) for (const oldTab of [false, true]) {
      const label = `${oldFirst ? 'old' : 'new'} first, ${oldTab ? 'the same computer' : 'two computers'}, updated at round ${updatedAt}`;
      const w = world();
      const id = w.add(start, 'start\n');
      const fresh = w.computer();
      const older = oldTab ? fresh : w.computer(true);
      const turn = async (isOlder: boolean, updated: boolean) => {
        const pc = isOlder ? older : fresh;
        pc.old = isOlder && !updated;
        assert.deepEqual(await pc.sync(), [], label);
      };
      const counts: number[] = [];
      for (let round = 0; round < 18; round++) {
        steps[round]?.(w, id);
        for (const isOlder of oldFirst ? [true, false] : [false, true]) await turn(isOlder, round >= updatedAt);
        counts.push(w.docs.size);
        assert.equal(new Set(Object.keys(w.disk()).map((p) => p.toLowerCase())).size, Object.keys(w.disk()).length);
      }
      assert.deepEqual(w.trashed(), [], label);
      assert.ok(w.docs.has(id), label);
      assert.ok(w.docs.size <= most, `${label}: ${[...w.docs.values()].map((d) => d.name).join(', ')}`);
      assert.ok(Object.keys(w.disk()).length <= most, label);
      assert.equal(new Set(counts.slice(5)).size, 1, `${label}: no more documents after the last change (${counts.join(' ')})`);
      const held = [...(await w.account()).map(([, content]) => content), ...Object.values(w.disk()), ...w.versions];
      for (const content of texts) assert.ok(held.includes(content), `${label}: ${content}`);
      const calls = w.calls.length;
      for (const pc of [fresh, older]) await pc.sync();
      assert.deepEqual(w.calls.slice(calls), [], `${label}: settled`);
    }
  });
}

test('a file that holds the text of a document this computer never had is saved only after its own text is kept as a version', async () => {
  // `x.env` had no file here, as `x.env.txt` was another document's. The other computer moved that one's, wrote `x.env` in its place, and then
  // both were renamed again: here it looks as if someone had put other text in `x.env.txt`.
  for (const what of ['both are there', 'its own text is only in a file nobody has', 'the text is only in the other document']) {
    const w = world();
    const [a, b] = [w.computer(), w.computer()];
    const other = w.add('x.env', 'another');
    const own = w.add('x.env.txt', 'its own text');
    for (const pc of [a, b, a, b]) await pc.sync();
    w.change(own, { name: 'x.env', dir: 'F' });
    await b.sync();
    w.change(other, { content: 'another, edited' });
    await b.sync();
    assert.equal(read(w.files.get('x.env.txt')!.bytes).trim(), 'another, edited');
    w.change(other, { name: 'y.env.txt' });
    w.change(own, { name: 'x.env.txt', dir: '' });
    if (what.startsWith('its own')) w.docs.delete(other);
    if (what.startsWith('the text')) w.files.delete('F/x.env.txt');
    await a.sync();
    assert.ok(w.kept.includes('its own text'), what);
  }
});

test('a changed file is saved with no version when a new document only can’t be read; one with that document’s hand-written Markdown is not', async () => {
  const w = world();
  const pc = w.computer();
  w.add('n.md', 'first');
  await pc.settle();
  const broken = w.add('broken.md', 'x');
  w.set({ missing: broken });
  for (const edit of ['second', 'third']) {
    w.put('n.md', edit);
    await pc.sync();
  }
  assert.deepEqual([w.kept.length, w.calls.filter((c) => c === 'replace n.md').length], [0, 2]);
  w.set({ missing: '' });
  w.docs.delete(broken);
  await pc.settle();
  // (The account has it with the app's own bullets.)
  w.add('other.md', '- one\n- two\n');
  w.put('n.md', '* one\n* two\n');
  await pc.sync();
  assert.equal(w.kept.length, 1);
});
