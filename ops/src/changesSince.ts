// SPDX-License-Identifier: MIT
// What changed in a document since the person last looked at it (docs/unread.md, "What changed"): the version they last saw compared with
// the one open now, for showing, not for editing. Unlike `diffDocuments`, which has to rebuild the new document exactly and gives up on
// anything it can't, this only reads the text, so it always has an answer: the text that is new (or changed), as ranges of the open
// document's paragraphs, and the passages that are gone, as text with the place they were (so they can be marked there, and put back
// struck through in a copy made to show the changes, see changeSet.ts).
//
// Paragraphs are matched as wholes by their text (a longest common subsequence, after the common start and end). A stretch of paragraphs
// that changed is paired up, old with new, in order, while each pair shares enough words to be "the same paragraph, edited"; a pair is then
// compared word by word. Whatever is left over is all new, or all gone.

import { paragraphsIn, paragraphText, type Block, type Paragraph, type ParagraphProperties } from '@golemdocs/docx';

/** Text that is new since: positions [from, to) of a paragraph of the open document. */
export interface SinceAdded {
  paragraph: Paragraph;
  from: number;
  to: number;
}

/** Text that is gone, and where it was: before position `offset` of a paragraph of the open document. */
export interface SinceRemoved {
  paragraph: Paragraph;
  offset: number;
  /** The text; a run of whole paragraphs is one passage, its paragraphs on lines. */
  text: string;
  /** Words gone from within a paragraph as they were, with the spaces around them (only when they differ from `text`): what putting them back puts in. */
  raw?: string;
  /**
   * Whole paragraphs gone: each line's paragraph properties (its style, a heading's level). They were before `paragraph` (`offset` is
   * 0), or after it with `after` (they were the document's last; `offset` is its end).
   */
  block?: { properties: ParagraphProperties[]; after: boolean };
}

export interface SinceChanges {
  added: SinceAdded[];
  /** The passages that are gone, in document order. */
  removed: SinceRemoved[];
}

/** A paragraph of the version compared with: its text and its properties (read before the document changed, when it is the open one). */
export interface OldParagraph {
  text: string;
  properties: ParagraphProperties;
}

/** Past this many cells, a stretch is not compared paragraph by paragraph (or a paragraph word by word): it is all new and all gone. */
const MAX_CELLS = 4_000_000;
const MAX_WORD_CELLS = 250_000;
/** All paragraphs compared word by word together: past this, the rest are marked whole (it runs in the layout worker, which others share). */
const MAX_TOTAL_WORD_CELLS = 20_000_000;
/** How much of a paragraph's words two paragraphs must share to count as one paragraph edited. */
const SAME_PARAGRAPH = 0.5;

/** The changes from the document's body as it was (`old`) to as it is (`now`). */
export function changesSince(old: readonly Block[], now: readonly Block[]): SinceChanges {
  return changesFrom(oldParagraphs(old), paragraphsIn(now));
}

/** The paragraphs of a body as `changesFrom` compares them: taken before the body changes, when it is about to. */
export function oldParagraphs(body: readonly Block[]): OldParagraph[] {
  return paragraphsIn(body).map((p) => ({ text: paragraphText(p), properties: p.properties }));
}

/** The changes from paragraphs as they were (`old`) to the paragraphs of the open document (`paragraphs`). */
export function changesFrom(old: readonly OldParagraph[], paragraphs: readonly Paragraph[]): SinceChanges {
  const before = old.map((p) => p.text);
  const after = paragraphs.map(paragraphText);
  const out: SinceChanges = { added: [], removed: [] };
  const budget = { cells: MAX_TOTAL_WORD_CELLS };
  // Where whole paragraphs gone at new paragraph `k` were: at its start, or (gone from the end) after the last one.
  const placeAt = (k: number): { paragraph: Paragraph; offset: number; after: boolean } | null => {
    if (k < paragraphs.length) return { paragraph: paragraphs[k]!, offset: 0, after: false };
    const last = paragraphs[paragraphs.length - 1];
    return last ? { paragraph: last, offset: after[paragraphs.length - 1]!.length, after: true } : null;
  };
  for (const [a0, a1, b0, b1] of changedStretches(before, after))
    stretch(old.slice(a0, a1), paragraphs.slice(b0, b1), after.slice(b0, b1), out, budget, (k) => placeAt(b0 + k));
  return out;
}

