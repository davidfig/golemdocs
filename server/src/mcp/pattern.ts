// The patterns find_text takes: regular expressions matched in one pass over the text. JavaScript's own can take time that doubles with every
// character of a line for some patterns, and here both the pattern and the text may come from anyone; a Worker stuck in one can't be stopped.
// So they are run as a set of states walked together (Thompson's way), whose time is the line's length times the pattern's. What can't be
// done that way (looking ahead or behind, back references) is refused.

/** Steps of the pattern after `{2,50}` and the like are written out. */
const MAX_STEPS = 1_000;
const MAX_REPEAT = 200;
const MAX_DEPTH = 50;

export class PatternError extends Error {
  override name = 'PatternError';
}

type Test = (c: number) => boolean;
/** Answers about characters that a pattern's tests remember, all together. */
const MAX_KNOWN = 50_000;
/** `.`: the same test for all of them. */
const ANY: Test = () => true;
type Node =
  | { kind: 'char'; test: Test }
  | { kind: 'at'; where: 'start' | 'end' | 'edge' | 'inside' }
  | { kind: 'all'; parts: Node[] }
  | { kind: 'any'; parts: Node[] }
  | { kind: 'repeat'; of: Node; least: number; most: number };

/** A step: take a character, go on if the place is right, go on in two places, or done. */
type Step = { op: 'char'; ascii: Uint8Array; test: Test } | { op: 'at'; where: 'start' | 'end' | 'edge' | 'inside' } | { op: 'split'; a: number; b: number } | { op: 'done' };

