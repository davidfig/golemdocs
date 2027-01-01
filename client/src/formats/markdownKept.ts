// A Markdown file written again as its author wrote it. The document can't hold all of how a file is spelled: a code block's language, a line
// break alone, an HTML comment, `*` for a list's `-`. So the file's own text is kept beside the document (`Extensions.mdSource`), and when
// the document is written as Markdown:
//  - the text is read once more, and what the writer makes of it (its *plain* form) is compared with what it makes of the document now;
//  - a part (a paragraph, a list, a code block...) whose plain form is unchanged, moved or copied comes out as the file had it;
//  - in a part that was changed, the change is put into the file's own words: both are changes to the same plain form (merge3.ts);
//  - the result counts only if it reads back as the very document the plain form would. Otherwise less of the file is kept, down to none:
//    what the document says always comes before how it was spelled.

import { matched, merge3 } from './merge3.ts';

/** A stretch of a Markdown text that is written as a whole: its lines (`to` is the one after the last) and its plain form. */
export interface MarkdownPart {
  from: number;
  to: number;
  plain: string;
}

/** A Markdown text as the writer would write it, and which lines each part of that is from. */
export interface MarkdownRead {
  plain: string;
  parts: MarkdownPart[];
  /** Lines nothing is shown for, which the rest may need: link reference definitions. */
  definitions: { from: number; to: number }[];
}

/** Reads a text (with `\n` line ends), or null when it can't be told apart (`markdownRead` in markdown.ts). */
type Read = (text: string) => Promise<MarkdownRead | null>;

/** A run of spaces or dashes is one: a table's columns are filled up with them. */
const words = (text: string): string[] => text.match(/[\p{L}\p{N}]+| +|-+|[^]/gu) ?? [];

/** The most text read to try changed parts one by one, when all of them together don't read back as the document: the rest are written plainly. */
const MOST_READ = 2_000_000;

/** The last text read: a document is written again and again from the same one. */
let last: { source: string; read: MarkdownRead | null } | null = null;

/** What the document has now: a part of the file as it was, or `plain` text in place of some of its parts (`parts`, first and last). */
type Piece = { part: number } | { plain: string; parts: [number, number] | null };

/** `now` (a document as the writer writes it, read from `source` and changed since) in `source`'s own words wherever they still fit. */
export async function asWritten(source: string, now: string, read: Read): Promise<string> {
  const bom = source.startsWith('\ufeff') ? '\ufeff' : '';
  const own = source.slice(bom.length);
  const windows = own.includes('\r\n') && !/(^|[^\r])\n/.test(own);
  const text = own.replace(/\r\n?/g, '\n');
  const give = (result: string): string => bom + (windows ? result.replaceAll('\n', '\r\n') : result);
  if (last?.source !== text) last = { source: text, read: await read(text) };
  const was = last.read;
  if (!was) return give(now);
  if (was.plain === now) return source;
  if (!was.parts.length || !now) return give(now);

  const lines = text.split('\n');
  const pieces = piecesOf(was, now, lines);
  let plainest: string | null | undefined;
  const reads = async (result: string): Promise<boolean> => {
    const again = (await read(result))?.plain;
    if (again === undefined) return false;
    if (again === now) return true;
    // (What the writer writes isn't always read back as itself.)
    if (plainest === undefined) plainest = (await read(now))?.plain ?? null;
    return again === plainest;
  };
  // All changed parts in the file's own words at once, which nearly always fits; then each on its own.
  const changed = pieces.filter((piece) => 'plain' in piece && piece.parts) as { plain: string; parts: [number, number] }[];
  const merged = new Map<Piece, string>();
  for (const piece of changed) merged.set(piece, inOwnWords(was, lines, piece.plain, piece.parts, false));
  const first = withDefinitions(was, lines, pieces, merged, 0);
  if (await reads(first)) return give(first);
  const definitions = was.definitions.map(({ from, to }) => lines.slice(from, to).join('\n'));
  let left = MOST_READ;
  for (const piece of changed) {
    left -= 3 * (piece.plain.length + definitions.reduce((sum, { length }) => sum + length, 0));
    merged.set(piece, left < 0 ? piece.plain : await mergedPart(was, lines, piece.plain, piece.parts, definitions, read));
  }
  let before = first;
  for (const care of [0, 1, 2] as const) {
    const result = withDefinitions(was, lines, pieces, merged, care);
    if (result !== before && (await reads(result))) return give(result);
    before = result;
  }
  return give(now);
}

