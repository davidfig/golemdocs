// Whether what was changed in a text here is in the text that takes its place, or would be lost with it: what is lost is kept (in Version
// History, or as a conflicted copy) and said. For a document (./merge.ts) and a text file (main.ts, `joinTextRoom`) alike.
//
// Both texts are compared with the one they came from, line by line and, where both changed the same lines, word by word. A change made
// here is in the other text if that has the same words gone, and the new ones in their place (among others, if it was added to). In doubt
// it is not: a version too many is better than an edit gone without a word. That goes for texts that take too long to compare, too: this
// runs on the page, so only so much is done (`WORK`), and what hasn't been answered by then is taken for lost.

import { changedStretches, type Work } from '@golemdocs/ops';

/** [a0, a1) of the old text became [b0, b1) of the new one. */
type Change = readonly [a0: number, a1: number, b0: number, b1: number];
type Lines = readonly string[];

/** How much is done to compare the texts, in steps, all in all: about a fifth of a second's worth. */
export const WORK = 20_000_000;
/** What reading a character's worth of words costs, in steps. */
const PER_CHARACTER = 8;

/** Thrown when there is no work left. */
class TooMuch extends Error {}
function spend(work: Work, steps: number): void {
  if ((work.left -= steps) < 0) throw new TooMuch();
}
function changesOf(old: Lines, now: Lines, work: Work): Change[] {
  spend(work, old.length + now.length);
  const changes = changedStretches(old, now, work);
  spend(work, 0);
  return changes;
}

/** A character of a script written without spaces: a word of its own here. */
const ALONE = '[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}]';
const WORD = new RegExp(`\\n|[^\\S\\n]+|${ALONE}|(?:(?!${ALONE})[\\p{L}\\p{N}\\p{M}_])+|[^]`, 'gu');
/** The words of some lines, the spaces between them, and each mark of punctuation and each line's end on its own. */
function words(lines: Lines, work: Work): string[] {
  let size = lines.length;
  for (const line of lines) size += line.length;
  spend(work, size * PER_CHARACTER);
  return lines.map((line) => `${line}\n`).join('').match(WORD) ?? [];
}

const blank = (word: string): boolean => !word.trim();
const alike = (a: Lines, b: Lines): boolean => a.length === b.length && a.every((line, i) => line === b[i]);

/** Whether everything changed from `base` to `mine` (their lines, or paragraphs) is in `theirs`. True when nothing was. */
export function changesKept(base: Lines, mine: Lines, theirs: Lines, work: Work = { left: WORK }): boolean {
  try {
    return kept(base, mine, theirs, work);
  } catch (e) {
    if (e instanceof TooMuch) return false;
    throw e;
  }
}

/** `changesKept`, for a text that was changed since each of `bases`. */
export function changesKeptSince(bases: readonly Lines[], mine: Lines, theirs: Lines): boolean {
  const work = { left: WORK };
  return bases.every((base) => changesKept(base, mine, theirs, work));
}

/** Whether something was put in from `base` to `mine`, rather than only taken out. (In doubt it was not.) */
export function addsText(base: Lines, mine: Lines): boolean {
  const work = { left: WORK };
  try {
    return changesOf(base, mine, work).some(([a0, a1, b0, b1]) => {
      const now = words(mine.slice(b0, b1), work);
      return changesOf(words(base.slice(a0, a1), work), now, work).some(([, , from, to]) => !now.slice(from, to).every(blank));
    });
  } catch (e) {
    if (e instanceof TooMuch) return false;
    throw e;
  }
}

/** The words of a place in the texts where either side changed something, and what each side did there. */
interface Place {
  base: Lines;
  mine: Lines;
  theirs: Lines;
  here: Change[];
  there: Change[];
}

