// Keeping links working when documents are renamed or moved (src/linkRename.ts, src/formats/docLinks.ts).
// Run: node --experimental-transform-types --test test/linkRename.test.ts

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WordDocument, buildIndex, paragraphSegments } from '@golemdocs/docx';
import { rewriteDocumentLinks } from '../src/formats/docLinks.ts';
import { documentToMarkdown, markdownToDocument } from '../src/formats/markdown.ts';
import type { Folder } from '../src/folders.ts';
import { afterChange, folderRetargets, placedDocs, retargets, type LibrarySnapshot } from '../src/linkRename.ts';

const folder = (id: string, name: string, parentId: string | null = null): Folder => ({ id, name, parentId, createdAt: 0, updatedAt: 0 });
const library = (): LibrarySnapshot => ({
  folders: [folder('n', 'Notes'), folder('w', 'Work'), folder('s', 'Sub', 'n')],
  docs: [
    { key: 'plan', name: 'Plan.md', folderId: 'n' },
    { key: 'idea', name: 'Idea.md', folderId: 'n' },
    { key: 'deep', name: 'Deep.md', folderId: 's' },
    { key: 'home', name: 'Home.md', folderId: null },
  ],
});

/** The renames for `change`, given what each document links to. */
function plan(change: Parameters<typeof afterChange>[1], links: Record<string, string[]>) {
  const before = library();
  const out = retargets(placedDocs(before), placedDocs(afterChange(before, change)), new Map(Object.entries(links)));
  return Object.fromEntries([...out].map(([key, map]) => [key, Object.fromEntries(map)]));
}

test('renaming a document changes the links to it, and only those', () => {
  const links = { home: ['Plan', 'Notes/Plan', 'Idea', 'Missing'], idea: ['plan.md'] };
  assert.deepEqual(plan({ kind: 'rename', key: 'plan', name: 'Roadmap.md' }, links), {
    home: { Plan: 'Roadmap', 'Notes/Plan': 'Notes/Roadmap' },
    idea: { 'plan.md': 'Roadmap.md' },
  });
});

test('renaming or moving a folder changes the links that name it', () => {
  const links = { home: ['Notes/Plan', 'Plan', 'Sub/Deep', '/Notes/Idea'] };
  assert.deepEqual(plan({ kind: 'folders', changes: [{ id: 'n', name: 'Ideas' }] }, links), {
    home: { 'Notes/Plan': 'Ideas/Plan', '/Notes/Idea': '/Ideas/Idea' }, // `Sub/Deep` still ends the folder path
  });
});

test('a link that still means its document is left alone', () => {
  // Plan moves to Work: `Plan` still finds it, `Notes/Plan` no longer does.
  assert.deepEqual(plan({ kind: 'move', keys: ['plan'], to: 'w' }, { home: ['Plan', 'Notes/Plan'] }), { home: { 'Notes/Plan': 'Work/Plan' } });
});

test('a plain title that would now be ambiguous gains a path', () => {
  const before = library();
  before.docs.push({ key: 'plan2', name: 'Plan.md', folderId: 'w' });
  // Deep is renamed to Plan: `Plan` alone would find the one in Notes, so the link to Deep names its folder too.
  const change = { kind: 'rename', key: 'deep', name: 'Plan.md' } as const;
  const out = retargets(placedDocs(before), placedDocs(afterChange(before, change)), new Map([['home', ['Deep']]]));
  assert.deepEqual(Object.fromEntries(out.get('home')!), { Deep: 'Sub/Plan' });
});

test('relative links follow the note that holds them', () => {
  // Idea links to its neighbour Plan; moving Idea to the top level makes it `./`-less: Plan is now in Notes.
  assert.deepEqual(plan({ kind: 'move', keys: ['idea'], to: 'w' }, { idea: ['./Plan', '../Home'] }), { idea: { './Plan': '../Notes/Plan' } });
  assert.deepEqual(plan({ kind: 'move', keys: ['plan', 'idea'], to: 'w' }, { idea: ['./Plan'] }), {});
});

test('nothing moved, nothing to do', () => {
  assert.deepEqual(plan({ kind: 'folders', changes: [] }, { home: ['Plan'] }), {});
});

test('a vault-sized library is planned without stalling the page', () => {
  // Renaming runs this on the page: it once read every document's name for every link (seconds for a vault of a few thousand links).
  const folders: Folder[] = Array.from({ length: 60 }, (_, i) => ({ id: `f${i}`, name: `Folder ${i}`, parentId: i < 10 ? null : `f${i % 10}` }));
  const docs = Array.from({ length: 2000 }, (_, i) => ({ key: `k${i}`, name: `Note ${i}.md`, folderId: `f${i % 60}` }));
  const before: LibrarySnapshot = { docs, folders };
  const after = afterChange(before, { kind: 'rename', key: 'k7', name: 'Renamed.md' });
  const links = new Map(docs.map((d, i) => [d.key, [`Note ${(i * 7) % 2000}`, `Note ${(i * 13) % 2000}`, `Folder ${i % 60}/Note ${i}`]]));
  const start = performance.now();
  const plan = retargets(placedDocs(before), placedDocs(after), links);
  assert.ok(performance.now() - start < 300, `took ${Math.round(performance.now() - start)} ms`);
  const linkers = [...links].filter(([, titles]) => titles.some((t) => t.endsWith('/Note 7') || t === 'Note 7')).map(([key]) => key);
  assert.deepEqual([...plan.keys()].sort(), linkers.sort());
  for (const renames of plan.values()) for (const [old, next] of renames) assert.equal(next, old.replace(/Note 7$/, 'Renamed'));
});

