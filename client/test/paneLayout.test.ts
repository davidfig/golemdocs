import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evenOut, findPane, fit, groups, insert, move, neighbour, normalize, panes, parse, place, remove, resize, swap, type Group, type Layout, type Split } from '../src/panes/layout.ts';

const group = (id: string, ...kinds: string[]): Group => ({ type: 'group', id, panes: kinds.map((k) => ({ id: k, kind: k })), active: 0 });
const row = (children: Layout[], sizes: number[]): Split => ({ type: 'split', direction: 'row', children, sizes });
const box = { x: 0, y: 0, width: 1000, height: 600 };
const ids = (layout: Layout) => groups(layout).map((g) => `${g.id}:${g.panes.map((p) => p.id).join(',')}`);

/** Files | Pages | Document, the document growing. */
const sample = (): Layout => row([group('g1', 'files'), group('g2', 'pages'), group('g3', 'document')], [200, 160, 640]);

test('the document takes what the side panes leave, at any window size', () => {
  const grows = (g: Group) => g.panes.some((p) => p.kind === 'document');
  const wide = place(sample(), { ...box, width: 1400 }, { grows, divider: 4 });
  assert.equal(wide.groups.get('g1')!.width, 200);
  assert.equal(wide.groups.get('g2')!.width, 160);
  assert.equal(wide.groups.get('g3')!.width, 1400 - 200 - 160 - 8);
  assert.equal(wide.dividers.length, 2);
  assert.equal(wide.dividers[0].rect.x, 200);
});

test('a hidden group takes no room and has no divider', () => {
  const placed = place(sample(), box, { hidden: (g) => g.id === 'g2', grows: (g) => g.id === 'g3', divider: 4 });
  assert.equal(placed.groups.has('g2'), false);
  assert.equal(placed.groups.get('g1')!.width, 200);
  assert.equal(placed.groups.get('g3')!.x, 204);
  assert.equal(placed.dividers.length, 1);
  assert.deepEqual([placed.dividers[0].index, placed.dividers[0].next], [0, 2]);
});

test('minimum sizes are kept while there is room', () => {
  const sizes = fit([50, 900], [false, true], [140, 200], 1000);
  assert.deepEqual(sizes, [140, 860]);
  // Not enough for both minimums: in proportion to them.
  assert.deepEqual(fit([200, 800], [false, true], [200, 200], 100), [50, 50]);
});

test('a pane put beside another along the split asks for its own size; the others keep theirs', () => {
  const layout = insert(sample(), { id: 'search', kind: 'search' }, { group: 'g3', edge: 'right' }, 'g4', 200);
  assert.deepEqual(ids(layout), ['g1:files', 'g2:pages', 'g3:document', 'g4:search']);
  const split = layout as Split;
  assert.deepEqual(split.sizes, [200, 160, 640, 200]);
  // Beside a narrow side pane: neither is halved (the document, which grows, gives up the room when placed).
  const besidePages = insert(sample(), { id: 'search', kind: 'search' }, { group: 'g2', edge: 'right' }, 'g4', 200) as Split;
  assert.deepEqual(besidePages.sizes, [200, 160, 200, 640]);
  const placed = place(besidePages, box, { divider: 0, grows: (g) => g.id === 'g3' });
  assert.equal(placed.groups.get('g2')!.width, 160);
  assert.equal(placed.groups.get('g4')!.width, 200);
});

test('a second document put beside the first shares its room equally, along the split or across it', () => {
  const grows = (g: Group) => g.panes.some((p) => p.kind === 'document');
  const right = insert(sample(), { id: 'doc2', kind: 'document' }, { group: 'g3', edge: 'right' }, 'g4', 'half') as Split;
  assert.deepEqual(right.sizes, [200, 160, 320, 320]);
  const wide = place(right, { ...box, width: 1400 }, { grows, divider: 0 });
  assert.equal(wide.groups.get('g1')!.width, 200);
  assert.equal(wide.groups.get('g3')!.width, wide.groups.get('g4')!.width);
  const down = insert(sample(), { id: 'doc2', kind: 'document' }, { group: 'g3', edge: 'bottom' }, 'g4', 'half');
  const placed = place(down, box, { grows, divider: 0 });
  assert.equal(placed.groups.get('g3')!.height, 300);
  assert.equal(placed.groups.get('g4')!.height, 300);
});