function kept(base: Lines, mine: Lines, theirs: Lines, work: Work): boolean {
  const here = changesOf(base, mine, work);
  if (!here.length || alike(mine, theirs)) return true;
  const there = changesOf(base, theirs, work);
  if (!there.length) return false;
  const all = stretches(base, mine, here, there, work).map(({ a, b, c, changed }) => {
    const [from, my, their] = [base.slice(...a), mine.slice(...b), theirs.slice(...c)];
    return { from, my, their, changed, same: alike(my, their) };
  });
  const place = ({ from, my, their, same }: (typeof all)[number]): Place => {
    const [b, m, t] = [words(from, work), words(my, work), words(their, work)];
    const here = changesOf(b, m, work);
    return { base: b, mine: m, theirs: t, here, there: same ? here : changesOf(b, t, work) };
  };
  const unlike = all.filter((one) => !one.same).map((one) => ({ one, place: place(one) }));
  if (!unlike.every(({ one, place }) => !one.changed || wordsKept(place, work))) return false;
  if (!unlike.length) return true;
  // What was taken out here may have been moved there, and not taken out: it is gone from its place all the same.
  const gone = [...unlike.map(({ place }) => place), ...all.filter((one) => one.same).map(place)].flatMap(takenOut);
  if (!gone.length) return true;
  // (Where both sides have the same, neither has more of it.)
  const more = (part: Lines, there: readonly Lines[], here: readonly Lines[]) => times(part, there, work) > times(part, here, work);
  const [ours, others] = [unlike.flatMap(({ place: { mine, here } }) => putIn(mine, here)), unlike.flatMap(({ place: { theirs, there } }) => putIn(theirs, there))];
  const [allOurs, allOthers] = [unlike.map(({ place }) => place.mine), unlike.map(({ place }) => place.theirs)];
  return !gone.some((part) => more(part, others, ours) || more(part, allOthers, allOurs));
}

/** What was taken out here with nothing put in its place, without the spaces around it. */
function takenOut({ base, mine, here }: Place): Lines[] {
  return here.flatMap(([a0, a1, b0, b1]) => {
    if (!mine.slice(b0, b1).every(blank)) return [];
    let [from, to] = [a0, a1];
    while (from < to && blank(base[from]!)) from++;
    while (from < to && blank(base[to - 1]!)) to--;
    return from < to ? [base.slice(from, to)] : [];
  });
}

/** The words that changes put in, a run for each. */
const putIn = (now: Lines, changes: readonly Change[]): Lines[] => changes.filter(([, , b0, b1]) => b0 < b1).map(([, , b0, b1]) => now.slice(b0, b1));

/** How often `part` is in `runs`, in one piece. */
function times(part: Lines, runs: readonly Lines[], work: Work): number {
  let n = 0;
  for (const run of runs) for (let at = find(run, 0, run.length, part, work); at >= 0; at = find(run, at + part.length, run.length, part, work)) n++;
  return n;
}

/** Where either side changed `base`, as ranges of the three texts; `changed`: `mine` did. */
function stretches(base: Lines, mine: Lines, here: readonly Change[], there: readonly Change[], work: Work): { a: [number, number]; b: [number, number]; c: [number, number]; changed: boolean }[] {
  // A line put in beside one like it (a blank one, say) may be told apart from it differently on the two sides: all the places it could be count.
  const wide = here.map((change) => {
    const [up, down] = slack(base, mine, change, work);
    return { from: change[0] - up, to: change[1] + down, mine: true };
  });
  const all = [...wide, ...there.map(([a0, a1]) => ({ from: a0, to: a1, mine: false }))].sort((x, y) => x.from - y.from || x.to - y.to);
  const joined: { from: number; to: number; mine: boolean }[] = [];
  for (const one of all) {
    const last = joined[joined.length - 1];
    if (last && one.from <= last.to) {
      last.to = Math.max(last.to, one.to);
      last.mine ||= one.mine;
    } else joined.push({ ...one });
  }
  const inHere = follow(here);
  const inThere = follow(there);
  return joined.map(({ from, to, mine: changed }) => ({ a: [from, to], b: inHere(from, to), c: inThere(from, to), changed }));
}

/** Answers where stretches of the old text, asked for in order and each holding whole changes, are in the new one. */
function follow(changes: readonly Change[]): (from: number, to: number) => [number, number] {
  let next = 0;
  let shift = 0;
  return (from, to) => {
    const move = (until: (change: Change) => boolean) => {
      for (; next < changes.length && until(changes[next]!); next++) shift = changes[next]![3] - changes[next]![1];
    };
    move(([, a1]) => a1 < from);
    const start = from + shift;
    move(([a0]) => a0 <= to);
    return [start, to + shift];
  };
}

