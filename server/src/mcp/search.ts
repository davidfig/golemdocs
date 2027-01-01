// Searching all of a person's documents at once, for the connector for AI apps. The per-document indexes (docIndex.ts) would take a
// request to storage for each document on every search, so the text of all of them is kept in one object beside the documents
// (`mcpSearchKey`), and a search first brings it up to date with whatever changed since the last one.
//
// That object is a readable copy, so it follows the documents: only what `readLibrary` allows goes in, what left the library is dropped
// when it is next written, and it is deleted when a document is encrypted (documents.ts), when the trash is purged (trash.ts) and when
// the last connection ends (grants.ts).
//
// A search under way at that moment must not put the old text back, even if it fails or is killed half way. So text is only ever
// written over the exact object that was there *before* the library and the connection were looked at (`open`, then `save` with its
// etag): whoever deletes the object after that makes the write fail, and whatever changed before that was seen. An empty object is
// made first when there is none, and each has a random `nonce`, so no two have the same etag (R2's comes from the content).

import { fold, isPlainText, tokenize } from '@golemdocs/docx';
import type { Env } from '../cf.ts';
import { randomToken } from '../crypto.ts';
import { CHUNKED_FROM, readDocument } from '../fileStore.ts';
import { mcpSearchKey } from '../keys.ts';
import { connected } from './grants.ts';
import { pathOf, readLibrary, type LibraryDocument } from './library.ts';
import { openNote } from './note.ts';
import { documentText } from './text.ts';

const VERSION = 3;
/** Files bigger than this aren't read as text, for searching and when asked for. */
const SEARCH_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** How much of a document is searched: all of nearly any note, and a PDF's first pages (extracting more is slow). */
const TEXT_CHARS = 200_000;
const PDF_CHARS = 20_000;
/** All the text kept: a Worker has 128 MB of memory, and a search holds this a few times over. */
const MAX_TOTAL_CHARS = 16_000_000;
/** Most requests to storage one search spends on reading documents (a Worker may make 1,000 in all). */
const MAX_REQUESTS = 600;
/** A document kept as chunks takes a request for each (fileStore.ts); they are at least about this large. */
const CHUNK_BYTES = 256 * 1024;
/** Documents read at once. One that may take a lot of memory is read alone. */
const AT_ONCE = 6;
const LARGE_BYTES = 1024 * 1024;
/** A file the Worker died on this many times is tried only once a day, until it changes. */
const MAX_TRIES = 3;
const RETRY_MS = 24 * 60 * 60 * 1000;
/** A note newer than this belongs to a search still reading the file; an older one was left by a Worker that died (none runs this long). */
const READING_MS = 2 * 60 * 1000;
/** R2 takes about one write a second to the same object, and refuses more. (Tests set it to 0.) */
export const pace = { writeMs: 1100 };
/** The text is kept after this many large files, so a death costs only the last few. */
const KEEP_EVERY = 10;

const BUSY = Symbol('busy');
const FAILED = Symbol('failed');

export interface Entry {
  /** The document's `updatedAt` when its text was read. */
  at: number;
  /** A note's exact Markdown, a text file as it is, and the words of anything else. */
  text: string;
  /** The text is what `read_document` gives, line for line. */
  exact?: 1;
  /** Only the beginning of the text is here, or none of it: it is too long, or the file too large. */
  cut?: 1;
  /** It isn't a kind of file with text in it, or it is damaged. */
  none?: 1;
}

interface Kept {
  v: number;
  nonce: string;
  docs: Record<string, Entry>;
}

export interface SearchText {
  /** Text by document id. */
  docs: Map<string, Entry>;
  /** How many documents haven't been read yet: only their names are searched. */
  missing: number;
  /** How many can't be: reading them stopped the server. And which. */
  failed: number;
  broken: ReadonlySet<string>;
}

const put = (env: Env, userId: string, docs: ReadonlyMap<string, Entry>, etag?: string) =>
  env.FILES.put(mcpSearchKey(userId), JSON.stringify({ v: VERSION, nonce: randomToken(16), docs: Object.fromEntries(docs) } satisfies Kept), {
    httpMetadata: { contentType: 'application/json' },
    ...(etag !== undefined ? { onlyIf: { etagMatches: etag } } : {}),
  });

