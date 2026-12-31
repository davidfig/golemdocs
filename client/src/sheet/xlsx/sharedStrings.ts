// Reads xl/sharedStrings.xml as it inflates into the workbook's string pool: string i of the file becomes id i. Each `<si>`
// is plain text (`<t>`) or rich text (runs `<r><rPr/><t/></r>`); the text is the runs' `<t>`s joined, and phonetic hints
// (`<rPh>`) are left out. Run formatting is not kept yet (M1, see docs/spreadsheets.md "Formatting").

import type { StringPool } from '../model/strings.ts';

const LT = 0x3c;
const GT = 0x3e;
const SLASH = 0x2f;
const SPACE = 0x20;
const COLON = 0x3a;

const encoder = new TextEncoder();
const END_TAG = encoder.encode('</');
const COMMENT_END = encoder.encode('-->');
const RPH_END = encoder.encode('rPh>');

export class SharedStringsScanner {
  private carry: Uint8Array | null = null;
  private pieces: number[] = [];

  constructor(private readonly strings: StringPool) {}

  push(piece: Uint8Array): void {
    let buf = piece;
    if (this.carry) {
      buf = new Uint8Array(this.carry.length + piece.length);
      buf.set(this.carry);
      buf.set(piece, this.carry.length);
      this.carry = null;
    }
    const at = this.scan(buf);
    if (at < buf.length) this.carry = buf.slice(at);
  }

  private scan(buf: Uint8Array): number {
    for (let at = 0; ; ) {
      const si = nextString(buf, at);
      if (typeof si === 'number') return si;
      if (si.start === si.stop) this.strings.addEscaped(buf, si.start, si.start);
      else this.item(buf, si.start, si.stop);
      at = si.end;
    }
  }

  /** One string's XML, between `<si>` and `</si>`. */
  private item(buf: Uint8Array, at: number, end: number): void {
    const pieces = this.pieces;
    pieces.length = 0;
    for (;;) {
      const lt = buf.indexOf(LT, at);
      if (lt < 0 || lt >= end) break;
      const { local, stop: name } = tagName(buf, lt + 1);
      const gt = buf.indexOf(GT, lt);
      if (name - local === 1 && buf[local] === 0x74 /* t */) {
        if (buf[gt - 1] === SLASH) {
          at = gt + 1;
          continue;
        }
        const stop = buf.indexOf(LT, gt + 1);
        pieces.push(gt + 1, stop);
        at = stop;
      } else if (name - local === 3 && buf[local] === 0x72 /* r */ && buf[local + 1] === 0x50 /* P */ && buf[local + 2] === 0x68 /* h */) {
        const close = indexOf(buf, RPH_END, gt + 1);
        at = close < 0 || close > end ? end : close + RPH_END.length;
      } else {
        at = gt + 1;
      }
    }
    if (pieces.length === 2) this.strings.addEscaped(buf, pieces[0], pieces[1]);
    else if (pieces.length === 0) this.strings.addEscaped(buf, at, at);
    else this.strings.addEscapedPieces(buf, pieces);
  }
}

/** Where a tag's name (from `at`, after its `<`) starts without its namespace prefix, and where it ends (at the buffer's end, if it runs past it). */
function tagName(buf: Uint8Array, at: number): { local: number; stop: number } {
  let local = at;
  let stop = at;
  for (; stop < buf.length; stop++) {
    const b = buf[stop];
    if (b <= SPACE || b === GT || b === SLASH || b === LT) break;
    if (b === COLON) local = stop + 1;
  }
  return { local, stop };
}

/**
 * The next string of sharedStrings.xml from `at`, in every form XML allows (`<si>`, `<si/>`, with spaces or line breaks in
 * the tag, with a namespace prefix): its tag, what is in it, and its end. A number when it is not all in `buf`: how far there
 * is nothing more to find. Both that read the strings and that write them count them by it, as cells go by the count.
 */