function piecesOf(was: MarkdownRead, now: string, lines: readonly string[]): Piece[] {
  const base: string[] = [];
  const starts = was.parts.map(({ plain }, i) => {
    if (i) base.push('');
    const start = base.length;
    // (One by one: a long block has more lines than one call takes.)
    for (const line of plain.split('\n')) base.push(line);
    return start;
  });
  const there = now.replace(/\n$/, '').split('\n');
  const at = matched(base, there);
  const own = was.parts.map(({ plain }) => plain.split('\n'));
  const alone = (from: number, to: number): boolean => !there[from - 1] && !there[to];
  const pieces: Piece[] = [];
  // Parts spelled otherwise than the writer does, by their first line: looked for where the document has them now.
  const spelled = new Map<string, number[]>();
  was.parts.forEach(({ from, to, plain }, p) => {
    if (lines.slice(from, to).join('\n') !== plain) spelled.set(own[p]![0]!, [...(spelled.get(own[p]![0]!) ?? []), p]);
  });
  /** What stands between two parts that are as they were: lines of `there`, in place of the parts from `first` up to `end`. */
  const between = (from: number, to: number, first: number, end: number): void => {
    const gone = (p: number): boolean => p >= first && p < end;
    const found: Piece[] = [];
    let start = from;
    const plain = (stop: number): void => {
      const text = there.slice(start, stop).join('\n').replace(/^\n+|\n+$/g, '');
      if (text) found.push({ plain: text, parts: null });
    };
    for (let j = from; j < to; j++) {
      const fits = there[j] && !there[j - 1] ? (spelled.get(there[j]!) ?? []).filter((p) => j + own[p]!.length <= to && alone(j, j + own[p]!.length) && own[p]!.every((line, k) => line === there[j + k])) : [];
      if (!fits.length) continue;
      const part = fits.find(gone) ?? fits[0]!;
      plain(j);
      found.push({ part });
      start = j + own[part]!.length;
      j = start - 1;
    }
    plain(to);
    // The parts that changed here are what the longest text in their place came of.
    const texts = found.filter((piece) => 'plain' in piece);
    if (first < end && texts.length) texts.reduce((a, b) => (b.plain.length > a.plain.length ? b : a)).parts = [first, end - 1];
    pieces.push(...found);
  };
  let [from, first] = [0, 0];
  was.parts.forEach((_, p) => {
    const [start, size] = [starts[p]!, own[p]!.length];
    const j = at[start]!;
    if (j < from || !alone(j, j + size)) return;
    for (let k = 1; k < size; k++) if (at[start + k] !== j + k) return;
    between(from, j, first, p);
    pieces.push({ part: p });
    from = j + size;
    first = p + 1;
  });
  between(from, there.length, first, was.parts.length);
  return pieces;
}

/** A changed stretch with what the file has otherwise than the writer put into it (`merge3`). */
function inOwnWords(was: MarkdownRead, lines: readonly string[], plain: string, [first, end]: [number, number], apart: boolean): string {
  const base = was.parts.slice(first, end + 1).map((part) => part.plain).join('\n\n');
  const own = lines.slice(was.parts[first]!.from, was.parts[end]!.to).join('\n');
  return merge3(words(base), words(own), words(plain), apart).join('').replace(/^\n+|\s+$/g, '');
}

/** A changed stretch in the file's own words, or as it is when they don't fit any more. */
async function mergedPart(was: MarkdownRead, lines: readonly string[], plain: string, parts: [number, number], definitions: readonly string[], read: Read): Promise<string> {
  const alone = async (text: string): Promise<string | undefined> => (await read([text, ...definitions].join('\n\n')))?.plain;
  const wanted = await alone(plain);
  for (const apart of [false, true]) {
    const text = inOwnWords(was, lines, plain, parts, apart);
    if (text === plain || (wanted !== undefined && (await alone(text)) === wanted)) return text;
  }
  return plain;
}