/** The kept text, and the etag to write over it with; an empty one is made if there is none. Null when that fails: nothing is kept this time. */
async function open(env: Env, userId: string): Promise<{ docs: Map<string, Entry>; etag: string } | null> {
  const key = mcpSearchKey(userId);
  let object = await env.FILES.get(key);
  if (!object) {
    try {
      await put(env, userId, new Map());
    } catch (error) {
      console.error('making the search text failed:', error instanceof Error ? error.name : 'unknown error');
      return null;
    }
    object = await env.FILES.get(key);
    if (!object) return null;
  }
  const kept = (await new Response(object.body).json().catch(() => null)) as Kept | null;
  return { docs: new Map(kept?.v === VERSION ? Object.entries(kept.docs) : []), etag: object.etag };
}

/** Writes the text over the object it was made from; answers its new etag, null when that object is gone or replaced, or FAILED when storage refused: it may be tried again with the same etag, which no longer matches if the write did land. */
async function save(env: Env, userId: string, docs: ReadonlyMap<string, Entry>, etag: string): Promise<string | null | typeof FAILED> {
  try {
    return (await put(env, userId, docs, etag))?.etag ?? null;
  } catch (error) {
    // The search has its answer all the same.
    console.error('keeping the search text failed:', error instanceof Error ? error.name : 'unknown error');
    return FAILED;
  }
}

const isPdfName = (doc: LibraryDocument): boolean => /\.pdf$/i.test(doc.name);
const isHeavy = (doc: LibraryDocument): boolean => isPdfName(doc) || doc.size > LARGE_BYTES;
/** Requests to storage that reading a document takes. */
export const fetches = (doc: LibraryDocument): number => (doc.size >= CHUNKED_FROM ? 1 + Math.ceil(doc.size / CHUNK_BYTES) : 1);
const requests = (doc: LibraryDocument): number => doc.size > SEARCH_FILE_BYTES ? 0 : fetches(doc) + (isHeavy(doc) ? 2 : 0);

/** The text to search, brought up to date for as long as `budgetMs` allows; the newest documents first. */
export async function searchText(env: Env, userId: string, budgetMs: number): Promise<SearchText> {
  const until = Date.now() + budgetMs;
  // In this order: see the top of the file.
  const kept = await open(env, userId);
  let written = Date.now();
  if (!(await connected(env, userId))) {
    await env.FILES.delete(mcpSearchKey(userId));
    return { docs: new Map(), missing: 0, failed: 0, broken: new Set() };
  }
  const library = await readLibrary(env, userId);

  const docs = kept?.docs ?? new Map<string, Entry>();
  let etag = kept?.etag ?? null;
  const current = new Set(library.documents.map((d) => d.id));
  let changed = false;
  for (const id of [...docs.keys()]) if (!current.has(id)) changed = docs.delete(id);
  let total = 0;
  for (const entry of docs.values()) total += entry.text.length;

  const stale = library.documents.filter((d) => docs.get(d.id)?.at !== d.updatedAt).sort((a, b) => b.updatedAt - a.updatedAt);
  let left = MAX_REQUESTS;
  let done = 0;
  const broken = new Set<string>();
  // Files are fetched side by side but opened one at a time, because of the memory each can take.
  let opening: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = opening.then(work);
    opening = mine.catch(() => {});
    return mine;
  };
  /** Keeps what was read so far; on the way only if the last write was long enough ago, and at the end after waiting for that, trying twice. */
  const keep = async (end = false) => {
    for (let tries = end ? 2 : 1; tries > 0 && changed && etag !== null; tries--) {
      const wait = written + pace.writeMs - Date.now();
      if (wait > 0 && !end) return;
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      const saved = await save(env, userId, docs, etag);
      written = Date.now();
      if (saved === FAILED) continue;
      etag = saved;
      changed = false;
    }
  };
  const readAll = async (list: readonly LibraryDocument[], atOnce: number) => {
    let next = 0;
    const work = async () => {
      while (next < list.length && Date.now() < until && left >= requests(list[next]!)) {
        const doc = list[next++]!;
        left -= requests(doc);
        try {
          const read = doc.size > SEARCH_FILE_BYTES ? CUT : await (isHeavy(doc) ? textOfHeavy : textOf)(env, userId, doc, inTurn);
          if (typeof read === 'symbol') {
            if (read === FAILED) broken.add(doc.id);
            continue;
          }
          const { text } = read;
          total -= docs.get(doc.id)?.text.length ?? 0;
          // Past the limit only the name is searched.
          const fits = total + text.length <= MAX_TOTAL_CHARS;
          docs.set(doc.id, { at: doc.updatedAt, ...(fits ? read : CUT) });
          if (fits) total += text.length;
          changed = true;
          done++;
        } catch (error) {
          // Storage failed: it is tried again by the next search.
          console.error('reading a document to search failed:', error instanceof Error ? error.name : 'unknown error');
        }
      }
    };
    await Promise.all(Array.from({ length: atOnce }, work));
  };
  await readAll(stale.filter((d) => !isHeavy(d)), AT_ONCE);
  const heavy = stale.filter(isHeavy);
  // What was read so far is safe before the files that might bring the Worker down.
  if (heavy.length) await keep();
  for (let i = 0; i < heavy.length && Date.now() < until; i += KEEP_EVERY) {
    await readAll(heavy.slice(i, i + KEEP_EVERY), 1);
    await keep();
  }
  await keep(true);
  return { docs, missing: stale.length - done - broken.size, failed: broken.size, broken };
}

