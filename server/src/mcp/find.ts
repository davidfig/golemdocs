// Finding what is certain: every line with some words in it, as `grep` does (find_text), and documents by name, date and size, as `find` does
// (find_documents). search_documents (search.ts) ranks loose matches and shows the best, so it can't tell that something isn't there; these
// count everything, and say what they could not look at.

import { textLinkTitles } from '@golemdocs/docx';
import { folderRetargets, mergeRetargets, retargets, type LibrarySnapshot, type PlacedDoc } from './appFormats.js';
import { Pattern, PatternError, nameFits } from './pattern.ts';
import { pathOf, type Library, type LibraryDocument } from './library.ts';
import type { SearchText } from './search.ts';

export const MAX_TEXT = 500;
export const MAX_LINES = 200;
export const MAX_CONTEXT = 5;
/** Characters an answer may come to, and one line of it. */
const ANSWER_CHARS = 60_000;
const LINE_CHARS = 400;
/** The work one pattern may be: a few seconds at most. (Counted, as a Worker's clock stands still while it computes.) */
const MAX_COST = 100_000_000;
const NAMED = 10;

const lines = (text: string): string[] => text.split(/\r\n?|\n/);

/** The same letters whatever the quotes' shape, and however an accent is written. */
const plain = (text: string): string => text.normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const small = (text: string): string => text.toLowerCase().replaceAll('ς', 'σ');

/** Finds where in a line (already `plain`) a match ends, or -1. */
type Finder = { find(line: string): number; /** Whether the text can have it at all, when that is quick to tell. */ may(text: string): boolean; /** It has done all the work it may. */ spent(): boolean };

function finder(wanted: string, regex: boolean, caseSensitive: boolean): Finder {
  if (regex) {
    const pattern = new Pattern(plain(wanted), caseSensitive, MAX_COST);
    return { find: (line) => pattern.find(line), may: () => true, spent: () => pattern.spent };
  }
  const as = caseSensitive ? (text: string) => text : small;
  const words = as(plain(wanted));
  return {
    find: (line) => {
      const at = as(line).indexOf(words);
      return at < 0 ? -1 : at + words.length;
    },
    may: (text) => as(text).includes(words),
    spent: () => false,
  };
}

/** A line short enough to show, cut around the place. */
function shown(line: string, end: number): string {
  if (line.length <= LINE_CHARS) return line;
  const from = Math.max(0, Math.min(end - LINE_CHARS / 2, line.length - LINE_CHARS));
  return `${from ? '…' : ''}${line.slice(from, from + LINE_CHARS)}${from + LINE_CHARS < line.length ? '…' : ''}`;
}

const some = (docs: readonly LibraryDocument[]): string => docs.slice(0, NAMED).map((d) => `“${pathOf(d)}”`).join(', ') + (docs.length > NAMED ? ` and ${docs.length - NAMED} more` : '');

export interface FindOptions {
  text: string;
  regex: boolean;
  caseSensitive: boolean;
  context: number;
  limit: number;
  offset: number;
  /** Only which documents, and how many lines in each. */
  documentsOnly: boolean;
}

