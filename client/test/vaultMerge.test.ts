// A document changed in the account and its file changed on disk since the two last agreed (src/desktop/vaultSync.ts), with the real
// converters: what each side wrote is kept, together in the document where it can be, else the file's as a conflicted copy.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromVaultFile, toVaultFile } from '../src/desktop/vaultCodec.ts';
import { delimitedWdoc } from '../src/formats/wdoc.ts';
import { SyncAbandoned } from '../src/desktop/vaultService.ts';
import type { VaultHost } from '../src/desktop/vaultSync.ts';
import { read, text, world } from './vaultWorld.ts';

const BASE = '# List\n\nFirst line.\n\nSecond line.\n\nThird line.\n';
type World = ReturnType<typeof world>;

/** Saves a document in the account as the app does: `content` typed over what is there. */
async function type(w: World, id: string, content: string): Promise<void> {
  const doc = w.docs.get(id)!;
  w.change(id, { content: await fromVaultFile(text(content), doc.name, doc.bytes) });
}

/** A document that the account and the folder agree on. */
async function agreed(name = 'Acts.md', content = BASE) {
  const w = world();
  const id = w.add(name, await fromVaultFile(text(content), name));
  const pc = w.computer();
  await pc.settle();
  w.calls.length = 0;
  return { w, id, pc };
}

const inAccount = async (w: World, id: string) => read((await toVaultFile(w.docs.get(id)!.bytes, w.docs.get(id)!.name))!);
const copies = (w: World) => [...w.docs.values()].filter((d) => d.name.includes('conflicted'));

test('only the file changed: the document gets it', async () => {
  const { w, id, pc } = await agreed();
  w.put('Acts.md', BASE.replace('Third', 'Last'));
  await pc.settle();
  assert.equal(await inAccount(w, id), BASE.replace('Third', 'Last'));
  assert.equal(w.docs.size, 1);
});

test('only the account changed: the file gets it', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  await pc.settle();
  assert.equal(w.disk()['Acts.md'], BASE.replace('First', 'Top'));
  assert.equal(w.docs.size, 1);
});

test('both changed, in different paragraphs: the document and the file have both changes', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First line.', 'First line, newer.'));
  w.put('Acts.md', `${BASE}\nAdded by an agent.\n`);
  await pc.settle();
  const both = `${BASE.replace('First line.', 'First line, newer.')}\nAdded by an agent.\n`;
  assert.equal(await inAccount(w, id), both);
  assert.equal(w.disk()['Acts.md'], both);
  assert.equal(w.docs.size, 1, 'no conflicted copy');
  assert.equal(w.keptBytes.length, 1, 'the account keeps what it had as a version');
});

test('both changed the same words: the document keeps the account’s, and the file’s are a conflicted copy, on disk too', async () => {
  const { w, id, pc } = await agreed();
  const theirs = BASE.replace('Second line.', 'Second line, from the laptop.');
  const mine = BASE.replace('Second line.', 'Second line, from the file.');
  await type(w, id, theirs);
  w.put('Acts.md', mine);
  assert.deepEqual(await pc.sync(), []);
  assert.deepEqual(w.disk(), { 'Acts (conflicted copy).md': mine, 'Acts.md': theirs }, 'both are there after one sync');
  await pc.settle();
  assert.equal(await inAccount(w, id), theirs);
  assert.equal(copies(w).length, 1);
  assert.equal(await inAccount(w, copies(w)[0]!.id), mine);
});

test('both changed and the text they last shared is not known: both are kept, apart', async () => {
  const w = world();
  w.set({ bases: false });
  const id = w.add('Acts.md', await fromVaultFile(text(BASE), 'Acts.md'));
  const pc = w.computer();
  await pc.settle();
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Acts.md', `${BASE}\nAdded.\n`);
  await pc.settle();
  assert.equal(await inAccount(w, id), BASE.replace('First', 'Top'));
  assert.equal(await inAccount(w, copies(w)[0]!.id), `${BASE}\nAdded.\n`);
  assert.equal(copies(w).length, 1);
});

test('a vault synced before the shared text was kept starts keeping it at its next sync', async () => {
  const w = world();
  w.set({ bases: false });
  const id = w.add('Acts.md', await fromVaultFile(text(BASE), 'Acts.md'));
  const pc = w.computer();
  await pc.settle();
  w.set({ bases: true });
  await pc.settle();
  assert.deepEqual(pc.baseTexts(), [BASE]);
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Acts.md', `${BASE}\nAdded.\n`);
  await pc.settle();
  assert.equal(w.disk()['Acts.md'], `${BASE.replace('First', 'Top')}\nAdded.\n`);
  assert.equal(w.docs.size, 1);
});