type Read = Omit<Entry, 'at'>;
const CUT: Read = { text: '', cut: 1 };

type InTurn = <T>(work: () => Promise<T>) => Promise<T>;

/**
 * `textOf`, with a note of it for as long as it takes. A note left behind means the Worker died. BUSY when another search is reading the
 * file now, and FAILED when the Worker has died on it too often: neither is kept as the file's text.
 */
async function textOfHeavy(env: Env, userId: string, doc: LibraryDocument, inTurn: InTurn): Promise<Read | typeof BUSY | typeof FAILED> {
  const now = Date.now();
  const row = await env.DIRECTORY.prepare(
    `INSERT INTO mcp_reading (user_id, document_id, updated_at, tries, started_at) VALUES (?, ?, ?, 1, ?)
     ON CONFLICT (user_id, document_id) DO UPDATE SET tries = CASE WHEN updated_at = excluded.updated_at THEN tries + 1 ELSE 1 END, updated_at = excluded.updated_at, started_at = excluded.started_at
     WHERE updated_at <> excluded.updated_at OR started_at < CASE WHEN tries < ${MAX_TRIES} THEN ? ELSE ? END RETURNING tries`,
  )
    .bind(userId, doc.id, doc.updatedAt, now, now - READING_MS, now - RETRY_MS)
    .first<{ tries: number }>();
  if (!row) {
    const note = await env.DIRECTORY.prepare('SELECT tries, started_at FROM mcp_reading WHERE user_id = ? AND document_id = ?').bind(userId, doc.id).first<{ tries: number; started_at: number }>();
    return note && note.tries >= MAX_TRIES && note.started_at < now - READING_MS ? FAILED : BUSY;
  }
  try {
    return await textOf(env, userId, doc, inTurn);
  } finally {
    await env.DIRECTORY.prepare('DELETE FROM mcp_reading WHERE user_id = ? AND document_id = ?').bind(userId, doc.id).run();
  }
}

async function textOf(env: Env, userId: string, doc: LibraryDocument, inTurn: InTurn): Promise<Read> {
  const bytes = await readDocument(env, doc.key, userId, doc.id, SEARCH_FILE_BYTES);
  if (!bytes) return { text: '', none: 1 };
  if (bytes === 'too-large') return CUT;
  return inTurn(async () => {
    // Exactly as it is read and quoted, so that a line found is a line there, links and all.
    const note = await openNote(bytes, doc.name);
    if (note) return note.text.length > TEXT_CHARS ? { text: note.text.slice(0, TEXT_CHARS), exact: 1, cut: 1 } : { text: note.text, exact: 1 };
    const limit = bytes[0] === 0x25 || isPdfName(doc) ? PDF_CHARS : TEXT_CHARS;
    const read = await documentText(bytes, doc.name, limit, true);
    if ('none' in read) return read.none === 'too-large' ? CUT : { text: '', none: 1 };
    return { text: read.text, ...(isPlainText(bytes) ? { exact: 1 as const } : {}), ...(read.partial || read.text.length >= limit ? { cut: 1 as const } : {}) };
  });
}