/** The answer to find_text for these documents; `problem` when the pattern can't be used. */
export function findText(documents: readonly LibraryDocument[], text: SearchText, describe: (d: LibraryDocument) => string, options: FindOptions): { answer: string } | { problem: string } {
  let look: Finder;
  try {
    look = finder(options.text, options.regex, options.caseSensitive);
  } catch (error) {
    if (error instanceof PatternError) return { problem: `That pattern can’t be used: ${error.message}.` };
    throw error;
  }
  const inOrder = [...documents].sort((a, b) => (pathOf(a) < pathOf(b) ? -1 : 1));
  const unread: LibraryDocument[] = [];
  const cut: LibraryDocument[] = [];
  const beyond: LibraryDocument[] = [];
  const words: LibraryDocument[] = [];
  let textless = 0;
  let total = 0;
  let holding = 0;
  let given = 0;
  let size = 0;
  let full = false;
  const out: string[] = [];
  for (const doc of inOrder) {
    const entry = text.docs.get(doc.id);
    // Text from before its last change would show lines that may be gone.
    if (!entry || entry.at !== doc.updatedAt) {
      unread.push(doc);
      continue;
    }
    if (entry.none) {
      textless++;
      continue;
    }
    if (look.spent()) {
      beyond.push(doc);
      continue;
    }
    if (!entry.exact && isMarkdown(doc.name)) words.push(doc);
    const whole = plain(entry.text);
    if (!look.may(whole)) {
      if (entry.cut) cut.push(doc);
      continue;
    }
    const all = lines(whole);
    const found = all.flatMap((line, i) => {
      const end = look.find(line);
      return end < 0 ? [] : [{ i, end }];
    });
    // It gave up in the middle of this one.
    if (look.spent()) {
      beyond.push(doc);
      continue;
    }
    if (entry.cut) cut.push(doc);
    if (!found.length) continue;
    const before = options.documentsOnly ? holding : total;
    holding++;
    total += found.length;
    const from = Math.max(0, options.offset - before);
    if (full) continue;
    if (options.documentsOnly) {
      if (from > 0) continue;
      const row = `- ${pathOf(doc)}\n  id: ${doc.id} · ${found.length} ${found.length === 1 ? 'line' : 'lines'}`;
      if (given >= options.limit || size + row.length > ANSWER_CHARS) {
        full = true;
        continue;
      }
      out.push(row);
      size += row.length;
      given++;
      continue;
    }
    if (from >= found.length) continue;
    // The text's own characters, as they are to be quoted: `plain` changed the quotes, and may have joined an accent to its letter.
    const own = lines(entry.text);
    const pages = entry.exact ? [] : pagesOf(all);
    const ends = new Map(found.map(({ i, end }) => [i, end]));
    const rows: string[] = [];
    let last = -1;
    const head = `${describe(doc)}\n  ${found.length} ${found.length === 1 ? 'line' : 'lines'}${entry.exact ? '' : pages.length ? ' (by page: a PDF has no lines to number)' : ' (not numbered: its lines aren’t those read_document gives)'}:`;
    size += head.length;
    for (const { i } of found.slice(from)) {
      if (given >= options.limit || size > ANSWER_CHARS) {
        full = true;
        break;
      }
      const start = Math.max(last + 1, i - options.context);
      if (rows.length && start > last + 1) rows.push('  --');
      // The lines after it stop at the next match, which has its own.
      for (let at = start; at <= Math.min(own.length - 1, i + options.context); at++) {
        if (at > i && ends.has(at)) break;
        const page = pages[at];
        const label = entry.exact ? `${at + 1}` : page ? `p. ${page}` : '';
        const row = `  ${label}${at === i ? ':' : '-'} ${shown(own[at]!, ends.get(at) ?? 0)}`;
        rows.push(row);
        size += row.length;
        last = at;
      }
      given++;
    }
    if (rows.length) out.push(`${head}\n${rows.join('\n')}`);
  }

  const failed = unread.filter((d) => text.broken.has(d.id)).length;
  const unit = options.documentsOnly ? holding : total;
  const incomplete = unread.length + cut.length + beyond.length + words.length > 0;
  const where = `${total} ${total === 1 ? 'line' : 'lines'} in ${holding} ${holding === 1 ? 'document' : 'documents'}`;
  const notes = [
    ...(options.offset + given < unit ? [`[${options.documentsOnly ? 'Documents' : 'Lines'} ${options.offset + 1} to ${options.offset + given} of ${unit}. For more, use offset ${options.offset + given}.]`] : []),
    ...(unread.length ? [`Not looked in, because their newest text hasn’t been read yet: ${some(unread)}. Ask again in a little while.${failed ? ` (${failed} of them could not be read at all, and are tried again once a day.)` : ''}`] : []),
    ...(beyond.length ? [`Not looked in, because the pattern takes too much work: ${some(beyond)}. Use a simpler one, or a folder.`] : []),
    ...(cut.length ? [`Looked in only in part, because they are long, large or partly unreadable: ${some(cut)}. read_document gives the rest.`] : []),
    ...(words.length ? [`Only the words were looked at, not the Markdown (links, headings), because these notes are very large: ${some(words)}.`] : []),
    ...(textless ? [`${textless} ${textless === 1 ? 'file has' : 'files have'} no text to look in (pictures, scanned pages, drawings, spreadsheets, or damaged).`] : []),
  ];
  const lookedIn = inOrder.length - unread.length - beyond.length - textless;
  const top = total
    ? `${where}${incomplete ? ', not counting what is listed at the end' : ''}:`
    : `No line has it, in ${lookedIn} ${lookedIn === 1 ? 'document' : 'documents'} looked in${incomplete ? ' (some were not, or not whole: see below)' : ''}.`;
  return { answer: [top, ...(out.length ? [options.documentsOnly ? out.join('\n') : out.join('\n\n')] : total && options.offset >= unit ? [`The offset is past the last of them.`] : []), ...notes].join('\n\n') };
}

