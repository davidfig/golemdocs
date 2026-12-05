// SPDX-License-Identifier: MIT
// What changed in a document since the person last looked at it (docs/unread.md, "What changed"): the version they last saw compared with
// the one open now, for showing, not for editing. Unlike `diffDocuments`, which has to rebuild the new document exactly and gives up on
// anything it can't, this only reads the text, so it always has an answer: the text that is new (or changed), as ranges of the open
// document's paragraphs, and the passages that are gone, as text.
//
// Paragraphs are matched as wholes by their text (a longest common subsequence, after the common start and end). A stretch of paragraphs
// that changed is paired up, old with new, in order, while each pair shares enough words to be "the same paragraph, edited"; a pair is then
// compared word by word. Whatever is left over is all new, or all gone.

import { paragraphsIn, paragraphText, type Block, type Paragraph } from '@golemdocs/docx';

/** Text that is new since: positions [from, to) of a paragraph of the open document. */
export interface SinceAdded {
  paragraph: Paragraph;
  from: number;
  to: number;
}

export interface SinceChanges {
  added: SinceAdded[];
  /** The text of each passage that is gone, in document order; a run of whole paragraphs is one passage, its paragraphs on lines. */
  removed: string[];
}

/** Past this many cells, a stretch is not compared paragraph by paragraph (or a paragraph word by word): it is all new and all gone. */
const MAX_CELLS = 4_000_000;
const MAX_WORD_CELLS = 250_000;
/** How much of a paragraph's words two paragraphs must share to count as one paragraph edited. */
const SAME_PARAGRAPH = 0.5;

/** The changes from the document's body as it was (`old`) to as it is (`now`). */
export function changesSince(old: readonly Block[], now: readonly Block[]): SinceChanges {
  const before = paragraphsIn(old).map(paragraphText);
  const paragraphs = paragraphsIn(now);
  const after = paragraphs.map(paragraphText);
  const out: SinceChanges = { added: [], removed: [] };
  for (const [a0, a1, b0, b1] of changedStretches(before, after)) stretch(before.slice(a0, a1), paragraphs.slice(b0, b1), after.slice(b0, b1), out);
  return out;
}

/** The stretches [a0, a1) of `a` and [b0, b1) of `b` that don't match, in order: what lies between the matched paragraphs. */
function changedStretches(a: readonly string[], b: readonly string[]): [number, number, number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (start === endA && start === endB) return [];
  const pairs = (endA - start) * (endB - start) <= MAX_CELLS ? matches(a.slice(start, endA), b.slice(start, endB)) : [];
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
function stretch(old: readonly string[], paragraphs: readonly Paragraph[], now: readonly string[], out: SinceChanges): void {
  let gone: string[] = [];
  const flush = () => {
    const text = gone.filter((t) => !blank(t)).join('\n');
    if (text) out.removed.push(text);
    gone = [];
  };
  const added = (k: number) => {
    if (!blank(now[k]!)) out.added.push({ paragraph: paragraphs[k]!, from: 0, to: now[k]!.length });
  };
  let i = 0;
  let k = 0;
  while (i < old.length || k < now.length) {
    if (i < old.length && k < now.length && overlap(old[i]!, now[k]!) >= SAME_PARAGRAPH) {
      flush();
      edited(old[i]!, paragraphs[k]!, now[k]!, out);
      i++;
      k++;
    } else if (i < old.length && (k >= now.length || old.length - i >= now.length - k)) gone.push(old[i++]!);
    else added(k++);
  }
  flush();
}

/** One paragraph edited: its new words, and what of it is gone. */
function edited(old: string, paragraph: Paragraph, now: string, out: SinceChanges): void {
  const a = words(old);
  const b = words(now);
  if (a.length * b.length > MAX_WORD_CELLS) {
    out.added.push({ paragraph, from: 0, to: now.length });
    if (!blank(old)) out.removed.push(old);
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
    if (!blank(lost)) out.removed.push(lost.trim());
    const from = offsets[j]!;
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