/** How far up and down a change that only put something in, or only took something out, could be moved and be the same change. */
function slack(old: Lines, now: Lines, [a0, a1, b0, b1]: Change, work: Work): [up: number, down: number] {
  if (a0 !== a1 && b0 !== b1) return [0, 0];
  const [text, start, end] = a0 === a1 ? [now, b0, b1] : [old, a0, a1];
  let up = 0;
  while (up < a0 && up < b0 && text[start - 1 - up] === text[end - 1 - up]) up++;
  let down = 0;
  while (a1 + down < old.length && b1 + down < now.length && text[start + down] === text[end + down]) down++;
  spend(work, up + down);
  return [up, down];
}

/** `changesKept`, for the words of lines that both sides changed. */
function wordsKept({ base, mine, theirs, here, there }: Place, work: Work): boolean {
  if (alike(mine, theirs)) return true;
  // Told apart in several ways, each in order and with something kept between one change and the next.
  const ways = [there, changedFromStart(base, theirs, work)].flatMap((changes) => [changes, phrases(changes, base)]);
  // How many words that aren't blank there are up to each.
  const [mineTo, theirsTo] = [counted(mine), counted(theirs)];
  return phrases(here, base).every((change) => {
    const [up, down] = slack(base, mine, change, work);
    const [a0, a1, b0, b1] = change;
    for (let by = -up; by <= down; by++) {
      // Words taken out with none put in: nor may the others have put any there, which could be in answer to the words as they were.
      const none = mineTo[b1 + by] === mineTo[b0 + by];
      for (const changes of ways) {
        spend(work, 20);
        const over = lastUpTo(changes, a0 + by);
        if (!over || over[1] < a1 + by) continue;
        const [, , y0, y1] = over;
        if (none && theirsTo[y1] !== theirsTo[y0]) continue;
        spend(work, b1 - b0);
        if (find(theirs, y0, y1, mine.slice(b0 + by, b1 + by), work) >= 0) return true;
      }
    }
    return false;
  });
}

/** The last of some changes (in order) that starts at `at` in the old text, or before. */
function lastUpTo(changes: readonly Change[], at: number): Change | undefined {
  let [low, high] = [0, changes.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (changes[mid]![0] <= at) low = mid + 1;
    else high = mid;
  }
  return changes[low - 1];
}

function counted(text: Lines): Uint32Array {
  const to = new Uint32Array(text.length + 1);
  text.forEach((word, i) => (to[i + 1] = to[i]! + (blank(word) ? 0 : 1)));
  return to;
}

/**
 * The same changes, told apart another way: what is alike is matched from the start on, rather than from both ends first. (Words taken out
 * between two line ends, and the line before them changed: from the end, the line end left is the second, and all before it one change.)
 */
function changedFromStart(old: Lines, now: Lines, work: Work): Change[] {
  // (Compared the other way round, the first of several alike in the old text is the one matched.)
  return changesOf([...now, 'new end'], [...old, 'old end'], work).flatMap(([b0, b1, a0, a1]): Change[] => {
    const change = [a0, Math.min(a1, old.length), b0, Math.min(b1, now.length)] as const;
    return change[0] < change[1] || change[2] < change[3] ? [change] : [];
  });
}

/** Changes with nothing but a space kept between them, as one: new words are matched with old ones by the spaces between them otherwise. */
function phrases(changes: readonly Change[], base: Lines): Change[] {
  const out: Change[] = [];
  for (const change of changes) {
    const last = out[out.length - 1];
    if (last && base.slice(last[1], change[0]).every(blank)) out[out.length - 1] = [last[0], change[1], last[2], change[3]];
    else out.push(change);
  }
  return out;
}

/** Where `part` first is in [from, to) of `text`, in one piece; -1 if it isn't. */
function find(text: Lines, from: number, to: number, part: Lines, work: Work): number {
  for (let at = from; at + part.length <= to; at++) {
    let same = 0;
    while (same < part.length && text[at + same] === part[same]) same++;
    spend(work, same + 1);
    if (same === part.length) return at;
  }
  return -1;
}
