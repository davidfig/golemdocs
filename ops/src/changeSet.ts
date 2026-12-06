// SPDX-License-Identifier: MIT
// The changes being shown in an open document (docs/unread.md, "What changed"): what changed since the person last looked, and what
// changes made outside the app (an agent, the vault, the AI chat) put in while it was open. New text is kept as ranges and gone text as
// passages at the place they were, both by paragraph id, so they move with the text through every later edit (the person's own typing
// included, which is never itself counted as a change) until the person is done with them.
//
// Changes that follow one another in the document, paragraph after paragraph, are one section: the steps of Previous and Next Change.
// A change can be accepted (it leaves the set) or rejected (docs/track-changes.md): `rejectOps` plans the edits that undo it, new text
// deleted and gone text put back where it was.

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
  /** Words gone from within a paragraph as they were, spaces and all, when they differ from `text`: what rejecting puts back. */
  raw?: string;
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

/** How removed text is shown where it was (docs/track-changes.md): struck through (not by colour alone), in red. */
export const REMOVED_FORMAT: RunProperties = { strike: true, color: { val: 'C0392B' } };

/** One change of a set: new text, or removed text. */
export type Change = { added: AddedRange } | { removed: RemovedPassage };

/**
 * The change at a position: new text whose range holds it (its ends included), else removed text shown at it. Removed text first when
 * both are there: it is drawn at the position, the new text only beside it.
 */
export function changeAt(set: ChangeSet, at: Pos): Change | null {
  const removed = set.removed.find((r) => r.at.paragraph === at.paragraph && r.at.offset === at.offset);
  if (removed) return { removed };
  const added = set.added.find((a) => a.paragraph === at.paragraph && a.from <= at.offset && at.offset <= a.to);
  return added ? { added } : null;
}

/** The set without `changes` (compared by value: a set mapped through an edit holds new objects). */
export function withoutChanges(set: ChangeSet, changes: readonly Change[]): ChangeSet {
  const sameAdded = (a: AddedRange, b: AddedRange) => a.paragraph === b.paragraph && a.from === b.from && a.to === b.to;
  const sameRemoved = (a: RemovedPassage, b: RemovedPassage) => a.at.paragraph === b.at.paragraph && a.at.offset === b.at.offset && a.text === b.text;
  return {
    added: set.added.filter((a) => !changes.some((c) => 'added' in c && sameAdded(c.added, a))),
    removed: set.removed.filter((r) => !changes.some((c) => 'removed' in c && sameRemoved(c.removed, r))),
  };
}

/** What `rejectOps` reads of the document. */
export interface ChangeReader {
  length(paragraph: string): number;
  /** The paragraph's text, by model offset (an object one character). */
  text(paragraph: string): string;
  properties(paragraph: string): ParagraphProperties;
  /** The formatting of the text at an offset, for removed text put back there. */
  runProperties(paragraph: string, offset: number): RunProperties;
  /** The paragraph before this one in its container (a table cell's paragraphs, the body's), or null for the first. */
  before(paragraph: string): string | null;
  /** The paragraph's place in the document, for ordering. */
  order(paragraph: string): number;
}

/**
 * The edits that undo `changes` (docs/track-changes.md): new text deleted (a paragraph that is all new, with no removed text in it,
 * goes with it when a paragraph comes before it), removed text put back where it was in the formatting of the text there (whole
 * paragraphs as paragraphs, with their own properties). Apply them in order, as one edit.
 */