/** The page each line of a PDF's text is on (text.ts marks where each starts); empty when it isn't a PDF's. */
function pagesOf(all: readonly string[]): number[] {
  if (all[0] !== '[Page 1]') return [];
  let page = 1;
  return all.map((line) => (page = Number(/^\[Page (\d+)\]$/.exec(line)?.[1] ?? page)));
}

/** A time as people and programs write it; one without a zone is UTC. Null when it isn't one. */
export function timeOf(value: string): number | null {
  const parts = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?)(Z|[+-]\d\d:?\d\d)?)?$/i.exec(value.trim());
  if (!parts) return null;
  const zone = (parts[3] ?? 'Z').toUpperCase().replace(/^([+-]\d\d)(\d\d)$/, '$1:$2');
  const at = Date.parse(`${parts[1]}T${parts[2] ?? '00:00'}${zone}`);
  return Number.isFinite(at) ? at : null;
}

export const stamp = (at: number): string => new Date(at).toISOString();

export interface DocumentFilter {
  name: string;
  /** From this moment on, and up to but not including this one. */
  since: number | null;
  before: number | null;
  least: number;
  most: number;
  sort: 'path' | 'recent' | 'size';
  offset: number;
}

const PAGE = 200;
const sizeOf = (bytes: number): string => (bytes < 1000 ? `${bytes} bytes` : bytes < 1_000_000 ? `${(bytes / 1000).toFixed(1)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);

/** The answer to find_documents. */
export function findDocuments(documents: readonly LibraryDocument[], filter: DocumentFilter): string {
  // A pattern with a / in it is of the whole path.
  const fits = (d: LibraryDocument) => !filter.name || nameFits(filter.name.includes('/') ? pathOf(d) : d.name, filter.name);
  const found = documents.filter((d) => fits(d) && d.updatedAt >= (filter.since ?? -Infinity) && d.updatedAt < (filter.before ?? Infinity) && d.size >= filter.least && d.size <= filter.most);
  const byPath = (a: LibraryDocument, b: LibraryDocument) => (pathOf(a) < pathOf(b) ? -1 : 1);
  found.sort(filter.sort === 'recent' ? (a, b) => b.updatedAt - a.updatedAt || byPath(a, b) : filter.sort === 'size' ? (a, b) => b.size - a.size || byPath(a, b) : byPath);
  const page = found.slice(filter.offset, filter.offset + PAGE);
  const end = filter.offset + page.length;
  return [
    `${found.length} ${found.length === 1 ? 'document' : 'documents'} of ${documents.length}, as of ${stamp(Date.now())}.`,
    ...(page.length ? [page.map((d) => `- ${pathOf(d)}\n  id: ${d.id} · changed ${stamp(d.updatedAt)} · ${sizeOf(d.size)}`).join('\n')] : []),
    ...(end < found.length ? [`[${filter.offset + 1} to ${end} of ${found.length}. For more, use offset ${end}.]`] : []),
    ...(filter.since !== null || filter.before !== null ? ['Only a change to the contents counts as one: what was only renamed or moved isn’t here for that, and neither is what was deleted.'] : []),
  ].join('\n\n');
}

export interface BrokenLinks {
  /** The notes with links that no longer find what they did, and how each would be written now. */
  notes: { doc: LibraryDocument; links: [string, string][] }[];
  /** How many could not be looked at, or not whole. */
  unsure: number;
  /** Word documents: the text kept of them doesn't have their links. */
  word: number;
}

/** The files a line's ordinary links name (`[plan](Work/Plan.md)`), from the note's own folder. */
function fileLinks(line: string): string[] {
  return [...line.matchAll(/\]\(<?([^()<>\n]{1,400})>?\)/g)].flatMap(([, address]) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(address!)) return [];
    try {
      const path = decodeURIComponent(address!.replace(/[#?].*$/, ''));
      return [/^(?:\/|\.\.?\/)/.test(path) ? path : `./${path}`];
    } catch {
      return [];
    }
  });
}

/** What comparing links with what they may name may come to, in names compared: a second or two, and a few more where folders are deep. */
const MAX_LINK_WORK = 2_000_000;
/** The same for finding the folders around every document, which goes through all of them each time. */
const MAX_FOLDER_WORK = 10_000_000;
/** A name as the app's ways of comparing names would have it at the loosest. */
const keyOf = (name: string): string => name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const bare = (name: string): string => name.replace(/\.[a-z0-9]{1,8}$/i, '');
const isMarkdown = (name: string): boolean => /\.(?:md|markdown)$/i.test(name);
const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** The documents, the last changed first, with the folders each is in. */
const placed = (library: Library): PlacedDoc[] => [...library.documents].sort((a, b) => b.updatedAt - a.updatedAt).map((d) => ({ key: d.id, name: d.name, folders: d.folder ? d.folder.split('/') : [] }));

const snapshot = (library: Library): LibrarySnapshot => ({
  docs: [...library.documents].sort((a, b) => b.updatedAt - a.updatedAt).map((d) => ({ key: d.id, name: d.name, folderId: d.folderId })),
  folders: library.places,
});

/** What a move or a rename did to the links in notes, worked out as the app does for one made in it (client/src/linkRename.ts). */
export function brokenLinks(before: Library, after: Library, text: SearchText): BrokenLinks {
  const was = snapshot(before);
  const is = snapshot(after);
  const placedBefore = placed(before);
  const placedAfter = placed(after);
  // The app's rules look through every folder and every document of a name for each link, so they are asked only of links that can have
  // been broken: of what names something there is, those of a name that moved, and those in a note that did.
  const named = new Map<string, number>();
  const count = (name: string) => named.set(name, (named.get(name) ?? 0) + 1);
  for (const d of [...placedBefore, ...placedAfter]) for (const name of new Set([keyOf(d.name), keyOf(bare(d.name))])) count(name);
  const folders = new Set([...was.folders, ...is.folders].map((f) => keyOf(f.name)));
  const placeBefore = new Map(placedBefore.map((d) => [d.key, d]));
  const movedNames = new Set<string>();
  const movedNotes = new Set<string>();
  for (const now of placedAfter) {
    const then = placeBefore.get(now.key);
    if (!then || (then.name === now.name && then.folders.join('/') === now.folders.join('/'))) continue;
    movedNotes.add(now.key);
    for (const name of [then.name, now.name]) movedNames.add(keyOf(name)).add(keyOf(bare(name)));
  }
  const folderPath = new Map(before.places.map((p) => [p.id, p.path]));
  const movedFolders = new Set(after.places.flatMap((p) => (folderPath.has(p.id) && folderPath.get(p.id) !== p.path ? [keyOf(p.name), keyOf(folderPath.get(p.id)!.split('/').pop()!)] : [])));

  const links = new Map<string, string[]>();
  const unsure = new Set<string>();
  let word = 0;
  let work = 0;
  for (const doc of after.documents) {
    const entry = text.docs.get(doc.id);
    if (!entry || entry.at !== doc.updatedAt) {
      unsure.add(doc.id);
      continue;
    }
    if (entry.none) continue;
    if (!entry.exact) {
      // A note too large to keep as its Markdown has only its words.
      if (isMarkdown(doc.name)) unsure.add(doc.id);
      else if (/\.(?:docx?|docm|rtf|odt)$|^[^.]*$/i.test(doc.name)) word++;
      continue;
    }
    const titles = new Set<string>();
    let whole = !entry.cut;
    for (const title of new Set(lines(entry.text).flatMap((line) => [...textLinkTitles(line), ...fileLinks(line)]))) {
      const name = keyOf((/^\s*@(?:list|count|timeline):/i.test(title) ? decoded(title.replace(/^\s*@(?:list|count|timeline):/i, '').replace(/\?.*$/s, '')) : title).split('/').filter((part) => part.trim()).pop() ?? '');
      const asDocument = named.get(name) ?? 0;
      const asFolder = movedFolders.has(name) || (movedNotes.has(doc.id) && folders.has(name));
      if (!asFolder && !(asDocument && (movedNotes.has(doc.id) || movedNames.has(name)))) continue;
      if ((work += 1 + asDocument + (asFolder ? 10 * is.folders.length : 0)) > MAX_LINK_WORK) {
        whole = false;
        break;
      }
      titles.add(title);
    }
    if (!whole) unsure.add(doc.id);
    if (titles.size) links.set(doc.id, [...titles]);
  }
  const ask = movedFolders.size > 0 && links.size > 0;
  const tooMany = (is.docs.length + is.folders.length) * is.folders.length > MAX_FOLDER_WORK;
  if (ask && tooMany) for (const id of links.keys()) unsure.add(id);
  // (Only when one did: finding that out takes the app's rules the square of the folders.)
  const plan = mergeRetargets(retargets(placedBefore, placedAfter, links), ask && !tooMany ? folderRetargets(was, is, links) : new Map());
  return { notes: after.documents.flatMap((doc) => (plan.has(doc.id) ? [{ doc, links: [...plan.get(doc.id)!].map(([from, to]): [string, string] => [from.replace(/^@folder:/, ''), to]) }] : [])), unsure: unsure.size, word };
}
