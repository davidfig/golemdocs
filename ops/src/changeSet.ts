// SPDX-License-Identifier: MIT
// The changes being shown in an open document (docs/unread.md, "What changed"): what changed since the person last looked, and what
// changes made outside the app (an agent, the vault, the AI chat) put in while it was open. New text is kept as ranges and gone text as
// passages at the place they were, both by paragraph id, so they move with the text through every later edit (the person's own typing
// included, which is never itself counted as a change) until the person is done with them.
//
// Changes that follow one another in the document, paragraph after paragraph, are one section: the steps of Previous and Next Change.
// `compareOps` plans the edits that make a copy of the document showing every change in place: new text underlined on green, gone text
// put back struck through in red.

import type { ParagraphProperties, RunProperties } from '@golemdocs/docx';
import type { Mapping } from './mapping.ts';
import type { Operation, Pos } from './types.ts';

/** New text: [from, to) of a paragraph. */
export interface AddedRange {
  paragraph: string;
  from: number;
  to: number;
}

/** Gone text, and where it was. */
export interface RemovedPassage {
  at: Pos;
  /** The text; whole paragraphs on lines. */
  text: string;
  /** Whole paragraphs gone: each line's paragraph properties, and whether they were after `at`'s paragraph (else before it). */
  block?: { properties: ParagraphProperties[]; after: boolean };
}

export interface ChangeSet {
  added: AddedRange[];
  removed: RemovedPassage[];
}

/** Changes that follow one another: the paragraphs [first, last] of the document's order, and what is in them. */
export interface ChangeSection {
  first: number;
  last: number;
  /** Where it starts. */
  start: Pos;
  added: AddedRange[];
  removed: RemovedPassage[];
}

/** Two sections are one when no more than this many paragraphs lie between them. */
const SECTION_GAP = 1;

export const emptyChanges = (set: ChangeSet): boolean => !set.added.length && !set.removed.length;

/** The change set after the edits of `mapping`: ranges grow with text typed inside them, not at their ends, and drop once empty. */
export function mapChanges(set: ChangeSet, mapping: Mapping): ChangeSet {
  const added: AddedRange[] = [];
  for (const range of set.added) {
    const from = mapping.map({ paragraph: range.paragraph, offset: range.from }, 1);
    const to = mapping.map({ paragraph: range.paragraph, offset: range.to }, -1);
    // Split in two (Enter typed inside): a range in each paragraph, the first as long as what is not in the second.
    if (from.paragraph !== to.paragraph) {
      const first = range.to - range.from - to.offset;
      if (first > 0) added.push({ paragraph: from.paragraph, from: from.offset, to: from.offset + first });
      if (to.offset > 0) added.push({ paragraph: to.paragraph, from: 0, to: to.offset });
      continue;
    }
    if (to.offset > from.offset) added.push({ paragraph: from.paragraph, from: from.offset, to: to.offset });
  }
  const removed = set.removed.map((passage) => {
    const at = mapping.map(passage.at, passage.block?.after ? -1 : 1);
    return { ...passage, at: { paragraph: at.paragraph, offset: at.offset } };
  });
  return { added: mergeRanges(added), removed };
}

/** Both sets together (a change made outside the app on top of those already shown). */
export function joinChanges(a: ChangeSet, b: ChangeSet): ChangeSet {
  return { added: mergeRanges([...a.added, ...b.added]), removed: [...a.removed, ...b.removed] };
}