/** Changes being shown, by the place of their paragraphs in the document (`SinceChanges` holds the paragraphs themselves). */
export interface PlacedChanges {
  added: { paragraph: number; from: number; to: number }[];
  removed: (Omit<SinceRemoved, 'paragraph'> & { paragraph: number })[];
}

/** An old paragraph still there: where, and the stretches of text kept in it, as [from in the old, from in the new, length]. */
interface KeptParagraph {
  at: number;
  parts: [number, number, number][];
}

/**
 * Changes already shown in the paragraphs `old`, where they are in `paragraphs`, what those became (an outside change put in, or the
 * document opened again): the words kept from each. Words are matched exactly as `changesFrom` matches them, so between them the two
 * leave out no word that came since the first change: each is either one kept, or new. (The edits that make an outside change can't
 * tell this: they replace a paragraph from its first difference to its last, kept words between them included.) The text is compared once,
 * however many `sets` there are: an agent's run of saves leaves one each.
 */
export function carryChanges(old: readonly OldParagraph[], sets: readonly PlacedChanges[], paragraphs: readonly Paragraph[]): SinceChanges[] {
  if (!paragraphs.length || sets.every((set) => !set.added.length && !set.removed.length)) return sets.map(() => ({ added: [], removed: [] }));
  const before = old.map((p) => p.text);
  const after = paragraphs.map(paragraphText);
  const kept = new Map<number, KeptParagraph>();
  const budget = { cells: MAX_TOTAL_WORD_CELLS };
  let i = 0;
  let k = 0;
  const same = (until: number) => {
    for (; i < until; i++, k++) kept.set(i, { at: k, parts: [[0, 0, before[i]!.length]] });
  };
  for (const [a0, a1, b0, b1] of changedStretches(before, after)) {
    same(a0);
    walk(before.slice(a0, a1), after.slice(b0, b1), {
      pair: (x, y) => void kept.set(a0 + x, { at: b0 + y, parts: keptWords(before[a0 + x]!, after[b0 + y]!, budget) }),
      gone: () => {},
      fresh: () => {},
    });
    i = a1;
    k = b1;
  }
  same(before.length);
  return sets.map((set) => carried(set, kept, before, after, paragraphs));
}

/** One set of `carryChanges`: `kept` says where each old paragraph (`before`) is among the new ones (`after`), and what text is kept in it. */
function carried(set: PlacedChanges, kept: ReadonlyMap<number, KeptParagraph>, before: readonly string[], after: readonly string[], paragraphs: readonly Paragraph[]): SinceChanges {
  const out: SinceChanges = { added: [], removed: [] };
  for (const range of set.added) {
    const place = kept.get(range.paragraph);
    if (!place) continue;
    const text = after[place.at]!;
    let last: SinceAdded | null = null;
    for (const [from, to, length] of place.parts) {
      const start = Math.max(range.from, from);
      const end = Math.min(range.to, from + length);
      if (start >= end) continue;
      const at = { paragraph: paragraphs[place.at]!, from: start - from + to, to: end - from + to };
      // Kept words with only spaces between them are one mark, as new ones are; a mark starts and ends at a word.
      if (last && blank(text.slice(last.to, at.from))) last.to = at.to;
      else out.added.push((last = at));
    }
  }
  out.added = out.added.flatMap((a) => {
    const text = paragraphText(a.paragraph).slice(a.from, a.to);
    return blank(text) ? [] : [{ ...a, from: a.from + text.length - text.trimStart().length, to: a.to - text.length + text.trimEnd().length }];
  });

  for (const passage of set.removed) {
    const { paragraph, offset, block, ...rest } = passage;
    const place = kept.get(paragraph);
    if (block) {
      // Whole paragraphs: before the paragraph they were before, or the next one still there; else after the last.
      let next = paragraph;
      while (!block.after && next < before.length && !kept.has(next)) next++;
      const at = block.after ? undefined : kept.get(next)?.at;
      const last = paragraphs.length - 1;
      out.removed.push(
        at !== undefined
          ? { ...rest, paragraph: paragraphs[at]!, offset: 0, block: { ...block, after: false } }
          : { ...rest, paragraph: paragraphs[last]!, offset: after[last]!.length, block: { ...block, after: true } },
      );
      continue;
    }
    // Words from within a paragraph that went altogether went with it: it is shown gone, as it was.
    if (!place) continue;
    // Before the word they were before (or within it), else at the end.
    const part = place.parts.find(([from, , length]) => offset < from + length);
    out.removed.push({ ...rest, paragraph: paragraphs[place.at]!, offset: part ? part[1] + Math.max(0, offset - part[0]) : after[place.at]!.length });
  }
  return out;
}

