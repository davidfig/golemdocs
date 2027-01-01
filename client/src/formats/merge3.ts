// What two sequences (the lines or the words of a text) share, and a third one's changes put into them. Used where a Markdown file's own
// spelling is kept (markdownKept.ts) and where two copies of it are merged (merge.ts).

/** Changed items looked at together. Past that many, what was found is taken and the search goes on from there: near enough the best match, in time and memory that stay small. */
const AT_ONCE = 1000;
/** How often it goes on; what is left then counts as changed. */
const MAX_ROUNDS = 40;

/** For each item of `a`, the item of `b` it is matched with in a longest common subsequence (Myers), or -1. */
export function matched(a: readonly string[], b: readonly string[]): Int32Array {
  const out = new Int32Array(a.length).fill(-1);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) out[head] = head++;
  let [n, m] = [a.length, b.length];
  while (n > head && m > head && a[n - 1] === b[m - 1]) out[--n] = --m;
  // Numbers compare faster than words.
  const ids = new Map<string, number>();
  const id = (s: string): number => ids.get(s) ?? (ids.set(s, ids.size), ids.size - 1);
  const [x, y] = [Int32Array.from(a.slice(head, n), id), Int32Array.from(b.slice(head, m), id)];
  let [fromX, fromY] = [0, 0];
  for (let round = 0; round < MAX_ROUNDS && fromX < x.length && fromY < y.length; round++) {
    const [atX, atY] = [fromX, fromY];
    const [toX, toY] = stretch(x.subarray(atX), y.subarray(atY), (i, j) => (out[head + atX + i] = head + atY + j));
    fromX += toX;
    fromY += toY;
  }
  return out;
}

/** Matches the start of two sequences, up to `AT_ONCE` changes, and gives how far it came in each. */
function stretch(x: Int32Array, y: Int32Array, pair: (i: number, j: number) => void): [number, number] {
  // `reach[k + d]` is how far along `x` the furthest path with d changes gets on diagonal k.
  const steps: Int32Array[] = [];
  let last = new Int32Array([0]);
  let [endX, endY] = [0, 0];
  for (let d = 0; d <= AT_ONCE; d++) {
    const reach = new Int32Array(2 * d + 1);
    [endX, endY] = [0, 0];
    for (let k = -d; k <= d; k += 2) {
      let i = 0;
      if (d) {
        const down = k < d ? last[k + 1 + d - 1]! : -1;
        const right = k > -d ? last[k - 1 + d - 1]! : -1;
        i = k === -d || (k !== d && right < down) ? down : right + 1;
      }
      let j = i - k;
      while (i < x.length && j >= 0 && j < y.length && x[i] === y[j]) {
        i++;
        j++;
      }
      reach[k + d] = i;
      if (i <= x.length && j <= y.length && i + j > endX + endY) [endX, endY] = [i, j];
      if (i >= x.length && j >= y.length) break;
    }
    steps.push(reach);
    last = reach;
    if (endX === x.length && endY === y.length) break;
  }
  trace(steps, endX, endY, pair);
  return [endX, endY];
}

/** Goes back along the path found, naming each matched pair. */
function trace(steps: readonly Int32Array[], n: number, m: number, pair: (i: number, j: number) => void): void {
  let [i, j] = [n, m];
  for (let d = steps.length - 1; d >= 0; d--) {
    const k = i - j;
    let fromI = 0;
    let fromJ = 0;
    if (d) {
      const last = steps[d - 1]!;
      const down = k < d ? last[k + 1 + d - 1]! : -1;
      const right = k > -d ? last[k - 1 + d - 1]! : -1;
      const goesDown = k === -d || (k !== d && right < down);
      fromI = goesDown ? down : right;
      fromJ = fromI - (goesDown ? k + 1 : k - 1);
      const startI = goesDown ? fromI : fromI + 1;
      while (i > startI) pair(--i, --j);
    } else while (i > 0 && j > 0) pair(--i, --j);
    [i, j] = [fromI, fromJ];
  }
}

interface Change {
  from: number;
  to: number;
  put: string[];
}

function changes(base: readonly string[], now: readonly string[]): Change[] {
  const at = matched(base, now);
  const out: Change[] = [];
  let [i, j] = [0, 0];
  while (i < base.length || j < now.length) {
    if (i < base.length && at[i] === j) {
      i++;
      j++;
      continue;
    }
    const from = i;
    while (i < base.length && at[i] === -1) i++;
    const to = i < base.length ? at[i]! : now.length;
    out.push({ from, to: i, put: now.slice(j, to) });
    j = to;
  }
  return out;
}

/**
 * `two` with what `one` changed in `base` as well. Where both changed the same items, `two` stands. `apart` leaves out the changes of `one`
 * that touch one of `two`'s, too.
 */
export function merge3(base: readonly string[], one: readonly string[], two: readonly string[], apart = false): string[] {
  const ours = changes(base, two);
  const meets = (a: Change): boolean => {
    for (const b of ours) {
      if (b.from > a.to) break;
      if (apart ? b.to >= a.from : (b.to > a.from && b.from < a.to) || (b.from === a.from && b.to === a.to)) return true;
    }
    return false;
  };
  const all = [...changes(base, one).filter((change) => !meets(change)), ...ours].sort((a, b) => a.from - b.from || a.to - b.to);
  const out: string[] = [];
  let at = 0;
  for (const change of all) {
    for (; at < change.from; at++) out.push(base[at]!);
    for (const item of change.put) out.push(item);
    at = change.to;
  }
  for (; at < base.length; at++) out.push(base[at]!);
  return out;
}