const label = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The pieces as one text (`assemble`), with the link definitions it needs. One that stood in what is gone may be another link's. One that
 * links used and none does now goes with them: the document shows nothing of it, so an address taken out would stay in the file unseen.
 */
function withDefinitions(was: MarkdownRead, lines: readonly string[], pieces: readonly Piece[], merged: ReadonlyMap<Piece, string>, care: 0 | 1 | 2): string {
  const text = assemble(was, lines, pieces, merged, care, new Set());
  if (!was.definitions.length) return text;
  const all = was.definitions.map(({ from, to }) => ({ from, to, text: lines.slice(from, to).join('\n') }));
  const named = (from: string): Set<string> => new Set([...from.matchAll(/\[((?:[^[\]\\]|\\[^])+)\]/g)].map(([, name]) => label(name!)));
  const defines = new Set(all.flatMap(({ from, to }) => Array.from({ length: to - from }, (_, k) => from + k)));
  const used = named(lines.filter((_, i) => !defines.has(i)).join('\n'));
  const shown = new Set(all.map((definition) => definition.text));
  // (A definition is found in the new text by its lines; the same words elsewhere only keep it.)
  const now = named(text.split('\n').filter((line) => !shown.has(line)).join('\n'));
  const dropped = new Set<number>();
  const kept: string[] = [];
  for (const { from, to, text: definition } of all) {
    const name = label(/^[ \t>]*\[((?:[^[\]\\]|\\[^])+)\]:/.exec(definition)?.[1] ?? '');
    if (name && used.has(name) && !now.has(name)) for (let i = from; i < to; i++) dropped.add(i);
    else kept.push(definition);
  }
  const out = dropped.size ? assemble(was, lines, pieces, merged, care, dropped) : text;
  const there = new Set(out.split('\n'));
  const lost = kept.filter((definition) => (definition.includes('\n') ? !out.includes(definition) : !there.has(definition)));
  return lost.length ? `${out.replace(/\n*$/, '')}\n\n${lost.join('\n')}\n` : out;
}

/**
 * The pieces as one text, with the file's own space between parts that are still next to each other. With more `care`, a changed stretch
 * gets blank lines around it (1), and it and the parts next to it are plain (2). `dropped` are lines
 * of the file to leave out.
 */
function assemble(was: MarkdownRead, lines: readonly string[], pieces: readonly Piece[], merged: ReadonlyMap<Piece, string>, care: 0 | 1 | 2, dropped: ReadonlySet<number>): string {
  const own = (from: number, to?: number): string[] => (dropped.size ? lines.slice(from, to).filter((_, i) => !dropped.has(from + i)) : lines.slice(from, to));
  const changed = (piece: Piece | undefined): boolean => !!piece && 'plain' in piece;
  const firstOf = (piece: Piece): number | undefined => ('part' in piece ? piece.part : piece.parts?.[0]);
  const lastOf = (piece: Piece): number | undefined => ('part' in piece ? piece.part : piece.parts?.[1]);
  let out = '';
  pieces.forEach((piece, i) => {
    const before = pieces[i - 1];
    const first = firstOf(piece);
    if (!before) out += first === 0 ? own(0, was.parts[0]!.from).map((line) => `${line}\n`).join('') : '';
    else {
      const end = lastOf(before);
      const space = end !== undefined && first === end + 1 ? own(was.parts[end]!.to, was.parts[first]!.from) : null;
      out += space && (space.length || !care || !(changed(before) || changed(piece))) ? `\n${space.map((line) => `${line}\n`).join('')}` : '\n\n';
    }
    if ('plain' in piece) out += (care < 2 && merged.get(piece)) || piece.plain;
    else {
      const part = was.parts[piece.part]!;
      out += care === 2 && (changed(before) || changed(pieces[i + 1])) ? part.plain : own(part.from, part.to).join('\n');
    }
  });
  const end = pieces.length ? lastOf(pieces[pieces.length - 1]!) : undefined;
  const rest = end === was.parts.length - 1 ? own(was.parts[end]!.to) : [''];
  if (rest.length) out += `\n${rest.join('\n')}`;
  return dropped.size ? out.replace(/\n+$/, '\n') : out;
}