test('splitting across the direction makes a nested split', () => {
  const layout = insert(sample(), { id: 'comments', kind: 'comments' }, { group: 'g3', edge: 'bottom' }, 'g4', 100);
  const inner = (layout as Split).children[2] as Split;
  assert.equal(inner.type, 'split');
  assert.equal(inner.direction, 'column');
  assert.deepEqual(groups(inner).map((g) => g.id), ['g3', 'g4']);
  assert.deepEqual(inner.sizes, [540, 100]);
});

test('stacking puts a pane in a group as a tab, and it becomes the one shown', () => {
  const layout = move(sample(), 'pages', { group: 'g1' }, 'gx');
  assert.deepEqual(ids(layout), ['g1:files,pages', 'g3:document']);
  const g1 = groups(layout)[0];
  assert.equal(g1.panes[g1.active].id, 'pages');
});

test('moving the only pane of a group beside it changes nothing', () => {
  const layout = sample();
  assert.equal(move(layout, 'pages', { group: 'g2', edge: 'left' }, 'gx'), layout);
});

test('moving a pane out of a tab stack splits it off, keeping the others', () => {
  const stacked = move(sample(), 'pages', { group: 'g1' }, 'gx');
  const out = move(stacked, 'pages', { group: 'g3', edge: 'right' }, 'g9');
  assert.deepEqual(ids(out), ['g1:files', 'g3:document', 'g9:pages']);
});

test('swapping two panes: alone in their groups the groups trade places and sizes; among tabs the panes trade', () => {
  const column = (children: Layout[], sizes: number[]): Split => ({ type: 'split', direction: 'column', children, sizes });
  // Files above Pages, beside the document: swapped, Pages is above with Files' height.
  const stacked = row([column([group('g1', 'files'), group('g2', 'pages')], [100, 300]), group('g3', 'document')], [200, 800]);
  const swapped = swap(stacked, 'files', 'pages') as Split;
  assert.deepEqual(ids(swapped), ['g2:pages', 'g1:files', 'g3:document']);
  assert.deepEqual((swapped.children[0] as Split).sizes, [300, 100]);
  // Across splits each keeps the room of its place.
  const across = swap(stacked, 'files', 'document') as Split;
  assert.deepEqual(ids(across), ['g3:document', 'g2:pages', 'g1:files']);
  assert.deepEqual(across.sizes, [200, 800]);
  // From a tab stack: the panes trade, each shown where it lands.
  const tabs = swap(row([group('g1', 'a', 'b'), group('g2', 'c')], [300, 300]), 'a', 'c') as Split;
  assert.deepEqual(ids(tabs), ['g1:c,b', 'g2:a']);
  assert.equal((tabs.children[0] as Group).active, 0);
  // Inside one group: their tabs trade.
  assert.deepEqual(ids(swap(group('g', 'a', 'b', 'c'), 'a', 'c')), ['g:c,b,a']);
  assert.equal(swap(stacked, 'files', 'files'), stacked);
});

test('reordering tabs inside a group', () => {
  let layout: Layout = row([group('g1', 'a', 'b', 'c'), group('g2', 'd')], [300, 300]);
  layout = move(layout, 'a', { group: 'g1', index: 3 }, 'x');
  assert.deepEqual(ids(layout), ['g1:b,c,a', 'g2:d']);
  layout = move(layout, 'a', { group: 'g1', index: 0 }, 'x');
  assert.deepEqual(ids(layout), ['g1:a,b,c', 'g2:d']);
});

test('removing the last pane of a group removes the group and its split', () => {
  const layout = remove(row([group('g1', 'a'), group('g2', 'b')], [100, 100]), 'a')!;
  assert.deepEqual(layout, group('g2', 'b'));
  assert.equal(remove(group('g', 'only'), 'only'), null);
});

test('removing the shown tab shows the one before it', () => {
  const layout = remove({ ...group('g', 'a', 'b', 'c'), active: 2 }, 'c') as Group;
  assert.equal(layout.panes[layout.active].id, 'b');
});

test('a split inside a split of the same direction joins it, in proportion', () => {
  const layout = normalize(row([group('a', 'a'), row([group('b', 'b'), group('c', 'c')], [1, 3])], [100, 400]))! as Split;
  assert.deepEqual(groups(layout).map((g) => g.id), ['a', 'b', 'c']);
  assert.deepEqual(layout.sizes, [100, 100, 300]);
});