test('the search index lists the documents a document links to', async () => {
  const doc = await markdownToDocument('See [[Notes/Plan]] and [[Plan#Budget]].\n\n![[Diagram.png]] and [x](doc:Idea).\n');
  const index = buildIndex(paragraphSegments(doc));
  assert.deepEqual(index.l, { 'Notes/Plan': [0], Plan: [0], 'Diagram.png': [1], Idea: [1] });
});

test('links in a stored document are rewritten, keeping labels, sections and embeds', async () => {
  const doc = await markdownToDocument('See [[Plan]], [[Plan#Budget]], [[Plan|the plan]] and [x](doc:Plan).\n\n![[Plan.png|300]] and [[Other]].\n');
  const bytes = await doc.write();
  const { bytes: out, changed } = await rewriteDocumentLinks(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, new Map([['Plan', 'Roadmap'], ['Plan.png', 'Roadmap.png']]));
  assert.equal(changed, 5);
  const md = documentToMarkdown(await WordDocument.read(out!)).trim();
  assert.equal(md, 'See [[Roadmap]], [[Roadmap#Budget]], [[Roadmap|the plan]] and [[Roadmap|x]].\n\n![[Roadmap.png|300]] and [[Other]].');
});

test('a document with none of the links is left as it is', async () => {
  const doc = await markdownToDocument('Just [[Other]].\n');
  const bytes = await doc.write();
  const { bytes: out, changed } = await rewriteDocumentLinks(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, new Map([['Plan', 'Roadmap']]));
  assert.equal(out, null);
  assert.equal(changed, 0);
});

test('an encrypted folder’s name isn’t written in a document that can be read', () => {
  const sealing = { ...folder('p', 'Private'), encrypted: true };
  const before: LibrarySnapshot = {
    folders: [folder('n', 'Notes'), sealing],
    docs: [
      { key: 'plan', name: 'Plan.md', folderId: 'n' },
      { key: 'idea', name: 'Idea.md', folderId: 'n' },
      { key: 'other', name: 'Idea.md', folderId: null },
      { key: 'home', name: 'Home.md', folderId: null },
      { key: 'diary', name: 'Diary.md', folderId: 'p', encrypted: true },
    ],
  };
  const links = new Map([
    ['home', ['Notes/Plan', '/Notes/Plan.md', 'Notes/Idea']],
    ['diary', ['Notes/Plan', 'Notes/Idea']],
  ]);
  const after = afterChange(before, { kind: 'move', keys: ['plan', 'idea'], to: 'p' });
  const out = retargets(placedDocs(before), placedDocs(after), links);
  // `Idea` alone would be the other one: left as it is.
  assert.deepEqual(Object.fromEntries(out.get('home')!), { 'Notes/Plan': 'Plan', '/Notes/Plan.md': 'Plan.md' });
  assert.deepEqual(Object.fromEntries(out.get('diary')!), { 'Notes/Plan': 'Private/Plan', 'Notes/Idea': 'Private/Idea' });

  const nested = { ...before, folders: [...before.folders, folder('s', 'Sub', 'n')] };
  const into = afterChange(nested, { kind: 'folders', changes: [{ id: 's', parentId: 'p' }] });
  const lists = new Map([
    ['home', ['@list:Notes/Sub']],
    ['diary', ['@list:Notes/Sub']],
  ]);
  const folders = folderRetargets(nested, into, lists);
  assert.equal(folders.get('home'), undefined);
  assert.deepEqual([...folders.get('diary')!.values()], ['Private/Sub']);
});

test('an encrypted document’s new name isn’t written in a document that can be read, renamed alone or moved too', () => {
  const before: LibrarySnapshot = {
    folders: [folder('n', 'Notes'), folder('w', 'Work'), { ...folder('p', 'Private'), encrypted: true }],
    docs: [
      { key: 'secret', name: 'Secret.md', folderId: 'n', encrypted: true },
      { key: 'inside', name: 'Inside.md', folderId: 'p', encrypted: true },
      { key: 'plan', name: 'Plan.md', folderId: 'n' },
      { key: 'home', name: 'Home.md', folderId: null },
      { key: 'diary', name: 'Diary.md', folderId: null, encrypted: true },
    ],
  };
  const titles = ['Secret', 'Notes/Secret.md', 'Inside', 'Plan'];
  const links = new Map([
    ['home', titles],
    ['diary', titles],
  ]);
  const plan = (...changes: Parameters<typeof afterChange>[1][]) => {
    const after = changes.reduce(afterChange, before);
    const out = retargets(placedDocs(before), placedDocs(after), links);
    return { home: Object.fromEntries(out.get('home') ?? []), diary: Object.fromEntries(out.get('diary') ?? []) };
  };
  assert.deepEqual(plan({ kind: 'rename', key: 'secret', name: 'Divorce.md' }), { home: {}, diary: { Secret: 'Divorce', 'Notes/Secret.md': 'Notes/Divorce.md' } });
  assert.deepEqual(plan({ kind: 'rename', key: 'inside', name: 'Divorce.md' }), { home: {}, diary: { Inside: 'Divorce' } });
  assert.deepEqual(plan({ kind: 'rename', key: 'secret', name: 'Divorce.md' }, { kind: 'move', keys: ['secret'], to: 'w' }), {
    home: {},
    diary: { Secret: 'Divorce', 'Notes/Secret.md': 'Work/Divorce.md' },
  });
  // Moved alone, its name is the one the link has already; an ordinary one is followed as ever.
  assert.deepEqual(plan({ kind: 'move', keys: ['secret'], to: 'w' }).home, { 'Notes/Secret.md': 'Work/Secret.md' });
  assert.deepEqual(plan({ kind: 'rename', key: 'plan', name: 'Roadmap.md' }).home, { Plan: 'Roadmap' });
});