function nextString(buf: Uint8Array, at: number): { lt: number; name: number; start: number; stop: number; end: number } | number {
  for (;;) {
    const lt = buf.indexOf(LT, at);
    if (lt < 0) return buf.length;
    const { local, stop: name } = tagName(buf, lt + 1);
    if (name >= buf.length) return lt;
    if (buf[lt + 1] === 0x21 /* <!-- */ && buf[lt + 2] === 0x2d) {
      const close = indexOf(buf, COMMENT_END, lt + 4);
      if (close < 0) return lt;
      at = close + COMMENT_END.length;
      continue;
    }
    if (name - local !== 2 || buf[local] !== 0x73 /* s */ || buf[local + 1] !== 0x69 /* i */) {
      at = name;
      continue;
    }
    const gt = buf.indexOf(GT, name);
    if (gt < 0) return lt;
    if (buf[gt - 1] === SLASH) return { lt, name, start: gt, stop: gt, end: gt + 1 };
    // Its end tag has the same name, and may have spaces after it.
    for (let from = gt + 1; ; ) {
      const close = indexOf(buf, END_TAG, from);
      if (close < 0) return lt;
      const stop = close + 2 + name - lt - 1;
      if (stop >= buf.length) return lt;
      let same = buf[stop] === GT || buf[stop] <= SPACE;
      for (let i = lt + 1, j = close + 2; same && i < name; i++, j++) same = buf[i] === buf[j];
      if (same) {
        const end = buf.indexOf(GT, stop);
        return end < 0 ? lt : { lt, name, start: gt + 1, stop: close, end: end + 1 };
      }
      from = close + 2;
    }
  }
}

/** The size of the pieces that small ones are joined into: compressing one costs much the same however small it is. */
const PIECE = 65_536;

/** The same bytes in pieces of about `PIECE`; one that is large already goes on as it is. */
async function* joined(pieces: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  let held = new Uint8Array(PIECE);
  let n = 0;
  for await (const piece of pieces) {
    if (n && n + piece.length > PIECE) {
      yield held.subarray(0, n);
      // (Not filled again: whoever has it may not be done with it.)
      held = new Uint8Array(PIECE);
      n = 0;
    }
    if (piece.length * 2 > PIECE && !n) yield piece;
    else {
      held.set(piece, n);
      n += piece.length;
    }
  }
  if (n) yield held.subarray(0, n);
}

/**
 * sharedStrings.xml with only the strings to `keep` (their formatting with them): each other one is empty, in its place.
 * Throws when it does not have `count` strings, or says it has another number of them: what cells name is then not certain.
 */
export function siftStrings(pieces: AsyncIterable<Uint8Array>, count: number, keep: (id: number) => boolean): AsyncGenerator<Uint8Array> {
  return joined(sifted(pieces, count, keep));
}

async function* sifted(pieces: AsyncIterable<Uint8Array>, count: number, keep: (id: number) => boolean): AsyncGenerator<Uint8Array> {
  const decoder = new TextDecoder();
  let id = 0;
  let head = '';
  let carry: Uint8Array | null = null;
  for await (const piece of pieces) {
    let buf = piece;
    if (carry) {
      buf = new Uint8Array(carry.length + piece.length);
      buf.set(carry);
      buf.set(piece, carry.length);
      carry = null;
    }
    // Up to `done` is given on (or left out); `at` is where the next string is looked for.
    let done = 0;
    let at = 0;
    for (;;) {
      const si = nextString(buf, at);
      if (id === 0) head += decoder.decode(buf.subarray(0, typeof si === 'number' ? si : si.lt));
      if (typeof si === 'number') {
        at = si;
        break;
      }
      if (id === 0) {
        const said = /\suniqueCount\s*=\s*["']\s*(\d+)\s*["']/.exec(head);
        if (said && +said[1] !== count) throw new Error('sharedStrings.xml says it has another number of strings');
      }
      if (!keep(id++)) {
        if (si.lt > done) yield buf.subarray(done, si.lt);
        const name = decoder.decode(buf.subarray(si.lt + 1, si.name));
        yield encoder.encode(`<${name}><${name.slice(0, -2)}t/></${name}>`);
        done = si.end;
      }
      at = si.end;
    }
    if (at > done) yield buf.subarray(done, at);
    if (at < buf.length) carry = buf.slice(at);
  }
  if (carry) yield carry;
  if (id !== count) throw new Error('sharedStrings.xml has another number of strings than was read');
}

function indexOf(buf: Uint8Array, needle: Uint8Array, at: number): number {
  for (;;) {
    const i = buf.indexOf(needle[0], at);
    if (i < 0 || i + needle.length > buf.length) return -1;
    let j = 1;
    while (j < needle.length && buf[i + j] === needle[j]) j++;
    if (j === needle.length) return i;
    at = i + 1;
  }
}
