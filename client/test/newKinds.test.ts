import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { NEW_KINDS, RECENT_NEW_KINDS, blankSource, lastNewKind, newKindIcon, newKindOrder, newMenuItems, recentNewKinds, rememberNewKind, rememberOpenedKind, untitledNumber, newKindList, newKindItems } from '../src/ui/newKinds.ts';
import { fileIconSvg } from '../src/ui/fileIcons.ts';

const store = new Map<string, string>();
const real = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
beforeEach(() => {
  store.clear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  });
});
afterEach(() => {
  if (real) Object.defineProperty(globalThis, 'localStorage', real);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

test('new documents start as Word, then the other types as listed', () => {
  assert.equal(lastNewKind(), 'docx');
  assert.deepEqual(newKindOrder(), [...NEW_KINDS]);
});

test('the last used type comes first, the others in order of use', () => {
  rememberNewKind('md');
  rememberNewKind('txt');
  rememberNewKind('md');
  assert.equal(lastNewKind(), 'md');
  assert.deepEqual(newKindOrder().slice(0, 3), ['md', 'txt', 'docx']);
  assert.equal(newKindOrder().length, NEW_KINDS.length);
});

test('types a document cannot be converted to are not remembered', () => {
  rememberNewKind('largetext');
  assert.equal(lastNewKind(), 'docx');
});

test('text types open straight from an empty file, the others are converted from a blank Word document', () => {
  assert.deepEqual(blankSource('docx', 'Document1'), { source: { kind: 'blank', name: 'Document1' }, converted: false });
  const md = blankSource('md', 'Notes');
  assert.equal(md.source.kind, 'md');
  assert.equal(md.converted, false);
  assert.deepEqual(blankSource('odt', 'Letter'), { source: { kind: 'blank', name: 'Letter' }, converted: true });
});

test('every type a document can be converted to can be made', () => {
  for (const kind of ['odt', 'rtf', 'csv', 'epub', 'pdf', 'svg', 'png']) assert.ok(NEW_KINDS.includes(kind as never), kind);
});

test('a context menu offers the types used last as rows of their own, then every type in a submenu', () => {
  for (const kind of ['docx', 'txt', 'csv', 'md'] as const) rememberNewKind(kind);
  const made: string[] = [];
  const items = newMenuItems((kind) => made.push(kind));
  assert.equal(items.length, RECENT_NEW_KINDS + 1);
  const recent = items.slice(0, RECENT_NEW_KINDS).map((item) => {
    assert.ok(typeof item === 'object' && 'run' in item);
    item.run();
    return item;
  });
  assert.deepEqual(made, ['md', 'csv', 'txt']);
  assert.match(recent[0].label, /\.md\)/);
  assert.equal(recent[0].icon, newKindIcon('md'));
  const all = items[RECENT_NEW_KINDS];
  assert.ok(typeof all === 'object' && 'items' in all);
  assert.equal((all.items as unknown[]).filter((item) => item !== 'separator').length, NEW_KINDS.length);
});

test('the context menus’ list of every type is New’s list: the same order and groups', () => {
  for (const kind of ['svg', 'png', 'csv']) rememberNewKind(kind as 'svg');
  const made: string[] = [];
  const items = newKindItems((kind) => made.push(kind));
  const kinds = newKindList();
  assert.equal(items.length, kinds.length);
  items.forEach((item, i) => {
    if (kinds[i] === 'separator') return assert.equal(item, 'separator');
    assert.ok(typeof item === 'object' && 'run' in item);
    item.run();
    assert.equal(made.at(-1), kinds[i]);
  });
  // Tidied: no divider at either end, doubled, or around one type.
  assert.notEqual(items[0], 'separator');
  assert.notEqual(items.at(-1), 'separator');
  const groups = items.map((item) => (item === 'separator' ? '|' : 'x')).join('').split('|');
  for (const group of groups) assert.ok(group.length > 1, `a group of ${group.length}`);
});

test('each type shows the picture its files have', () => {
  assert.equal(newKindIcon('md'), fileIconSvg('md'));
  assert.equal(newKindIcon('docx'), fileIconSvg('doc'));
  assert.equal(newKindIcon('csv'), fileIconSvg('sheet'));
});

test('only types actually used are offered as recent, or Word before any has been', () => {
  assert.deepEqual(recentNewKinds(), ['docx']);
  rememberNewKind('md');
  assert.deepEqual(recentNewKinds(), ['md']);
});

test('a new document is numbered past every Document N already in the library, so no name is used twice', () => {
  assert.equal(untitledNumber('Document', []), 1);
  assert.equal(untitledNumber('Document', ['Document1.docx', 'Document2.md', 'Notes.docx']), 3);
  // After a reload the page's own count starts again, but the library still has them.
  assert.equal(untitledNumber('Document', ['Document1.docx', 'document10.svg', 'Document3'], 0), 11);
  // One made a moment ago and not listed yet still counts.
  assert.equal(untitledNumber('Document', ['Document1.docx'], 4), 5);
  // Only the name itself: a longer name that starts the same doesn't count.
  assert.equal(untitledNumber('Document', ['Document 7 notes.docx', 'My Document9.docx']), 1);
});

test('opening a picture, drawing, PDF or book does not make New make one; opening other types does', () => {
  for (const kind of ['pdf', 'png', 'jpeg', 'webp', 'svg', 'svgz', 'epub'] as const) rememberOpenedKind(kind);
  assert.equal(lastNewKind(), 'docx');
  rememberOpenedKind('csv');
  assert.equal(lastNewKind(), 'csv');
  // Made with New, a picture is remembered as any type is.
  rememberNewKind('png');
  assert.equal(lastNewKind(), 'png');
});

test('New’s list is the types used last, then every other type in Convert To’s groups and order', () => {
  const plain = newKindList();
  // Nothing used yet: Convert To's order, starting with the popular formats.
  assert.deepEqual(plain.slice(0, 5), ['docx', 'pdf', 'html', 'md', 'txt']);
  assert.equal(plain[5], 'separator');
  assert.equal(plain.filter((k) => k !== 'separator').length, NEW_KINDS.length);
  for (const kind of ['svg', 'png', 'csv']) rememberNewKind(kind as 'svg');
  const used = newKindList();
  assert.deepEqual(used.slice(0, 4), ['csv', 'png', 'svg', 'separator']);
  // Each type once, and no group of one.
  const kinds = used.filter((k) => k !== 'separator');
  assert.equal(new Set(kinds).size, kinds.length);
  assert.equal(kinds.length, NEW_KINDS.length);
  const groups = used.join(',').split('separator').map((g) => g.split(',').filter(Boolean));
  for (const group of groups) assert.ok(group.length > 1, group.join());
});