/** Ranges of one paragraph that overlap or touch, made one. */
function mergeRanges(list: AddedRange[]): AddedRange[] {
  const sorted = [...list].sort((x, y) => (x.paragraph < y.paragraph ? -1 : x.paragraph > y.paragraph ? 1 : x.from - y.from));
  const out: AddedRange[] = [];
  for (const range of sorted) {
    const last = out[out.length - 1];
    if (last && last.paragraph === range.paragraph && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else out.push({ ...range });
  }
  return out;
}

/**
 * The changes as sections, in document order: `order` gives each paragraph's place in the document (its index in the body's paragraphs).
 * Changes on paragraphs no longer in the document are left out.
 */
export function changeSections(set: ChangeSet, order: (paragraph: string) => number | undefined): ChangeSection[] {
  type Item = { at: number; offset: number; added?: AddedRange; removed?: RemovedPassage };
  const items: Item[] = [];
  for (const added of set.added) {
    const at = order(added.paragraph);
    if (at !== undefined) items.push({ at, offset: added.from, added });
  }
  for (const removed of set.removed) {
    const at = order(removed.at.paragraph);
    if (at !== undefined) items.push({ at, offset: removed.at.offset, removed });
  }
  items.sort((x, y) => x.at - y.at || x.offset - y.offset || (x.removed ? -1 : 0) - (y.removed ? -1 : 0));
  const sections: ChangeSection[] = [];
  for (const item of items) {
    let section = sections[sections.length - 1];
    if (!section || item.at - section.last - 1 > SECTION_GAP) {
      const start = item.added ? { paragraph: item.added.paragraph, offset: item.added.from } : item.removed!.at;
      section = { first: item.at, last: item.at, start, added: [], removed: [] };
      sections.push(section);
    }
    section.last = Math.max(section.last, item.at);
    if (item.added) section.added.push(item.added);
    if (item.removed) section.removed.push(item.removed);
  }
  return sections;
}

/** How new text is shown in the copy made to show the changes: underlined, on pale green (not by colour alone). */
export const ADDED_FORMAT: RunProperties = { underline: { val: 'single' }, shading: { val: 'clear', color: 'auto', fill: 'CDEFD6' } };
/** How gone text is shown there: struck through, in red. */
export const REMOVED_FORMAT: RunProperties = { strike: true, color: { val: 'C0392B' } };

/**
 * The edits that make a copy of the document show `set` in place: new text formatted as `ADDED_FORMAT`, gone text put back where it was
 * as `REMOVED_FORMAT` (whole paragraphs as paragraphs again, with their own properties). `id` gives the copy's id for a paragraph of
 * the document the set is about (null when it has none), `length` and `properties` read a paragraph of the copy, and `newId` makes
 * ids for the paragraphs put back. Apply them in order.
 */
export function compareOps(
  set: ChangeSet,
  id: (paragraph: string) => string | null,
  read: { length: (paragraph: string) => number; properties: (paragraph: string) => ParagraphProperties },
  newId: () => string,
): Operation[] {
  const ops: Operation[] = [];
  // Formatting moves nothing: first, while every offset is still the document's own.
  for (const range of set.added) {
    const paragraph = id(range.paragraph);
    if (paragraph) ops.push({ type: 'formatText', paragraph, from: range.from, to: range.to, format: ADDED_FORMAT });
  }
  // Then the gone text, each paragraph's from its end back, so that what is put in moves nothing still to come. At one place: paragraphs
  // gone after it first, then words, then paragraphs gone before it last (they move the paragraph's text to a new paragraph).
  const rank = (passage: RemovedPassage) => (passage.block ? (passage.block.after ? 0 : 2) : 1);
  const removed = set.removed
    .map((passage) => ({ passage, paragraph: id(passage.at.paragraph) }))
    .filter((x): x is { passage: RemovedPassage; paragraph: string } => x.paragraph !== null)
    .sort((x, y) => (x.paragraph < y.paragraph ? -1 : x.paragraph > y.paragraph ? 1 : y.passage.at.offset - x.passage.at.offset || rank(x.passage) - rank(y.passage)));
  const text = (value: string) => [{ kind: 'run' as const, properties: { ...REMOVED_FORMAT }, attrs: {}, content: [{ kind: 'text' as const, text: value }] }];
  for (const { passage, paragraph } of removed) {
    const lines = passage.text.split('\n');
    const block = passage.block;
    if (!block) {
      // Within a paragraph: the words, where they were (a passage is on one line).
      const offset = Math.min(passage.at.offset, read.length(paragraph));
      if (lines.join(' ')) ops.push({ type: 'insertContent', paragraph, offset, content: text(lines.join(' ')) });
      continue;
    }
    if (block.after) {
      // After the last paragraph: each line a paragraph of its own, added at the end.
      let at = paragraph;
      let end = read.length(paragraph);
      lines.forEach((line, i) => {
        const next = newId();
        ops.push({ type: 'split', paragraph: at, offset: end, id: next, properties: block.properties[i] ?? {} });
        if (line) ops.push({ type: 'insertContent', paragraph: next, offset: 0, content: text(line) });
        at = next;
        end = line.length;
      });
      continue;
    }
    // Before the paragraph: each line put in at its start, then split off, so the paragraph goes on after them as it was.
    const own = read.properties(paragraph);
    let at = paragraph;
    lines.forEach((line, i) => {
      const next = newId();
      if (line) ops.push({ type: 'insertContent', paragraph: at, offset: 0, content: text(line) });
      ops.push({ type: 'split', paragraph: at, offset: line.length, id: next, properties: own });
      ops.push({ type: 'setParagraphProperties', paragraph: at, properties: block.properties[i] ?? {} });
      at = next;
    });
  }
  return ops;
}
