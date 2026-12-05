// The changes shown in an open document (src/changeSet.ts, docs/unread.md): they follow the text through edits, group into sections, and
// a copy of the document can show them all in place.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paragraphsIn, paragraphText, WordDocument, type Paragraph } from '@golemdocs/docx';
import { ADDED_FORMAT, changeSections, changesSince, compareOps, joinChanges, mapChanges, Replica, REMOVED_FORMAT, type ChangeSet } from '../src/index.ts';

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
    removed: found.removed.map((r) => ({ at: { paragraph: replica.id(r.paragraph), offset: r.offset }, text: r.text, ...(r.block && { block: r.block }) })),
  };
}

/** Each run's text with how it is marked: + new, - gone. */
function marked(doc: WordDocument): string[] {
  return paragraphsIn(doc.body).map((p) =>
    p.children
      .map((inline) => {
        if (inline.kind !== 'run') return '';
        const text = inline.content.map((c) => (c.kind === 'text' ? c.text : '')).join('');
        if (inline.properties.strike) return `[-${text}]`;
        if (inline.properties.underline) return `[+${text}]`;
        return text;
      })
      .join(''),
  );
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

test('the copy that shows the changes: new text underlined on green, gone words struck through where they were', async () => {
  const { doc, replica } = await documentOf('The quick red fox jumps over the dog.');
  const set = setOf(replica, changesSince([para('The quick brown fox jumps over the lazy dog.')], doc.body));
  const ops = compareOps(set, (id) => id, { length: (id) => paragraphText(replica.paragraph(id)!).length, properties: (id) => replica.paragraph(id)!.properties }, () => replica.newId());
  replica.edit(ops);
  assert.deepEqual(marked(doc), ['The quick [-brown][+red] fox jumps over the [-lazy]dog.']);
  const runs = paragraphsIn(doc.body)[0]!.children.filter((r) => r.kind === 'run');
  assert.deepEqual(runs.find((r) => r.kind === 'run' && r.properties.strike)!.kind === 'run' && runs.find((r) => r.kind === 'run' && r.properties.strike)!.properties, REMOVED_FORMAT);
  assert.deepEqual(runs.find((r) => r.kind === 'run' && r.properties.underline)!.kind === 'run' && runs.find((r) => r.kind === 'run' && r.properties.underline)!.properties.shading, ADDED_FORMAT.shading);
});

test('the copy puts gone paragraphs back as paragraphs, with their own properties, before and at the end', async () => {
  const { doc, replica } = await documentOf('One.', 'Four.');
  const old = [para('One.'), para('Two.'), para('Three.'), para('Four.'), para('Five.')];
  old[1]!.properties = { style: 'Heading2' };
  const set = setOf(replica, changesSince(old, doc.body));
  replica.edit(compareOps(set, (id) => id, { length: (id) => paragraphText(replica.paragraph(id)!).length, properties: (id) => replica.paragraph(id)!.properties }, () => replica.newId()));
  assert.deepEqual(marked(doc), ['One.', '[-Two.]', '[-Three.]', 'Four.', '[-Five.]']);
  assert.deepEqual(
    paragraphsIn(doc.body).map((p) => p.properties.style),
    [undefined, 'Heading2', undefined, undefined, undefined],
  );
});