test('the save is refused for as long as the document is edited together, and the account goes on changing: everything is kept in the end', async () => {
  const { w, id, pc } = await agreed();
  w.set({ shared: true });
  w.put('Acts.md', `${BASE}\nAdded by an agent.\n`);
  assert.deepEqual(await pc.sync(), ['being edited by several people']);
  await type(w, id, BASE.replace('First line.', 'First line, newer.'));
  assert.deepEqual(await pc.sync(), ['being edited by several people']);
  await type(w, id, BASE.replace('First line.', 'First line, newer still.').replace('Second line.', 'Second line, newer.'));
  assert.deepEqual(await pc.sync(), ['being edited by several people']);
  assert.equal(w.disk()['Acts.md'], `${BASE}\nAdded by an agent.\n`, 'the file waits as it is');
  w.set({ shared: false });
  await pc.settle();
  const all = `${BASE.replace('First line.', 'First line, newer still.').replace('Second line.', 'Second line, newer.')}\nAdded by an agent.\n`;
  assert.equal(await inAccount(w, id), all);
  assert.equal(w.disk()['Acts.md'], all);
  assert.equal(w.docs.size, 1);
});

test('the account changes while the file is being sent: it is not written over, and the next sync has both', async () => {
  const { w, id, pc } = await agreed();
  w.put('Acts.md', `${BASE}\nAdded by an agent.\n`);
  const list = w.cloud.list;
  w.cloud.list = async () => {
    const listed = await list();
    w.cloud.list = list;
    await type(w, id, BASE.replace('First', 'Top'));
    return listed;
  };
  assert.deepEqual(await pc.sync(), ['changed elsewhere']);
  assert.equal(await inAccount(w, id), BASE.replace('First', 'Top'));
  await pc.settle();
  assert.equal(await inAccount(w, id), `${BASE.replace('First', 'Top')}\nAdded by an agent.\n`);
});

test('the file changes again while the merge is being sent: that change is kept too', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Acts.md', `${BASE}\nAdded.\n`);
  const replace = w.cloud.replace;
  w.cloud.replace = async (...args) => {
    w.cloud.replace = replace;
    w.put('Acts.md', `${BASE.replace('Third', 'Last')}\nAdded.\n`);
    return replace(...args);
  };
  assert.deepEqual(await pc.sync(), []);
  assert.equal(w.disk()['Acts.md'], `${BASE.replace('Third', 'Last')}\nAdded.\n`);
  await pc.settle();
  const all = `${BASE.replace('First', 'Top').replace('Third', 'Last')}\nAdded.\n`;
  assert.equal(w.disk()['Acts.md'], all);
  assert.equal(await inAccount(w, id), all);
  assert.equal(w.docs.size, 1);
});

test('the app ends after the merge was sent, before it was written here: no copy is made of what the document has already', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Acts.md', `${BASE}\nAdded.\n`);
  const replace = w.cloud.replace;
  w.cloud.replace = async (...args) => {
    const saved = await replace(...args);
    w.set({ quit: true });
    return saved;
  };
  await assert.rejects(pc.sync());
  w.cloud.replace = replace;
  w.set({});
  assert.equal(w.disk()['Acts.md'], `${BASE}\nAdded.\n`);
  await pc.settle();
  assert.equal(w.disk()['Acts.md'], `${BASE.replace('First', 'Top')}\nAdded.\n`);
  assert.equal(w.docs.size, 1);
});

test('the app ends after the conflicted copy was made, before that was noted here: there is one copy, not two', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  const mine = BASE.replace('First', 'Initial');
  w.put('Acts.md', mine);
  const createCopy = w.cloud.createCopy;
  w.cloud.createCopy = async (...args) => {
    const made = await createCopy(...args);
    w.set({ quit: true });
    return made;
  };
  await assert.rejects(pc.sync());
  w.cloud.createCopy = createCopy;
  w.set({});
  await pc.settle();
  assert.deepEqual(w.disk(), { 'Acts (conflicted copy).md': mine, 'Acts.md': BASE.replace('First', 'Top') });
  assert.equal(w.docs.size, 2);
});

test('a format that can’t be merged: the account’s stays and the file is a conflicted copy', async () => {
  const w = world();
  const id = w.add('Sales.csv', 'a,b\n1,2\n');
  const pc = w.computer();
  await pc.settle();
  w.change(id, { content: 'a,b\n1,3\n' });
  w.put('Sales.csv', 'a,b\n1,2\n5,6\n');
  await pc.settle();
  assert.deepEqual(w.disk(), { 'Sales (conflicted copy).csv': 'a,b\n1,2\n5,6\n', 'Sales.csv': 'a,b\n1,3\n' });
  assert.deepEqual(await w.account(), [['Sales (conflicted copy).csv', 'a,b\n1,2\n5,6\n'], ['Sales.csv', 'a,b\n1,3\n']]);
  assert.deepEqual(pc.baseTexts(), [], 'nothing is kept to merge from');
});

