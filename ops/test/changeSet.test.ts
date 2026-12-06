// The changes shown in an open document (src/changeSet.ts, docs/unread.md): they follow the text through edits, group into sections, and
// each can be rejected (put back as it was) or accepted.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphLength, paragraphsIn, paragraphText, runPropertiesAt, WordDocument, type Paragraph } from '@golemdocs/docx';
import { changeAt, changeSections, changesSince, joinChanges, mapChanges, rejectOps, Replica, withoutChanges, type Change, type ChangeReader, type ChangeSet } from '../src/index.ts';

const run = (text: string) => ({ kind: 'run' as const, properties: {}, attrs: {}, content: [{ kind: 'text' as const, text }] });
const para = (text: string): Paragraph => ({ kind: 'paragraph', properties: {}, children: text ? [run(text)] : [], attrs: {} });

async function documentOf(...texts: string[]): Promise<{ doc: WordDocument; replica: Replica; ids: string[] }> {
  const doc = await WordDocument.create();
  doc.body = texts.map(para);
  const replica = new Replica(doc, { random: (() => { let n = 0; return () => (n = (n * 9301 + 49297) % 233280) / 233280; })() });
  return { doc, replica, ids: paragraphsIn(doc.body).map((p) => replica.id(p)) };
}

/** The change set of `changesSince`, by paragraph id, as the layout worker keeps it. */
function setOf(replica: Replica, found: ReturnType<typeof changesSince>): ChangeSet {
  return {
    added: found.added.map((a) => ({ paragraph: replica.id(a.paragraph), from: a.from, to: a.to })),
    removed: found.removed.map((r) => ({ at: { paragraph: replica.id(r.paragraph), offset: r.offset }, text: r.text, ...(r.raw !== undefined && { raw: r.raw }), ...(r.block && { block: r.block }) })),
  };
}

test('the changes follow the text as the person types, and typing is not itself a change', async () => {
  const { doc, replica, ids } = await documentOf('Pack the bags tonight.');
  let set: ChangeSet = { added: [{ paragraph: ids[0]!, from: 14, to: 21 }], removed: [{ at: { paragraph: ids[0]!, offset: 14 }, text: 'now' }] };
  replica.onMapping = (mapping) => (set = mapChanges(set, mapping));
  replica.edit([{ type: 'insertText', paragraph: ids[0]!, offset: 0, text: 'Do: ' }]);
  assert.deepEqual(set.added, [{ paragraph: ids[0], from: 18, to: 25 }]);
  assert.deepEqual(set.removed[0]!.at, { paragraph: ids[0], offset: 18 });
  // Typed at the end of the new text: not part of it.
  replica.edit([{ type: 'insertText', paragraph: ids[0]!, offset: 25, text: ' late' }]);
  assert.equal(paragraphText(paragraphsIn(doc.body)[0]!).slice(set.added[0]!.from, set.added[0]!.to), 'tonight');
  // The new text deleted: nothing new is left.
  replica.edit([{ type: 'delete', paragraph: ids[0]!, from: 17, to: 30 }]);
  assert.deepEqual(set.added, []);
});

test('new text split by Enter is a range in each paragraph', async () => {
  const { replica, ids } = await documentOf('Rent a car at the port.');
  let set: ChangeSet = { added: [{ paragraph: ids[0]!, from: 0, to: 23 }], removed: [] };
  replica.onMapping = (mapping) => (set = mapChanges(set, mapping));
  replica.edit([{ type: 'split', paragraph: ids[0]!, offset: 10, id: 'next', properties: {} }]);
  assert.deepEqual(set.added, [
    { paragraph: ids[0], from: 0, to: 10 },
    { paragraph: 'next', from: 0, to: 13 },
  ]);
});

test('changes on paragraphs one after another are one section; a paragraph left alone between them is not enough to part them', async () => {
  const { doc, replica } = await documentOf('A one.', 'B two new.', 'C three new.', 'D four.', 'E five.', 'F six.', 'G seven new.');
  const old = [para('A one.'), para('B two.'), para('C three.'), para('D four.'), para('E five.'), para('F six.'), para('G seven.')];
  const set = setOf(replica, changesSince(old, doc.body));
  const order = new Map(paragraphsIn(doc.body).map((p, i) => [replica.id(p), i] as const));
  const sections = changeSections(set, (id) => order.get(id));
  assert.deepEqual(
    sections.map((s) => [s.first, s.last]),
    [
      [1, 2],
      [6, 6],
    ],
  );
  // A change in E, one paragraph from each: all one section now.
  const joined = joinChanges(set, { added: [], removed: [{ at: { paragraph: replica.id(paragraphsIn(doc.body)[4]!), offset: 0 }, text: 'gone' }] });
  assert.deepEqual(
    changeSections(joined, (id) => order.get(id)).map((s) => [s.first, s.last]),
    [[1, 6]],
  );
});