/** How much more may be done to compare two texts, in steps (a cell of a table, a word looked at). Below 0: it was not enough. */
export interface Work {
  left: number;
}

/**
 * The stretches [a0, a1) of `a` and [b0, b1) of `b` that don't match, in order: what lies between the matched paragraphs (or lines, or words). With
 * `work`, no more is done than it allows: once it has run out (`left` is below 0) the answer is too rough to go by.
 */
export function changedStretches(a: readonly string[], b: readonly string[], work?: Work): [number, number, number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (start === endA && start === endB) return [];
  const pairs = anchored(a.slice(start, endA), b.slice(start, endB), work);
  const out: [number, number, number, number][] = [];
  let i = start;
  let j = start;
  for (const [x, y] of [...pairs.map(([x, y]) => [x + start, y + start] as const), [endA, endB] as const]) {
    if (x > i || y > j) out.push([i, x, j, y]);
    i = x + 1;
    j = y + 1;
  }
  return out;
}

/**
 * Matched paragraphs, in order. Small enough, a longest common subsequence; too long for that, the paragraphs found once on each side
 * (and in the same order) are matched first, and what lies between them is matched the same way: a long book with a few changes is still
 * compared paragraph by paragraph.
 */
function anchored(a: readonly string[], b: readonly string[], work?: Work, depth = 0): [number, number][] {
  if (!a.length || !b.length || (work && work.left < 0)) return [];
  const small = a.length * b.length <= MAX_CELLS;
  // (Nothing to go by is as good as no work left; looking every line up costs several steps a line.)
  if (work && (work.left -= small ? a.length * b.length : depth > 8 ? Infinity : 5 * (a.length + b.length)) < 0) return [];
  if (small) return matches(a, b);
  if (depth > 8) return [];
  const count = (list: readonly string[]) => {
    const seen = new Map<string, number>();
    list.forEach((text, i) => seen.set(text, seen.has(text) ? -1 : i));
    return seen;
  };
  const inA = count(a);
  const inB = count(b);
  const unique: [number, number][] = [];
  for (const [text, i] of inA) {
    const j = inB.get(text);
    if (i >= 0 && j !== undefined && j >= 0) unique.push([i, j]);
  }
  unique.sort((x, y) => x[0] - y[0]);
  const anchors = increasing(unique);
  if (!anchors.length) {
    if (work) work.left = -1;
    return [];
  }
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...anchors, [a.length, b.length] as [number, number]]) {
    for (const [p, q] of anchored(a.slice(i, x), b.slice(j, y), work, depth + 1)) out.push([p + i, q + j]);
    if (x < a.length) out.push([x, y]);
    i = x + 1;
    j = y + 1;
  }
  return out;
}