test('only what the file can’t hold changed in the account (a CSV’s column widths): the file’s change goes in, with no copy', async () => {
  const w = world();
  const id = w.add('Sales.csv', 'a,b\n1,2\n');
  const pc = w.computer();
  await pc.settle();
  w.change(id, { content: await delimitedWdoc(text('a,b\n1,2\n'), 'csv', { cols: { 0: 200 } } as never) });
  w.put('Sales.csv', 'a,b\n1,9\n');
  await pc.settle();
  assert.deepEqual(await w.account(), [['Sales.csv', 'a,b\n1,9\n']]);
});

test('an encrypted document in the vault for now: both are kept apart, the copy encrypted, and no readable text is kept to merge from', async () => {
  const w = world();
  const id = w.add('Private/Diary.md', await fromVaultFile(text(BASE), 'Diary.md'), true);
  w.set({ decrypted: ['Private'] });
  const pc = w.computer();
  await pc.settle();
  assert.deepEqual(pc.baseTexts(), []);
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Private/Diary.md', `${BASE}\nAdded.\n`);
  await pc.settle();
  assert.equal(await inAccount(w, id), BASE.replace('First', 'Top'));
  assert.equal(copies(w).length, 1);
  assert.equal(copies(w)[0]!.encrypted, true);
  assert.equal(await inAccount(w, copies(w)[0]!.id), `${BASE}\nAdded.\n`);
});

test('a document changed and then encrypted in the account, whose file changed here too: merged into it, and nothing readable stays', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  w.docs.get(id)!.encrypted = true;
  w.put('Acts.md', `${BASE}\nAdded.\n`);
  await pc.settle();
  assert.equal(await inAccount(w, id), `${BASE.replace('First', 'Top')}\nAdded.\n`);
  assert.deepEqual(w.disk(), {});
  assert.deepEqual(pc.baseTexts(), []);
});

test('the same, in the same words: the file’s text is an encrypted conflicted copy', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  w.docs.get(id)!.encrypted = true;
  w.put('Acts.md', BASE.replace('First', 'Initial'));
  await pc.settle();
  assert.equal(await inAccount(w, id), BASE.replace('First', 'Top'));
  assert.equal(copies(w)[0]?.encrypted, true);
  assert.equal(await inAccount(w, copies(w)[0]!.id), BASE.replace('First', 'Initial'));
  assert.deepEqual(w.disk(), {});
});

test('a file renamed to another format while the account changed: the newer text stays', async () => {
  const { w, id, pc } = await agreed('Acts.md', 'One line.\n');
  await type(w, id, 'One newer line.\n');
  w.move('Acts.md', 'Acts.txt');
  await pc.sync();
  await pc.settle();
  assert.match(w.disk()['Acts.txt']!, /One newer line\./);
  assert.match(await inAccount(w, id), /One newer line\./);
  assert.equal(w.docs.size, 1);
});

test('plain text is merged too', async () => {
  const { w, id, pc } = await agreed('Notes.txt', 'one\ntwo\nthree\n');
  await type(w, id, 'ONE\ntwo\nthree\n');
  w.put('Notes.txt', 'one\ntwo\nthree\nfour\n');
  await pc.settle();
  assert.equal(w.disk()['Notes.txt'], 'ONE\ntwo\nthree\nfour\n');
  assert.equal(w.docs.size, 1);
});

test('the account’s document can’t be written as the file any more: it is not written over, and the file’s text is a conflicted copy, once', async () => {
  const { w, id, pc } = await agreed();
  const picture = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  w.docs.get(id)!.bytes = picture;
  w.docs.get(id)!.updatedAt += 1000;
  assert.equal(await toVaultFile(picture, 'Acts.md'), null);
  w.put('Acts.md', 'mine\n');
  await pc.sync();
  await pc.sync();
  assert.deepEqual(w.docs.get(id)!.bytes, picture);
  assert.equal(copies(w).length, 1);
  assert.equal(await inAccount(w, copies(w)[0]!.id), 'mine\n');
});

// ---- What a changed file says is never only somewhere that is about to change ----

const everywhere = async (w: World) => [...Object.values(w.disk()), ...(await w.account()).map(([, t]) => t ?? ''), ...(await Promise.all(w.keptBytes.map(async (b) => read((await toVaultFile(b, 'x.md')) ?? new Uint8Array()))))].join('\n');

for (const what of ['changed', 'deleted'] as const) test(`another document that says what the file does, whose own file was ${what}, is not its conflicted copy`, async () => {
  const w = world();
  const X = 'Initial line.\n';
  const id = w.add('A.md', await fromVaultFile(text('First line.\n'), 'A.md'));
  w.add('A 2.md', await fromVaultFile(text(X), 'A 2.md'));
  const pc = w.computer();
  await pc.settle();
  w.put('A.md', X);
  await type(w, id, 'Top line.\n');
  if (what === 'changed') w.put('A 2.md', 'Something else.\n');
  else w.remove('A 2.md');
  await pc.settle();
  assert.equal(await inAccount(w, id), 'Top line.\n');
  assert.equal(w.disk()['A (conflicted copy).md'], X);
});