export interface Hit {
  document: LibraryDocument;
  snippets: string[];
}

/** Words a spoken question is full of, which say nothing about what is looked for. */
const COMMON = new Set('a about an and any are as at be been by can did do does for from had has have how i in is it its me my of on or our that the their there this to was we were what when where which who why will with you your'.split(' '));

const SNIPPET_CHARS = 300;
const wordChar = /[\p{L}\p{N}]/u;

/** How often `word` starts a word in `text`, counted up to `most`. */
function count(text: string, word: string, most: number): number {
  let n = 0;
  for (let at = text.indexOf(word); at >= 0 && n < most; at = text.indexOf(word, at + word.length)) if (at === 0 || !wordChar.test(text[at - 1]!)) n++;
  return n;
}

/** The best lines of a document for these words: up to two, cut around the first word found. */
function snippets(text: string, words: readonly string[], phrase: string): string[] {
  const lines = text.split('\n').flatMap((line, index) => {
    const folded = fold(line);
    const found = words.filter((w) => count(folded, w, 1));
    return found.length ? [{ line, index, folded, score: found.length + (phrase.includes(' ') && folded.includes(phrase) ? words.length : 0), first: found[0]! }] : [];
  });
  return lines
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 2)
    .sort((a, b) => a.index - b.index)
    .map(({ line, folded, first }) => {
      if (line.length <= SNIPPET_CHARS) return line.trim();
      const from = Math.max(0, Math.min(folded.indexOf(first) - SNIPPET_CHARS / 3, line.length - SNIPPET_CHARS));
      return `${from > 0 ? '…' : ''}${line.slice(from, from + SNIPPET_CHARS).trim()}${from + SNIPPET_CHARS < line.length ? '…' : ''}`;
    });
}

/** The documents that match best, best first: names count most, then rarer words, and a document with every word beats one with some. */
export function search(documents: readonly LibraryDocument[], text: SearchText['docs'], query: string, limit: number): { hits: Hit[]; total: number } {
  const every = [...new Set(tokenize(query))];
  const telling = every.filter((w) => !COMMON.has(w));
  const words = (telling.length ? telling : every).slice(0, 12);
  if (!words.length) return { hits: [], total: 0 };
  const phrase = fold(query).trim().replace(/\s+/g, ' ');
  const found = documents.map((document) => {
    const path = fold(pathOf(document));
    const name = fold(document.name);
    const body = fold(text.get(document.id)?.text ?? '');
    return {
      document,
      counts: words.map((w) => ({ name: count(name, w, 1), path: count(path, w, 1), body: count(body, w, 20) })),
      phrase: words.length > 1 && (body.includes(phrase) || name.includes(phrase)),
    };
  });
  const rarity = words.map((_, i) => Math.log(1 + documents.length / (1 + found.filter((f) => f.counts[i]!.path || f.counts[i]!.body).length)));
  const scored = found.flatMap(({ document, counts, phrase: whole }) => {
    let score = 0;
    let has = 0;
    counts.forEach((c, i) => {
      if (!c.path && !c.body) return;
      has++;
      score += rarity[i]! * ((c.name ? 4 : c.path ? 1.5 : 0) + Math.log2(1 + c.body));
    });
    if (!has) return [];
    return [{ document, score: score * (has / words.length) ** 2 * (whole ? 1.5 : 1) }];
  });
  scored.sort((a, b) => b.score - a.score || b.document.updatedAt - a.document.updatedAt);
  return { hits: scored.slice(0, limit).map(({ document }) => ({ document, snippets: snippets(text.get(document.id)?.text ?? '', words, phrase) })), total: scored.length };
}