/** The longest run of pairs, sorted by their first, whose seconds go up too (patience sorting). */
function increasing(pairs: readonly [number, number][]): [number, number][] {
  const tails: number[] = [];
  const back: number[] = new Array(pairs.length).fill(-1);
  pairs.forEach(([, y], k) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairs[tails[mid]!]![1] < y) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) back[k] = tails[lo - 1]!;
    tails[lo] = k;
  });
  const out: [number, number][] = [];
  for (let k = tails.length ? tails[tails.length - 1]! : -1; k >= 0; k = back[k]!) out.push(pairs[k]!);
  return out.reverse();
}

/** The pairs (i, j) with a[i] === b[j] of a longest common subsequence, in order. */
function matches<T>(a: readonly T[], b: readonly T[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const table = new Uint32Array((n + 1) * (m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      table[i * (m + 1) + j] = a[i] === b[j] ? table[(i + 1) * (m + 1) + j + 1]! + 1 : Math.max(table[(i + 1) * (m + 1) + j]!, table[i * (m + 1) + j + 1]!);
  const out: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push([i, j]);
      i++;
      j++;
    } else if (table[(i + 1) * (m + 1) + j]! >= table[i * (m + 1) + j + 1]!) i++;
    else j++;
  }
  return out;
}

/** Words, the spaces between them, and each mark of punctuation on its own (so "bags." and "bags tonight." share "bags" and "."). */
const words = (text: string): string[] => text.match(/\s+|[\p{L}\p{N}\p{M}_'’-]+|[^\s\p{L}\p{N}\p{M}_'’-]/gu) ?? [];
const blank = (text: string) => !text.replace(/￼/g, '').trim();
/** Removed text as it reads: an object (a picture, a drawing) in it is a space. */
const shown = (text: string) => text.replace(/￼/g, ' ').replace(/ {2,}/g, ' ').trim();

/** The words that say what a paragraph is about: those of four letters or more (all its words, if it has none so long). */
function telling(text: string): string[] {
  const all = words(text).filter((w) => /[\p{L}\p{N}]/u.test(w)).map((w) => w.toLowerCase());
  const long = all.filter((w) => [...w].length >= 4);
  return long.length ? long : all;
}

/** How much of the shorter paragraph's telling words the two share. */
function overlap(a: string, b: string): number {
  const wa = telling(a);
  const wb = telling(b);
  const left = new Map<string, number>();
  for (const w of wb) left.set(w, (left.get(w) ?? 0) + 1);
  let shared = 0;
  for (const w of wa) {
    const n = left.get(w) ?? 0;
    if (n > 0) {
      shared++;
      left.set(w, n - 1);
    }
  }
  const shorter = Math.min(wa.length, wb.length);
  return shorter ? shared / shorter : 0;
}

/** One stretch of old paragraphs replaced by new ones. */
function stretch(
  old: readonly OldParagraph[],
  paragraphs: readonly Paragraph[],
  now: readonly string[],
  out: SinceChanges,
  budget: { cells: number },
  placeAt: (k: number) => { paragraph: Paragraph; offset: number; after: boolean } | null,
): void {
  let gone: OldParagraph[] = [];
  // The paragraphs gone so far, as one passage where new paragraph `k` (of this stretch) is.
  const flush = (k: number) => {
    const kept = gone.filter((p) => !blank(p.text));
    gone = [];
    const place = kept.length ? placeAt(k) : null;
    if (!place) return;
    out.removed.push({
      paragraph: place.paragraph,
      offset: place.offset,
      text: kept.map((p) => shown(p.text)).join('\n'),
      block: { properties: kept.map((p) => p.properties), after: place.after },
    });
  };
  const added = (k: number) => {
    if (!blank(now[k]!)) out.added.push({ paragraph: paragraphs[k]!, from: 0, to: now[k]!.length });
  };
  walk(old.map((p) => p.text), now, {
    pair(i, k) {
      flush(k);
      edited(old[i]!.text, paragraphs[k]!, now[k]!, out, budget);
    },
    gone: (i) => void gone.push(old[i]!),
    fresh(k) {
      // Gone before what is new in its place: shown before it, as a change reads (and as Word shows one).
      flush(k);
      added(k);
    },
  });
  flush(now.length);
}

/** Goes through a stretch of old paragraphs replaced by new ones, in order: each pair that is one paragraph edited, and what is left over on either side. */
function walk(old: readonly string[], now: readonly string[], on: { pair(i: number, k: number): void; gone(i: number): void; fresh(k: number): void }): void {
  let i = 0;
  let k = 0;
  while (i < old.length || k < now.length) {
    if (i < old.length && k < now.length && overlap(old[i]!, now[k]!) >= SAME_PARAGRAPH) on.pair(i++, k++);
    else if (i < old.length && (k >= now.length || old.length - i >= now.length - k)) on.gone(i++);
    else on.fresh(k++);
  }
}

/** Words gone from within a paragraph, before `offset`: `lost` as it was, spaces and all. */
function removedWords(paragraph: Paragraph, offset: number, lost: string): SinceRemoved {
  const text = shown(lost);
  const raw = lost.replace(/￼/g, '');
  return { paragraph, offset, text, ...(raw !== text && { raw }) };
}

/** The words of a paragraph kept in it as edited, as `edited` matches them: [from in the old text, from in the new, length]; next to each other on both sides, one. */
function keptWords(old: string, now: string, budget: { cells: number }): [number, number, number][] {
  const a = words(old);
  const b = words(now);
  budget.cells -= a.length * b.length;
  if (a.length * b.length > MAX_WORD_CELLS || budget.cells < 0) return [];
  const starts = (list: readonly string[]) => {
    let at = 0;
    return list.map((w) => (at += w.length) - w.length);
  };
  const inOld = starts(a);
  const inNow = starts(b);
  const out: [number, number, number][] = [];
  for (const [x, y] of matches(a, b)) {
    const last = out[out.length - 1];
    if (last && last[0] + last[2] === inOld[x] && last[1] + last[2] === inNow[y]) last[2] += a[x]!.length;
    else out.push([inOld[x]!, inNow[y]!, a[x]!.length]);
  }
  return out;
}

/** One paragraph edited: its new words, and what of it is gone. */
function edited(old: string, paragraph: Paragraph, now: string, out: SinceChanges, budget: { cells: number }): void {
  const a = words(old);
  const b = words(now);
  const cells = a.length * b.length;
  budget.cells -= cells;
  if (cells > MAX_WORD_CELLS || budget.cells < 0) {
    out.added.push({ paragraph, from: 0, to: now.length });
    if (!blank(old)) out.removed.push(removedWords(paragraph, 0, old));
    return;
  }
  const pairs = matches(a, b);
  let i = 0;
  let j = 0;
  let at = 0; // where b[j] starts in `now`
  const offsets: number[] = [];
  for (const w of b) {
    offsets.push(at);
    at += w.length;
  }
  offsets.push(at);
  for (const [x, y] of [...pairs, [a.length, b.length] as [number, number]]) {
    // Gone: a[i..x); new: b[j..y). A gap of only spaces on either side is no change worth showing.
    const lost = a.slice(i, x).join('');
    const from = offsets[j]!;
    if (!blank(lost)) out.removed.push(removedWords(paragraph, from, lost));
    const to = offsets[y]!;
    if (!blank(now.slice(from, to))) {
      // Trimmed to the words: the spaces around new words aren't new text.
      const text = now.slice(from, to);
      const lead = text.length - text.trimStart().length;
      const trail = text.length - text.trimEnd().length;
      const last = out.added[out.added.length - 1];
      // Joined to the range before when only spaces lie between (a run of new words is one mark).
      if (last && last.paragraph === paragraph && blank(now.slice(last.to, from + lead))) last.to = to - trail;
      else out.added.push({ paragraph, from: from + lead, to: to - trail });
    }
    i = x + 1;
    j = y + 1;
  }
}