test('a conflicted copy made before the app ended is told of, as one made now', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Acts.md', BASE.replace('First', 'Initial'));
  const createCopy = w.cloud.createCopy;
  w.cloud.createCopy = async (...args) => {
    await createCopy(...args);
    throw new Error('the answer was lost');
  };
  await pc.sync();
  w.cloud.createCopy = createCopy;
  await pc.sync();
  assert.deepEqual(pc.report!.conflicts, [{ name: 'Acts.md', copy: 'Acts (conflicted copy).md' }]);
  assert.equal(copies(w).length, 1);
});

for (const how of ['its old file can’t be removed', 'the app ends each time before its old file is removed'] as const) test(`a document encrypted in the account, changed on both sides: one copy, though ${how}`, async () => {
  const { w, id } = await agreed();
  let stuck = false;
  const own: VaultHost['disk'] = {
    ...w.ownDisk,
    async remove(p) {
      if (!stuck) return w.ownDisk.remove(p);
      if (how.startsWith('its')) throw new Error('locked by another program');
      w.set({ quit: true });
      throw new SyncAbandoned();
    },
  };
  const pc = w.computer(false, own);
  await pc.settle();
  await type(w, id, BASE.replace('First', 'Top'));
  w.docs.get(id)!.encrypted = true;
  w.put('Acts.md', BASE.replace('First', 'Initial'));
  stuck = true;
  for (let i = 0; i < 5; i++) {
    await pc.sync().catch(() => []);
    w.set({});
  }
  stuck = false;
  await pc.settle();
  assert.equal(copies(w).length, 1);
  assert.deepEqual(w.disk(), {});
});

test('a document encrypted in the account and saved there again while its file is sent: that is not written over', async () => {
  const { w, id, pc } = await agreed();
  w.docs.get(id)!.encrypted = true;
  w.put('Acts.md', `${BASE}\nFrom the file.\n`);
  const keepVersion = w.cloud.replace;
  w.cloud.replace = async (...args) => {
    w.cloud.replace = keepVersion;
    await type(w, id, BASE.replace('First', 'Newest'));
    return keepVersion(...args);
  };
  await pc.sync();
  await pc.settle();
  assert.equal(await inAccount(w, id), BASE.replace('First', 'Newest'));
  // (No text is kept to merge an encrypted document from.)
  assert.equal(await inAccount(w, copies(w)[0]!.id), `${BASE}\nFrom the file.\n`);
  assert.equal(copies(w)[0]!.encrypted, true);
});

test('a document with a very long name: its conflicted copy keeps its mark and extension, and stays', async () => {
  const name = `${'n'.repeat(190)}.md`;
  const { w, id, pc } = await agreed(name);
  await type(w, id, BASE.replace('First', 'Top'));
  w.put(name, BASE.replace('First', 'Initial'));
  await pc.settle();
  assert.equal(copies(w).length, 1);
  assert.match(copies(w)[0]!.name, /^n+ \(conflicted copy\)\.md$/);
  assert.equal(w.disk()[copies(w)[0]!.name], BASE.replace('First', 'Initial'));
  assert.deepEqual(w.trashed(), []);
});

test('a document whose name is longer than a file’s can be keeps its extension in the vault, and isn’t taken for deleted', async () => {
  const w = world();
  w.add(`${'n'.repeat(230)}.md`, await fromVaultFile(text(BASE), 'a.md'));
  await w.computer().settle();
  assert.deepEqual(Object.keys(w.disk()).map((p) => [p.length, p.slice(-3)]), [[200, '.md']]);
  assert.equal(w.docs.size, 1);
});

test('a file changed during a sync, before what the account has is written to it: it is left, and the next sync has both', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First line.', 'First line, newer.'));
  const { download } = w.cloud;
  w.cloud.download = async (...args) => {
    w.cloud.download = download;
    w.put('Acts.md', `${BASE}\nTyped meanwhile.\n`);
    return download(...args);
  };
  await pc.sync();
  await pc.settle();
  assert.equal(await inAccount(w, id), `${BASE.replace('First line.', 'First line, newer.')}\nTyped meanwhile.\n`);
  assert.equal(w.disk()['Acts.md'], await inAccount(w, id));
});

test('a file made during a sync where a new document is to be written is not written over', async () => {
  const w = world();
  const pc = w.computer();
  await pc.settle();
  w.add('New.md', await fromVaultFile(text('From the account.\n'), 'New.md'));
  const { download } = w.cloud;
  w.cloud.download = async (...args) => {
    w.cloud.download = download;
    w.put('New.md', 'Made meanwhile.\n');
    return download(...args);
  };
  await pc.sync();
  await pc.settle();
  const all = await everywhere(w);
  assert.match(all, /Made meanwhile/);
  assert.match(all, /From the account/);
});