export function rejectOps(changes: readonly Change[], read: ChangeReader, newId: () => string): Operation[] {
  type Item = { paragraph: string; offset: number; rank: number; change: Change };
  // At one place, the later edits first, so that none moves one still to come: paragraphs removed after it, then new text (deleted
  // before anything is put in at its start), then words, then paragraphs removed before it (they move the paragraph's text on).
  const items: Item[] = changes.map((change) =>
    'added' in change
      ? { paragraph: change.added.paragraph, offset: change.added.from, rank: 1, change }
      : { paragraph: change.removed.at.paragraph, offset: change.removed.at.offset, rank: change.removed.block ? (change.removed.block.after ? 0 : 3) : 2, change },
  );
  // Paragraphs from the end of the document back: merging an all-new paragraph into the one before it then leaves that one's edits to come.
  items.sort((x, y) => read.order(y.paragraph) - read.order(x.paragraph) || y.offset - x.offset || x.rank - y.rank);
  const withRemoved = new Set(items.filter((i) => 'removed' in i.change).map((i) => i.paragraph));
  // Where removed text is put back: new text beside it replaced it, and the spaces around stay for it.
  const putBackAt = new Set(items.filter((i) => 'removed' in i.change && !(i.change as { removed: RemovedPassage }).removed.block).map((i) => `${i.paragraph}:${i.offset}`));
  const ops: Operation[] = [];
  for (const { change } of items) {
    if ('added' in change) {
      const { paragraph } = change.added;
      const length = read.length(paragraph);
      const end = Math.min(change.added.to, length);
      const replaced = putBackAt.has(`${paragraph}:${change.added.from}`) || putBackAt.has(`${paragraph}:${end}`);
      const [from, to] = replaced ? [change.added.from, end] : withSpace(read.text(paragraph), change.added.from, end);
      ops.push({ type: 'delete', paragraph, from, to });
      const previous = from === 0 && to >= length && !withRemoved.has(paragraph) ? read.before(paragraph) : null;
      if (previous) ops.push({ type: 'merge', paragraph: previous, next: paragraph });
      continue;
    }
    ops.push(...putBackOps(change.removed, change.removed.at.paragraph, read, newId, (offset) => read.runProperties(change.removed.at.paragraph, offset)));
  }
  return ops;
}

/**
 * New words with the space that came with them: new text is kept trimmed to its words, so taking it out alone would leave two spaces,
 * or a space before a full stop. The space before goes when a space or punctuation follows; else the one after, at a start.
 */
function withSpace(text: string, from: number, to: number): [number, number] {
  const before = text[from - 1];
  const after = text[to];
  if (before === ' ' && (after === undefined || after === ' ' || /[.,;:!?)\]}»”’]/.test(after))) return [from - 1, to];
  if (after === ' ' && (before === undefined || before === ' ' || /[(\[{«“‘]/.test(before))) return [from, to + 1];
  return [from, to];
}

/** The edits that put a removed passage back where it was, in paragraph `paragraph`, formatted as `format` gives for an offset there. */
function putBackOps(
  passage: RemovedPassage,
  paragraph: string,
  read: Pick<ChangeReader, 'length' | 'properties'>,
  newId: () => string,
  format: (offset: number) => RunProperties,
): Operation[] {
  const ops: Operation[] = [];
  const text = (value: string, properties: RunProperties) => [{ kind: 'run' as const, properties: { ...properties }, attrs: {}, content: [{ kind: 'text' as const, text: value }] }];
  const lines = passage.text.split('\n');
  const block = passage.block;
  if (!block) {
    // Within a paragraph: the words, where they were (a passage is on one line).
    const offset = Math.min(passage.at.offset, read.length(paragraph));
    const words = passage.raw ?? lines.join(' ');
    if (words) ops.push({ type: 'insertContent', paragraph, offset, content: text(words, format(offset)) });
    return ops;
  }
  if (block.after) {
    // After the last paragraph: each line a paragraph of its own, added at the end.
    const properties = format(read.length(paragraph));
    let at = paragraph;
    let end = read.length(paragraph);
    lines.forEach((line, i) => {
      const next = newId();
      ops.push({ type: 'split', paragraph: at, offset: end, id: next, properties: block.properties[i] ?? {} });
      if (line) ops.push({ type: 'insertContent', paragraph: next, offset: 0, content: text(line, properties) });
      at = next;
      end = line.length;
    });
    return ops;
  }
  // Before the paragraph: each line put in at its start, then split off, so the paragraph goes on after them as it was.
  const properties = format(0);
  const own = read.properties(paragraph);
  let at = paragraph;
  lines.forEach((line, i) => {
    const next = newId();
    if (line) ops.push({ type: 'insertContent', paragraph: at, offset: 0, content: text(line, properties) });
    ops.push({ type: 'split', paragraph: at, offset: line.length, id: next, properties: own });
    ops.push({ type: 'setParagraphProperties', paragraph: at, properties: block.properties[i] ?? {} });
    at = next;
  });
  return ops;
}