test('resizing keeps both sides at their minimum', () => {
  const layout = sample();
  const wider = resize(layout, [], 0, 1, 50) as Split;
  assert.deepEqual(wider.sizes.slice(0, 2), [250, 110]);
  const capped = resize(layout, [], 0, 1, 500, undefined, () => 100) as Split;
  assert.deepEqual(capped.sizes.slice(0, 2), [260, 100]);
});

test('even out gives a split equal parts', () => {
  const layout = evenOut(sample()) as Split;
  assert.deepEqual(layout.sizes, [1000 / 3, 1000 / 3, 1000 / 3]);
});

test('even out with the drawn sizes shares the room among the parts shown; one not shown keeps its size', () => {
  const layout = evenOut(sample(), undefined, new Map([['', [300, 0, 600]]])) as Split;
  assert.deepEqual(layout.sizes, [450, sample().type === 'split' ? (sample() as Split).sizes[1] : 0, 450]);
});

test('neighbours by where groups are drawn', () => {
  const layout = insert(sample(), { id: 'c', kind: 'comments' }, { group: 'g3', edge: 'bottom' }, 'g4', 100);
  const placed = place(layout, box, { divider: 4 });
  assert.equal(neighbour(placed, 'g3', 'left'), 'g2');
  assert.equal(neighbour(placed, 'g3', 'bottom'), 'g4');
  assert.equal(neighbour(placed, 'g4', 'top'), 'g3');
  assert.equal(neighbour(placed, 'g1', 'left'), null);
});

test('a saved layout is checked: unknown kinds, duplicates and junk are left out', () => {
  const saved = JSON.parse(JSON.stringify(row([group('g1', 'files', 'chat'), group('g2', 'document'), { type: 'group', id: 'g2', panes: [], active: 0 } as Group], [1, 2, 3])));
  const layout = parse(saved, (kind) => kind !== 'chat')!;
  assert.deepEqual(ids(layout), ['g1:files', 'g2:document']);
  assert.equal(parse('nonsense', () => true), null);
  assert.equal(parse({ type: 'split', direction: 'diagonal', children: [] }, () => true), null);
});

test('findPane and panes read in order', () => {
  const layout = sample();
  assert.deepEqual(panes(layout).map((p) => p.id), ['files', 'pages', 'document']);
  assert.equal(findPane(layout, 'pages')!.group.id, 'g2');
  assert.equal(findPane(layout, 'nope'), null);
});

test('the drop box for a pane going between two others is centred on the line between them; at the window\'s side it stays put', async () => {
  const { straddle } = await import('../src/panes/paneSystem.ts');
  const target = { x: 200, y: 0, width: 300, height: 600 };
  const landing = { x: 500, y: 0, width: 240, height: 600 };
  // Right of the target, with a pane beyond: across the line at 500.
  assert.deepEqual(straddle(landing, target, 'right', 1000, 600), { x: 380, y: 0, width: 240, height: 600 });
  // Left of it: across the line at 200.
  assert.equal(straddle({ ...landing, x: 200 }, target, 'left', 1000, 600).x, 80);
  // Below, across a line between two rows.
  assert.equal(straddle({ x: 200, y: 300, width: 300, height: 100 }, { x: 200, y: 0, width: 300, height: 300 }, 'bottom', 1000, 600).y, 250);
  // At the window's edge there is no line to share: where the pane will be.
  const edge = { x: 760, y: 0, width: 240, height: 600 };
  assert.deepEqual(straddle(edge, { x: 500, y: 0, width: 500, height: 600 }, 'right', 1000, 600), edge);
  // Never past the window.
  assert.equal(straddle({ x: 60, y: 0, width: 240, height: 600 }, { x: 0, y: 0, width: 60, height: 600 }, 'right', 1000, 600).x, 0);
  // With a 4 px divider between two groups (one ends at 500, the next starts at 504), right of the first and left of the second
  // are the same place: the box doesn't move as the pointer crosses from one to the other.
  const left = straddle(landing, target, 'right', 1000, 600, 4);
  const right = straddle({ ...landing, x: 504 }, { x: 504, y: 0, width: 300, height: 600 }, 'left', 1000, 600, 4);
  assert.equal(left.x, right.x);
  assert.equal(left.x, 502 - 120);
});