test('a file changed during a sync that moves it, or deletes it: the change is kept', async () => {
  for (const change of ['move', 'delete'] as const) {
    const w = world();
    const id = w.add('b.md', await fromVaultFile(text('One.\n'), 'b.md'));
    const first = w.add('a.md', await fromVaultFile(text('First.\n'), 'a.md'));
    const pc = w.computer();
    await pc.settle();
    await type(w, first, 'First, newer.\n');
    if (change === 'move') w.change(id, { dir: 'Work' });
    else w.docs.delete(id);
    // The scan has been taken by the time a sync reports what it compares.
    const list = w.cloud.list;
    w.cloud.list = async () => {
      const listed = await list();
      setImmediate(() => w.put('b.md', 'One.\n\nTyped meanwhile.\n'));
      w.cloud.list = list;
      return listed;
    };
    const scan = w.ownDisk.scan;
    w.ownDisk.scan = async () => {
      const listed = await scan();
      await new Promise((resolve) => setTimeout(resolve, 5));
      return listed;
    };
    await pc.sync();
    w.ownDisk.scan = scan;
    await pc.settle();
    assert.match(await everywhere(w), /Typed meanwhile/, change);
    assert.equal(w.docs.size, 2, change);
  }
});

test('a file changed between being written and being dated is still seen as changed, though its size and date say it isn’t', async () => {
  const { w, id } = await agreed();
  let meanwhile: (() => void) | null = null;
  w.ownDisk.setTimes = async (p, { modified }) => {
    meanwhile?.();
    const f = w.files.get(p)!;
    if (modified !== undefined) f.mtimeMs = modified;
    return f.mtimeMs;
  };
  const newer = BASE.replace('First', 'Newer');
  const pc = w.computer();
  await pc.settle();
  await type(w, id, newer);
  meanwhile = () => {
    meanwhile = null;
    w.put('Acts.md', newer.replace('Third', 'Thurd'));
  };
  await pc.sync();
  await pc.settle();
  assert.equal(await inAccount(w, id), newer.replace('Third', 'Thurd'));
});

test('a document renamed here and changed on another computer during the sync: that change is not taken for seen', async () => {
  const { w, id, pc } = await agreed();
  w.move('Acts.md', 'Plan.md');
  const place = w.cloud.place;
  w.cloud.place = async (...args) => {
    await place(...args);
    await type(w, id, BASE.replace('First line.', 'First line, newer.'));
  };
  await pc.sync();
  w.cloud.place = place;
  w.put('Plan.md', `${BASE}\nFrom the file.\n`);
  await pc.settle();
  assert.equal(await inAccount(w, id), `${BASE.replace('First line.', 'First line, newer.')}\nFrom the file.\n`);
});

test('a file renamed and changed in one go, while the account changes during the sync: both are kept', async () => {
  const { w, id, pc } = await agreed();
  w.move('Acts.md', 'ACTS.md');
  w.put('ACTS.md', `${BASE}\nFrom the file.\n`);
  const place = w.cloud.place;
  w.cloud.place = async (...args) => {
    await place(...args);
    await type(w, id, BASE.replace('First line.', 'First line, newer.'));
  };
  await pc.sync();
  w.cloud.place = place;
  await pc.settle();
  assert.equal(await inAccount(w, id), `${BASE.replace('First line.', 'First line, newer.')}\nFrom the file.\n`);
});

test('a file that can’t be read as a new document is to be written there is not taken for none', async () => {
  const w = world();
  let failing = false;
  const pc = w.computer(false, { ...w.ownDisk, read: (p) => (failing && p === 'New.md' ? Promise.reject(new Error('busy')) : w.ownDisk.read(p)) });
  await pc.settle();
  w.add('New.md', await fromVaultFile(text('From the account.\n'), 'New.md'));
  const { download } = w.cloud;
  w.cloud.download = async (...args) => {
    w.cloud.download = download;
    w.put('New.md', 'Made meanwhile.\n');
    failing = true;
    return download(...args);
  };
  await pc.sync();
  assert.equal(w.disk()['New.md'], 'Made meanwhile.\n');
});

test('the app ends once the file of a document encrypted in the account is removed, and a new file is made there: what the document said is kept as a version', async () => {
  const { w, id } = await agreed();
  let ended = false;
  const pc = w.computer(false, {
    ...w.ownDisk,
    async remove(p) {
      await w.ownDisk.remove(p);
      if (!w.docs.get(id)!.encrypted || ended) return;
      ended = true;
      w.set({ quit: true });
      throw new SyncAbandoned();
    },
  });
  await pc.settle();
  w.docs.get(id)!.encrypted = true;
  await pc.sync().catch(() => []);
  w.set({});
  w.put('Acts.md', 'Something else.\n');
  await pc.settle();
  const said = [await inAccount(w, id), ...(await Promise.all(w.keptBytes.map(async (b) => read((await toVaultFile(b, 'Acts.md'))!))))];
  assert.ok(said.includes(BASE), said.join('|'));
});