/** What `rejectOps` reads, from the replica. */
function readerOf(replica: Replica, doc: WordDocument): ChangeReader {
  const list = () => paragraphsIn(doc.body);
  return {
    length: (id) => paragraphLength(replica.paragraph(id)!),
    text: (id) => paragraphText(replica.paragraph(id)!),
    properties: (id) => replica.paragraph(id)!.properties,
    runProperties: (id, offset) => runPropertiesAt(replica.paragraph(id)!, offset) ?? {},
    before: (id) => {
      const all = list();
      const i = all.indexOf(replica.paragraph(id)!);
      return i > 0 ? replica.id(all[i - 1]!) : null;
    },
    order: (id) => list().indexOf(replica.paragraph(id)!),
  };
}

const allChanges = (set: ChangeSet): Change[] => [...set.added.map((added) => ({ added })), ...set.removed.map((removed) => ({ removed }))];

test('rejecting every change gives back the version compared with: new words deleted, gone words put back where they were', async () => {
  const { doc, replica } = await documentOf('The quick red fox jumps over the dog tonight.', 'A new line.', 'Same.');
  const old = [para('The quick brown fox jumps over the lazy dog.'), para('Same.')];
  const set = setOf(replica, changesSince(old, doc.body));
  replica.edit(rejectOps(allChanges(set), readerOf(replica, doc), () => replica.newId()));
  assert.deepEqual(paragraphsIn(doc.body).map(paragraphText), ['The quick brown fox jumps over the lazy dog.', 'Same.']);
  // Put back in the formatting of the text there, not struck through.
  assert.ok(paragraphsIn(doc.body).every((p) => p.children.every((r) => r.kind !== 'run' || !r.properties.strike)));
});

test('rejecting puts gone paragraphs back as paragraphs, with their own properties, before and at the end', async () => {
  const { doc, replica } = await documentOf('One.', 'Four.');
  const old = [para('One.'), para('Two.'), para('Three.'), para('Four.'), para('Five.')];
  old[1]!.properties = { style: 'Heading2' };
  const set = setOf(replica, changesSince(old, doc.body));
  replica.edit(rejectOps(allChanges(set), readerOf(replica, doc), () => replica.newId()));
  assert.deepEqual(paragraphsIn(doc.body).map(paragraphText), ['One.', 'Two.', 'Three.', 'Four.', 'Five.']);
  assert.deepEqual(
    paragraphsIn(doc.body).map((p) => p.properties.style),
    [undefined, 'Heading2', undefined, undefined, undefined],
  );
});

test('rejecting one change leaves the others; the change at a position is found, and accepting drops it from the set', async () => {
  const { doc, replica, ids } = await documentOf('Alpha beta gamma.', 'Delta.');
  const old = [para('Alpha gamma.'), para('Delta epsilon.')];
  const set = setOf(replica, changesSince(old, doc.body));
  const added = changeAt(set, { paragraph: ids[0]!, offset: 7 });
  assert.ok(added && 'added' in added);
  const removed = changeAt(set, { paragraph: ids[1]!, offset: set.removed[0]!.at.offset });
  assert.ok(removed && 'removed' in removed);
  assert.equal(changeAt(set, { paragraph: ids[0]!, offset: 0 }), null);
  replica.edit(rejectOps([removed], readerOf(replica, doc), () => replica.newId()));
  assert.deepEqual(paragraphsIn(doc.body).map(paragraphText), ['Alpha beta gamma.', 'Delta epsilon.']);
  const left = withoutChanges(set, [removed]);
  assert.deepEqual(left.removed, []);
  assert.deepEqual(left.added, set.added);
  // Accepting is only dropping it: compared by value, as a set mapped through an edit holds new objects.
  assert.deepEqual(withoutChanges(left, [{ added: { ...added.added } }]), { added: [], removed: [] });
});

test('rejecting new words takes the space that came with them: no two spaces, no space before a full stop', async () => {
  for (const [old, now] of [
    ['Pack the bags.', 'Pack the bags tonight.'],
    ['Pack the bags.', 'Pack the new bags.'],
    ['Pack the bags.', 'Now pack the bags.'],
  ] as const) {
    const { doc, replica } = await documentOf(now);
    const set = setOf(replica, changesSince([para(old)], doc.body));
    replica.edit(rejectOps(allChanges(set), readerOf(replica, doc), () => replica.newId()));
    assert.equal(paragraphText(paragraphsIn(doc.body)[0]!).toLowerCase(), old.toLowerCase());
  }
});