const letter = /[\p{L}\p{N}\p{M}_]/u;
const isWord = (c: number): boolean => (c < 128 ? (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || c === 95 || (c >= 97 && c <= 122) : c >= 0 && letter.test(String.fromCodePoint(c)));
const isDigit: Test = (c) => c >= 48 && c <= 57;
const isSpace: Test = (c) => /\s/.test(String.fromCodePoint(c));
const not = (test: Test): Test => (c) => !test(c);
const CLASSES: Record<string, Test> = { d: isDigit, D: not(isDigit), w: isWord, W: not(isWord), s: isSpace, S: not(isSpace) };
const CONTROLS: Record<string, number> = { t: 9, r: 13, f: 12, v: 11 };

const folded = (c: number, how: 'toLowerCase' | 'toUpperCase'): number => {
  const text = String.fromCodePoint(c)[how]();
  const code = text.codePointAt(0)!;
  return text.length === (code > 0xffff ? 2 : 1) ? code : c;
};
/** The test whatever the letter's case. */
const anyCase = (test: Test): Test => (c) => test(c) || test(folded(c, 'toLowerCase')) || test(folded(c, 'toUpperCase'));

class Parser {
  private at = 0;
  private depth = 0;
  /** Single tests the sets hold: what working out one character costs. */
  tests = 0;
  private readonly chars: string[];
  constructor(source: string, private readonly fold: (test: Test) => Test) {
    this.chars = [...source];
  }

  parse(): Node {
    const node = this.either();
    if (this.at < this.chars.length) throw new PatternError('there is a ) with no ( before it');
    return node;
  }

  private either(): Node {
    if (++this.depth > MAX_DEPTH) throw new PatternError('it has too many groups inside each other');
    const parts = [this.sequence()];
    while (this.chars[this.at] === '|') {
      this.at++;
      parts.push(this.sequence());
    }
    this.depth--;
    return parts.length === 1 ? parts[0]! : { kind: 'any', parts };
  }

  private sequence(): Node {
    const parts: Node[] = [];
    while (this.at < this.chars.length && this.chars[this.at] !== '|' && this.chars[this.at] !== ')') parts.push(this.repeated(this.one()));
    return { kind: 'all', parts };
  }

  private repeated(of: Node): Node {
    for (;;) {
      const range = this.range();
      if (!range) return of;
      // A lazy one matches the same lines.
      if (this.chars[this.at] === '?') this.at++;
      else if (this.chars[this.at] === '+') throw new PatternError('possessive repeats such as a++ can’t be used');
      if (range[0] > MAX_REPEAT || (range[1] !== Infinity && range[1] > MAX_REPEAT)) throw new PatternError(`something can be repeated at most ${MAX_REPEAT} times in braces`);
      if (range[1] < range[0]) throw new PatternError('the numbers in braces are the wrong way round');
      of = { kind: 'repeat', of, least: range[0], most: range[1] };
    }
  }

  private range(): [number, number] | null {
    const c = this.chars[this.at];
    if (c === '*' || c === '+' || c === '?') {
      this.at++;
      return c === '*' ? [0, Infinity] : c === '+' ? [1, Infinity] : [0, 1];
    }
    if (c !== '{') return null;
    const braces = /^\{(\d{1,6})(,(\d{0,6}))?\}/.exec(this.chars.slice(this.at, this.at + 16).join(''));
    if (!braces) return null;
    this.at += braces[0].length;
    const least = Number(braces[1]);
    return [least, braces[2] === undefined ? least : braces[3] ? Number(braces[3]) : Infinity];
  }

  private one(): Node {
    const c = this.chars[this.at++]!;
    if (c === '(') {
      if (this.chars[this.at] === '?') {
        if (this.chars[this.at + 1] !== ':') throw new PatternError('looking ahead or behind and named groups, (?…), can’t be used');
        this.at += 2;
      }
      const inside = this.either();
      if (this.chars[this.at++] !== ')') throw new PatternError('a ( is never closed');
      return inside;
    }
    if (c === '*' || c === '+' || c === '?') throw new PatternError(`there is nothing before the ${c} to repeat (write \\${c} for the character itself)`);
    if (c === '.') return { kind: 'char', test: ANY };
    if (c === '^') return { kind: 'at', where: 'start' };
    if (c === '$') return { kind: 'at', where: 'end' };
    if (c === '[') return { kind: 'char', test: this.set() };
    if (c === '\\' && (this.chars[this.at] === 'b' || this.chars[this.at] === 'B')) return { kind: 'at', where: this.chars[this.at++] === 'b' ? 'edge' : 'inside' };
    const test = c === '\\' ? this.escaped() : c.codePointAt(0)!;
    return { kind: 'char', test: typeof test === 'number' ? this.fold((x) => x === test) : test };
  }

  private escaped(): Test | number {
    const c = this.chars[this.at++];
    if (c === undefined) throw new PatternError('it ends with a lone \\');
    if (Object.hasOwn(CLASSES, c)) return CLASSES[c]!;
    if (Object.hasOwn(CONTROLS, c)) return CONTROLS[c]!;
    if (c === 'n') throw new PatternError('each line is matched on its own, so \\n is never found');
    if (/[a-z0-9]/i.test(c)) throw new PatternError(`\\${c} can’t be used`);
    return c.codePointAt(0)!;
  }

  private set(): Test {
    const inverted = this.chars[this.at] === '^';
    if (inverted) this.at++;
    const tests: Test[] = [];
    for (let first = true; ; first = false) {
      const c = this.chars[this.at++];
      if (c === undefined) throw new PatternError('a [ is never closed');
      if (c === ']' && !first) break;
      if (c === '[' && /[:.=]/.test(this.chars[this.at] ?? '')) throw new PatternError('sets such as [[:alpha:]] can’t be used (write [a-z] or \\w; for the character itself, \\[)');
      this.tests++;
      const from = c === '\\' ? this.escaped() : c.codePointAt(0)!;
      if (typeof from !== 'number') {
        tests.push(from);
        continue;
      }
      if (this.chars[this.at] !== '-' || this.chars[this.at + 1] === undefined || this.chars[this.at + 1] === ']') {
        tests.push((x) => x === from);
        continue;
      }
      this.at++;
      const next = this.chars[this.at++]!;
      const to = next === '\\' ? this.escaped() : next.codePointAt(0)!;
      if (typeof to !== 'number' || to < from) throw new PatternError('a range in [ ] is the wrong way round');
      tests.push((x) => x >= from && x <= to);
    }
    const inside = this.fold((x) => tests.some((test) => test(x)));
    return inverted ? not(inside) : inside;
  }
}

/** A pattern ready to look for. `cost` counts the work done, and past `most` it stops and is `spent`: a Worker's clock stands still while it computes, so time can't be the limit. */
export class Pattern {
  private readonly steps: Step[] = [];
  private readonly seen: Uint32Array;
  private mark = 0;
  private built = 0;
  cost = 0;
  /** It gave up: what `find` answered since doesn't count. */
  spent = false;
  /** What the tests may cost for a character not seen before. */
  private readonly weight: number;

  constructor(source: string, caseSensitive = false, private readonly most = Infinity) {
    const parser = new Parser(source, caseSensitive ? (test) => test : anyCase);
    const tree = parser.parse();
    this.weight = 4 * (1 + parser.tests);
    this.build(tree);
    this.add({ op: 'done' });
    this.seen = new Uint32Array(this.steps.length);
  }

  private add(step: Step): number {
    if (this.steps.length >= MAX_STEPS) throw new PatternError('it is too long once its repeats are written out');
    return this.steps.push(step) - 1;
  }

  private build(node: Node): void {
    // Empty groups add no step, however often they are repeated.
    if (++this.built > 20 * MAX_STEPS) throw new PatternError('it is too long once its repeats are written out');
    if (node.kind === 'char') {
      this.add(this.charStep(node.test));
    } else if (node.kind === 'at') this.add({ op: 'at', where: node.where });
    else if (node.kind === 'all') for (const part of node.parts) this.build(part);
    else if (node.kind === 'any') {
      // Each but the last: try this one or go on to the next, then jump to the end.
      const jumps: { a: number; b: number }[] = [];
      node.parts.forEach((part, i) => {
        if (i === node.parts.length - 1) return this.build(part);
        const split = this.steps[this.add({ op: 'split', a: this.steps.length + 1, b: 0 })] as { a: number; b: number };
        this.build(part);
        jumps.push(this.steps[this.add({ op: 'split', a: 0, b: 0 })] as { a: number; b: number });
        split.b = this.steps.length;
      });
      for (const jump of jumps) jump.a = jump.b = this.steps.length;
    } else {
      for (let i = 0; i < node.least; i++) this.build(node.of);
      if (node.most === Infinity) {
        const loop = this.add({ op: 'split', a: this.steps.length + 1, b: 0 });
        this.build(node.of);
        this.add({ op: 'split', a: loop, b: loop });
        (this.steps[loop] as { b: number }).b = this.steps.length;
        return;
      }
      const ways: { b: number }[] = [];
      for (let i = node.least; i < node.most; i++) {
        ways.push(this.steps[this.add({ op: 'split', a: this.steps.length + 1, b: 0 })] as { b: number });
        this.build(node.of);
      }
      for (const way of ways) way.b = this.steps.length;
    }
  }

  /** The step for a test, which a repeat has many of: its answers are worked out once for all of them. */
  private readonly charSteps = new Map<Test, Extract<Step, { op: 'char' }>>();
  private readonly known: Map<number, boolean>[] = [];
  private remembered = 0;
  private charStep(test: Test): Step {
    const made = this.charSteps.get(test);
    if (made) return made;
    const ascii = new Uint8Array(128);
    for (let c = 0; c < 128; c++) ascii[c] = test(c) ? 1 : 0;
    const known = new Map<number, boolean>();
    if (test !== ANY) this.known.push(known);
    const step = {
      op: 'char' as const,
      ascii,
      test: test === ANY ? ANY : (c: number) => {
        let answer = known.get(c);
        if (answer === undefined) {
          this.cost += this.weight;
          if (++this.remembered > MAX_KNOWN) {
            for (const each of this.known) each.clear();
            this.remembered = 1;
          }
          known.set(c, (answer = test(c)));
        }
        return answer;
      },
    };
    this.charSteps.set(test, step);
    return step;
  }

  /** Where the first match in the line to be complete ends, or -1. */
  find(line: string): number {
    let now: number[] = [];
    let next: number[] = [];
    const stack: number[] = [];
    let before = -1;
    for (let i = 0; ; ) {
      if (this.cost > this.most) {
        this.spent = true;
        return -1;
      }
      const c = i < line.length ? line.codePointAt(i)! : -1;
      // Every place the states there are, and a match starting here, lead to without taking a character.
      if (++this.mark === 0xffffffff) {
        this.seen.fill(0);
        this.mark = 1;
      }
      const reached: number[] = [];
      // Whether this is the edge of a word, worked out once and only if asked.
      let edge: boolean | null = null;
      const atEdge = (): boolean => {
        if (edge === null) {
          this.cost += 10;
          edge = isWord(before) !== isWord(c);
        }
        return edge;
      };
      for (let n = now.length; n >= 0; n--) {
        stack.push(n === now.length ? 0 : now[n]!);
        while (stack.length) {
          const at = stack.pop()!;
          if (this.seen[at] === this.mark) continue;
          this.seen[at] = this.mark;
          this.cost++;
          const step = this.steps[at]!;
          if (step.op === 'done') return i;
          if (step.op === 'char') reached.push(at);
          else if (step.op === 'split') stack.push(step.b, step.a);
          else if (step.where === 'start' ? i === 0 : step.where === 'end' ? c < 0 : atEdge() === (step.where === 'edge')) stack.push(at + 1);
        }
      }
      this.cost++;
      if (c < 0) return -1;
      next.length = 0;
      for (const at of reached) {
        const step = this.steps[at] as Extract<Step, { op: 'char' }>;
        if (c < 128 ? step.ascii[c] : step.test(c)) next.push(at + 1);
      }
      [now, next] = [next, now];
      before = c;
      i += c > 0xffff ? 2 : 1;
    }
  }
}

/** Whether a name fits a pattern of `*` (anything) and `?` (one character); without either, whether it has those characters in it. Letter case doesn't matter. */
export function nameFits(name: string, glob: string): boolean {
  const fold = (text: string) => text.normalize('NFC').toLowerCase();
  if (!/[*?]/.test(glob)) return fold(name).includes(fold(glob));
  const chars = [...fold(name)];
  const wanted = [...fold(glob)];
  let c = 0;
  let w = 0;
  let star = -1;
  let from = 0;
  while (c < chars.length) {
    if (wanted[w] === '*') {
      star = w++;
      from = c;
    } else if (w < wanted.length && (wanted[w] === '?' || wanted[w] === chars[c])) {
      w++;
      c++;
    } else if (star >= 0) {
      w = star + 1;
      c = ++from;
    } else return false;
  }
  while (wanted[w] === '*') w++;
  return w === wanted.length;
}