test('a conflicted copy made before whose text can’t be fetched now is not made a second time', async () => {
  const { w, id, pc } = await agreed();
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Acts.md', BASE.replace('First', 'Initial'));
  const { createCopy, download } = w.cloud;
  w.cloud.createCopy = async (...args) => {
    await createCopy(...args);
    throw new Error('no answer');
  };
  await pc.sync();
  w.cloud.createCopy = createCopy;
  const copy = copies(w)[0]!.id;
  w.cloud.download = (doc) => (doc === copy ? Promise.reject(new Error('offline')) : download(doc));
  await pc.sync();
  w.cloud.download = download;
  await pc.sync();
  await pc.settle();
  assert.equal(copies(w).length, 1);
  assert.equal(await inAccount(w, copy), BASE.replace('First', 'Initial'));
});

test('a file is typed in at its new place while the sync is moving it, and at its old place too: both texts stay', async () => {
  const w = world();
  const id = w.add('Old.md', await fromVaultFile(text(BASE), 'Old.md'));
  let moving = false;
  const pc = w.computer(false, {
    ...w.ownDisk,
    async write(p, bytes) {
      const written = await w.ownDisk.write(p, bytes);
      if (!moving || p !== 'New.md') return written;
      moving = false;
      w.put('Old.md', `${BASE}\nTyped at the old place.\n`);
      w.put('New.md', `${BASE}\nTyped at the new place.\n`);
      return written;
    },
  });
  await pc.settle();
  w.change(id, { name: 'New.md' });
  moving = true;
  await pc.sync();
  for (let i = 0; i < 3; i++) await pc.sync();
  await pc.settle();
  const all = (await w.account()).map(([, said]) => said).join('\n') + (await Promise.all(w.keptBytes.map(async (b) => read((await toVaultFile(b, 'New.md'))!)))).join('\n');
  assert.match(all, /Typed at the old place/);
  assert.match(all, /Typed at the new place/);
});

// ---- A file that keeps being written ----

for (const [name, was, more] of [['log.csv', 'a,b\n', '1,2\n'], ['log.txt', 'Started.\n', '\nMore.\n']] as const) test(`${name} is written to all the time and its document changed once: nothing is made of the two until it is left alone, and the person hears of it`, async () => {
  const w = world();
  const id = w.add(name, await fromVaultFile(text(was), name));
  const pc = w.computer();
  await pc.settle();
  await type(w, id, name.endsWith('csv') ? 'a,c\n' : 'Started today.\n');
  w.calls.length = 0;
  let content: string = was;
  const heard: string[] = [];
  let at = 1e9;
  for (let i = 0; i < 50; i++) {
    w.at((at += 4000));
    w.put(name, (content += more));
    heard.push(...(await pc.sync()));
    assert.deepEqual(w.calls.filter((c) => /^(copy|keep|replace)/.test(c)), []);
    assert.deepEqual(pc.report!.waiting?.map((f) => f.name), [name]);
    assert.equal(heard.length > 0, i * 4000 >= 120_000, 'told once it has gone on for two minutes');
  }
  assert.match(heard[0]!, new RegExp(name));
  w.at(at + 6000);
  await pc.sync();
  await pc.settle();
  assert.equal(copies(w).length, name.endsWith('csv') ? 1 : 0);
  assert.equal(pc.report!.waiting, undefined);
  // All 50 of them, once in the folder and once in the account.
  assert.equal((await everywhere(w)).split(more.trim()).length - 1, 100);
});

test('a file written just as its conflicted copy is made waits a minute before another is, however often it is written', async () => {
  const w = world();
  const id = w.add('log.csv', await fromVaultFile(text('a,b\n'), 'log.csv'));
  const pc = w.computer();
  await pc.settle();
  await type(w, id, 'a,c\n');
  let content = 'a,b\n';
  const { createCopy } = w.cloud;
  w.cloud.createCopy = async (...args) => {
    w.put('log.csv', (content += '3,4\n'));
    return createCopy(...args);
  };
  let at = 1e9;
  for (let i = 0; i < 12; i++) {
    w.at((at += 10_000));
    w.put('log.csv', (content += '1,2\n'));
    await pc.sync();
    w.at((at += 6000));
    await pc.sync();
  }
  assert.equal(copies(w).length, 1);
  w.cloud.createCopy = createCopy;
  w.at(at + 60_000);
  await pc.settle();
  assert.ok((await everywhere(w)).includes(content.trim()));
});

test('a file that changes while the sync finds out what became of its document: nothing is made of what it said before', async () => {
  const { w, id, pc } = await agreed('log.csv', 'a,b\n');
  await type(w, id, 'a,c\n');
  w.put('log.csv', 'a,b\n1,2\n');
  const { copyName } = w.cloud;
  w.cloud.copyName = (n) => {
    w.cloud.copyName = copyName;
    w.put('log.csv', 'a,b\n1,2\n3,4\n');
    return copyName(n);
  };
  w.at(1e9);
  await pc.sync();
  w.at(1e9 + 6000);
  await pc.sync();
  assert.equal(copies(w).length, 0);
  assert.match(w.disk()['log.csv']!, /3,4/);
  await pc.settle();
  assert.equal(copies(w).length, 1);
  assert.equal(await inAccount(w, copies(w)[0]!.id), 'a,b\n1,2\n3,4\n');
});

