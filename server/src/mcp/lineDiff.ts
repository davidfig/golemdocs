// What changed between two texts, line by line, as `diff -u` shows it: for an AI app to see what was done to a note (tools.ts).

/** Lines added and removed past which the changed part is shown as replaced whole: the work and memory grow with the square of it. */
const MAX_CHANGES = 1_500;
const CONTEXT = 3;

interface Part {
  kind: ' ' | '-' | '+';
  line: string;
}

/** The fewest lines to take out and put in to get from `a` to `b` (Myers), or null when there are too many. */
function shortest(a: readonly string[], b: readonly string[]): Part[] | null {
  const most = Math.min(a.length + b.length, MAX_CHANGES);
  const size = 2 * most + 3;
  const mid = most + 1;
  const far = new Int32Array(size);
  const trail: Int32Array[] = [];
  for (let d = 0; d <= most; d++) {
    trail.push(far.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && far[mid + k - 1]! < far[mid + k + 1]!) ? far[mid + k + 1]! : far[mid + k - 1]! + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++;
      far[mid + k] = x;
      if (x < a.length || x - k < b.length) continue;
      // Back along the way it came.
      const out: Part[] = [];
      let atA = a.length;
      let atB = b.length;
      for (let step = d; step > 0; step--) {
        const was = trail[step]!;
        const get = (diagonal: number) => was[diagonal + step + 1]!;
        const diagonal = atA - atB;
        const down = diagonal === -step || (diagonal !== step && get(diagonal - 1) < get(diagonal + 1));
        const fromA = down ? get(diagonal + 1) : get(diagonal - 1);
        const fromB = fromA - (down ? diagonal + 1 : diagonal - 1);
        const startA = down ? fromA : fromA + 1;
        while (atA > startA) {
          out.push({ kind: ' ', line: a[--atA]! });
          atB--;
        }
        out.push(down ? { kind: '+', line: b[fromB]! } : { kind: '-', line: a[fromA]! });
        atA = fromA;
        atB = fromB;
      }
      while (atA > 0) out.push({ kind: ' ', line: a[--atA]! });
      return out.reverse();
    }
  }
  return null;
}

export interface LineDiff {
  /** The changed lines with a few around them, each part under `@@ -from,count +from,count @@`; empty when nothing changed. */
  text: string;
  added: number;
  removed: number;
}

export function lineDiff(before: string, after: string): LineDiff {
  const a = before.split(/\r\n?|\n/);
  const b = after.split(/\r\n?|\n/);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const oldPart = a.slice(head, a.length - tail);
  const newPart = b.slice(head, b.length - tail);
  const keep = (line: string): Part => ({ kind: ' ', line });
  const middle = shortest(oldPart, newPart) ?? [...oldPart.map((line): Part => ({ kind: '-', line })), ...newPart.map((line): Part => ({ kind: '+', line }))];
  const lead = Math.min(head, CONTEXT);
  const parts = [...a.slice(head - lead, head).map(keep), ...middle, ...a.slice(a.length - tail, a.length - tail + CONTEXT).map(keep)];

  const out: string[] = [];
  let added = 0;
  let removed = 0;
  let lineA = head - lead + 1;
  let lineB = lineA;
  for (let i = 0; i < parts.length; ) {
    // The next change, and on until there are enough lines alike in a row to part them.
    let change = i;
    while (change < parts.length && parts[change]!.kind === ' ') change++;
    if (change === parts.length) break;
    const from = Math.max(i, change - CONTEXT);
    lineA += from - i;
    lineB += from - i;
    let last = change;
    for (let j = change; j < parts.length && j - last <= 2 * CONTEXT; j++) if (parts[j]!.kind !== ' ') last = j;
    const to = Math.min(parts.length, last + CONTEXT + 1);
    const hunk = parts.slice(from, to);
    const plus = hunk.filter((p) => p.kind === '+').length;
    const minus = hunk.filter((p) => p.kind === '-').length;
    out.push(`@@ -${lineA},${hunk.length - plus} +${lineB},${hunk.length - minus} @@`);
    for (const part of hunk) out.push(part.kind + part.line);
    added += plus;
    removed += minus;
    lineA += hunk.length - plus;
    lineB += hunk.length - minus;
    i = to;
  }
  return { text: out.join('\n'), added, removed };
}