/** `log.csv`, changed in the account (and encrypted there), written to before each of `looks` looks: what was made and downloaded, and the errors. */
async function written(looks: number, options: { sealed?: boolean; dated?: number; lasts?: number } = {}) {
  const w = world();
  const id = w.add('log.csv', await fromVaultFile(text('a,b\n'), 'log.csv'));
  const pc = w.computer();
  await pc.settle();
  await type(w, id, 'a,c\n');
  if (options.sealed) w.docs.get(id)!.encrypted = true;
  w.calls.length = 0;
  let content = 'a,b\n';
  const errors: string[] = [];
  let at = 1e9;
  const { list } = w.cloud;
  // (The folder is listed, and only then does the sync take its time.)
  if (options.lasts) w.cloud.list = async () => {
    const listing = await list();
    w.at((at += options.lasts!));
    return listing;
  };
  const look = async (after: number, more = true) => {
    w.at((at += after) + (options.dated ?? 0));
    if (more) w.put('log.csv', (content += '1,2\n'));
    w.at(at);
    errors.push(...(await pc.sync()));
  };
  for (let i = 0; i < looks; i++) await look(4000);
  return { w, id, pc, look, errors, made: () => w.calls.filter((c) => /^(copy|keep|replace)/.test(c)), content: () => content };
}

for (const [what, options] of [['is dated ten minutes ahead', { dated: 600_000 }], ['is dated ten minutes back', { dated: -600_000 }], ['is reached 70 seconds after the folder was listed', { lasts: 70_000 }]] as const) test(`a file written to all the time that ${what}: nothing is made of it until it is left alone`, async () => {
  const { w, pc, look, made, content } = await written(100, options);
  assert.deepEqual(made(), []);
  await look(6000, false);
  await pc.settle();
  assert.equal(copies(w).length, 1);
  assert.equal(await inAccount(w, copies(w)[0]!.id), content());
});

for (const sealed of [false, true]) test(`while a file waits, its ${sealed ? 'encrypted document isn’t downloaded' : 'document is downloaded once at most'}`, async () => {
  const { w } = await written(150, { sealed });
  assert.equal(w.calls.filter((c) => c.startsWith('download')).length, sealed ? 0 : 1);
});

test('a file that waited, was left alone, and then couldn’t be saved: a change much later doesn’t say that something keeps writing to it', async () => {
  const { w, id, pc, look, errors, made } = await written(5);
  const { createCopy } = w.cloud;
  w.cloud.createCopy = () => Promise.reject(Object.assign(new Error('being edited by several people'), { status: 423 }));
  for (let i = 0; i < 3; i++) await look(4000, false);
  assert.match(errors.join(), /several people/);
  errors.length = 0;
  await look(20 * 60_000);
  assert.deepEqual(errors, []);
  w.cloud.createCopy = createCopy;
  await pc.settle();
  assert.equal(made().filter((c) => c.startsWith('copy')).length, 1, id);
});

test('time the computer was asleep isn’t time a file was written to', async () => {
  const { look, errors } = await written(5);
  await look(8 * 3_600_000);
  assert.deepEqual(errors, []);
  for (let i = 0; i < 30; i++) await look(4000);
  assert.match(errors.join(), /log\.csv/, 'but time it was awake is');
});

// ---- A file that can't be read ----

test('a document deleted in the account whose edited file can’t be read again just now: the file stays, and the failure is told', async () => {
  const { w, id } = await agreed();
  let failing = false;
  const pc = w.computer(false, { ...w.ownDisk, read: (p) => (failing && p === 'Acts.md' ? Promise.reject(new Error('Resource deadlock avoided (os error 11)')) : w.ownDisk.read(p)) });
  await pc.settle();
  w.docs.delete(id);
  failing = true;
  const errors = await pc.sync();
  assert.deepEqual(Object.keys(w.disk()), ['Acts.md']);
  assert.match(errors.join(), /os error 11/);
  failing = false;
  await pc.settle();
  assert.deepEqual(w.disk(), {});
});

test('a file under a name in other capitals that can’t be read, for no reason the system gives, is not taken for none', async () => {
  const w = world({ caseless: true });
  let failing = false;
  const pc = w.computer(false, { ...w.ownDisk, read: (p) => (failing && /new\.md/i.test(p) ? Promise.reject(new Error('busy')) : w.ownDisk.read(p)) });
  await pc.settle();
  w.add('New.md', await fromVaultFile(text('From the account.\n'), 'New.md'));
  const { download } = w.cloud;
  w.cloud.download = async (...args) => {
    w.cloud.download = download;
    w.put('new.md', 'Made meanwhile.\n');
    failing = true;
    return download(...args);
  };
  await pc.sync();
  assert.deepEqual(w.disk(), { 'new.md': 'Made meanwhile.\n' });
});

// ---- A conflicted copy whose own file is about to change it ----

const X = BASE.replace('First', 'Initial');
/** A document with a conflicted copy that says X, both linked to files; then its file says X once more, and the document something else. */
async function copied() {
  const { w, id } = await agreed();
  const unreadable = new Set<string>();
  const pc = w.computer(false, { ...w.ownDisk, read: (p) => (unreadable.has(p) ? Promise.reject(new Error('Permission denied (os error 13)')) : w.ownDisk.read(p)) });
  await pc.settle();
  await type(w, id, BASE.replace('First', 'Top'));
  w.put('Acts.md', X);
  await pc.settle();
  assert.equal(w.disk()['Acts (conflicted copy).md'], X);
  await type(w, id, BASE.replace('First', 'Newer'));
  w.put('Acts.md', X);
  return { w, id, pc, unreadable };
}

test('a conflicted copy whose own file was changed is not taken for one that has what the file says', async () => {
  const { w, pc } = await copied();
  w.put('Acts (conflicted copy).md', 'Something else.\n');
  await pc.settle();
  assert.ok((await everywhere(w)).includes('Initial line.'));
  assert.ok([...Object.values(w.disk())].includes(X));
});

test('nor is one whose file is gone, though it can’t be told yet whether it was deleted', async () => {
  const { w, pc, unreadable } = await copied();
  w.remove('Acts (conflicted copy).md');
  w.put('Other.md', X.replace('Third', 'Thurd')); // (as long as the one that is gone, which it may be, renamed)
  unreadable.add('Other.md');
  await pc.sync();
  unreadable.clear();
  await pc.settle();
  assert.ok([...Object.values(w.disk())].includes(X));
});

// ---- The old file of a document encrypted in the account, while it is still being written ----

/** `log.csv`, encrypted in the account (and changed there, if `changed`), whose file here gets one more line at every read while `writing`. */
async function sealedLog(changed: boolean) {
  const w = world();
  const id = w.add('log.csv', await fromVaultFile(text('a,b\n'), 'log.csv'));
  const log = { writing: false, content: 'a,b\n' };
  const pc = w.computer(false, {
    ...w.ownDisk,
    async read(p) {
      const bytes = await w.ownDisk.read(p);
      if (log.writing && p === 'log.csv') w.put(p, (log.content += '1,2\n'));
      return bytes;
    },
  });
  await pc.settle();
  if (changed) await type(w, id, 'a,c\n');
  w.docs.get(id)!.encrypted = true;
  w.calls.length = 0;
  return { w, id, pc, log };
}

for (const changed of [true, false]) test(`a document encrypted in the account${changed ? ' and changed there' : ''}, whose old file is written to all the time: nothing is made of it until it is left alone, the person hears of it, and then it goes`, async () => {
  const { w, id, pc, log } = await sealedLog(changed);
  log.writing = true;
  let at = 1e9;
  const made = () => w.calls.filter((c) => /^(copy|keep|replace)/.test(c)).length;
  for (let i = 0; i < 6; i++) {
    w.at((at += 4000));
    w.put('log.csv', (log.content += '1,2\n'));
    const errors = await pc.sync();
    assert.equal(made(), 0, `after ${i + 1} syncs: ${w.calls.join(', ')}`);
    assert.deepEqual(errors, []);
    assert.deepEqual(pc.report!.waiting?.map((f) => f.name), ['log.csv']);
  }
  const heard: string[] = [];
  for (let i = 0; i < 30; i++) {
    w.at((at += 4000));
    w.put('log.csv', (log.content += '1,2\n'));
    heard.push(...(await pc.sync()));
  }
  assert.match(heard.join(), /log\.csv/);
  assert.equal(made(), 0);
  log.writing = false;
  await pc.sync();
  w.at(at + 6000);
  await pc.sync();
  await pc.settle();
  assert.deepEqual(w.disk(), {}, 'nothing readable stays');
  assert.equal(copies(w).length, changed ? 1 : 0);
  assert.equal(await inAccount(w, changed ? copies(w)[0]!.id : id), log.content);
  assert.equal(await inAccount(w, id), changed ? 'a,c\n' : log.content);
  assert.ok([...w.docs.values()].every((d) => d.encrypted));
});

test('the same file, written just as its encrypted copy is made: a minute passes before another is made', async () => {
  const { w, pc, log } = await sealedLog(true);
  const { createCopy } = w.cloud;
  w.cloud.createCopy = async (...args) => {
    w.put('log.csv', (log.content += '3,4\n'));
    return createCopy(...args);
  };
  let at = 1e9;
  for (let i = 0; i < 6; i++) {
    w.at((at += 10_000));
    w.put('log.csv', (log.content += '1,2\n'));
    await pc.sync();
    w.at((at += 6000));
    await pc.sync();
  }
  assert.equal(copies(w).length, 1);
  w.cloud.createCopy = createCopy;
  w.at(at + 60_000);
  await pc.settle();
  assert.deepEqual(w.disk(), {});
  assert.ok((await everywhere(w)).includes(log.content.trim()));
});
