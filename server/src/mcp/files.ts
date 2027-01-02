// Files other than notes that the connector for AI apps may save (docs/mcp-server.md, Files of other kinds): pictures, PDFs, Word and Excel files,
// web pages, data. New ones, and over one that is there, whose version before is kept. A call carries text only, so a file comes as its text or in
// base64, and is small.
//
// What an AI app saves came from outside the app, so each is marked so (`documents.outside`): a web page then runs as one from somebody else until
// the person marks it as theirs (docs/html-pages.md §1). All of them are, whatever they are called: a file renamed to .html is a page too.

import { ZipArchive } from '@golemdocs/docx';
import { isSealed } from '@golemdocs/ops';
import type { Env } from '../cf.ts';
import { handleDocuments } from '../documents.ts';
import { openDocument } from '../fileStore.ts';
import { HttpError } from '../http.ts';
import { existingUserDb } from '../userDb.ts';
import type { Live } from '../versions.ts';
import { isWdoc, sourceFromFile } from './appFormats.js';
import { configures, extensionOf, inHidden, inScripts } from './arrange.ts';
import { browserLink } from './links.ts';
import { pathOf, type Library, type LibraryDocument } from './library.ts';
import { isNoteName } from './note.ts';
import { actives, givesInstructions, keepBefore, NO_ACTIVES, othersSee, placeFor, refused, same, unsure, why, wrote, type Defer, type Outcome } from './write.ts';

/** The most a file may be: as much as fits in one call in base64 (`MAX_BODY_BYTES`, endpoint.ts). */
export const MAX_FILE = 384 * 1024;
/** What a ZIP's parts may come to, as they say: it is looked through for live blocks and macros. */
const MAX_UNPACKED = 8 * 1024 * 1024;

/** The kinds that can be saved. Not those a computer or an AI agent may run or obey: programs, scripts, files with macros, settings. Nor those whose text is hidden from the checks here (.eml, .mht, .svgz). */
const TEXT = new Set(['html', 'htm', 'xhtml', 'svg', 'csv', 'tsv', 'json', 'geojson', 'xml', 'rtf', 'tex', 'bib', 'adoc', 'rst', 'org', 'typ', 'textile', 'mediawiki', 'opml', 'ipynb', 'ics', 'vcf', 'srt', 'vtt', 'log']);
/** A file of an Office kind is a ZIP with this part in it. */
const ZIPPED: Readonly<Record<string, string>> = { docx: 'word/document.xml', xlsx: 'xl/workbook.xml', pptx: 'ppt/presentation.xml', odt: 'content.xml', epub: 'META-INF/container.xml' };
const latin = (bytes: Uint8Array): string => new TextDecoder('latin1').decode(bytes);
type Check = (start: string, end: string) => boolean;
const mp4: Check = (start) => start.startsWith('ftyp', 4);
const jpeg: Check = (start, end) => start.startsWith('\u00ff\u00d8\u00ff') && end.includes('\u00ff\u00d9');
const ogg: Check = (start) => start.startsWith('OggS');
/** By the first and last bytes; the last ones tell a file that was cut short. (`latin1` is windows-1252 to a decoder, which has these three as they are.) */
const BINARY: Readonly<Record<string, Check>> = {
  pdf: (start, end) => start.startsWith('%PDF-') && end.includes('%%EOF'),
  png: (start, end) => start.startsWith('PNG\r\n', 1) && end.includes('IEND'),
  jpg: jpeg,
  jpeg,
  gif: (start, end) => start.startsWith('GIF8') && end.trimEnd().endsWith(';'),
  webp: (start) => start.startsWith('RIFF') && start.startsWith('WEBP', 8),
  bmp: (start) => start.startsWith('BM'),
  heic: mp4,
  mp3: (start) => start.startsWith('ID3') || /^\u00ff[\u00e0-\u00ff]/.test(start),
  m4a: mp4,
  mp4,
  wav: (start) => start.startsWith('RIFF') && start.startsWith('WAVE', 8),
  ogg,
  opus: ogg,
  flac: (start) => start.startsWith('fLaC'),
  webm: (start) => start.startsWith('\u001aE'),
};
export const KINDS = [...Object.keys(ZIPPED), ...Object.keys(BINARY), ...TEXT];

const kindOf = (name: string): string => extensionOf(name).slice(1);
/** Marks of a live block or a script's button in a text (client/src/live): in Markdown, in HTML, and a button's source. */
const LIVE = /golem:live|data-golem-live|@run:/i;
/** One in an Office file: a content control's tag in Word, a defined name's comment in Excel (liveMarks.ts, sheetRanges.ts). Any attribute is looked at. */
const LIVE_ATTRIBUTE = /=\s*["']\s*live:/i;
/** A text with the characters a mark is made of, written as numbers or by name, as themselves: a button's address in a page or a notebook is read so. */
const plain = (text: string): string =>
  text.includes('&')
    ? text
        .replace(/&#(?:x0*([0-9a-f]{2})|0*(\d{2,3}))(?![0-9a-f]);?/gi, (all, hex?: string, decimal?: string) => {
          const code = hex ? parseInt(hex, 16) : Number(decimal);
          return code > 32 && code < 127 ? String.fromCharCode(code) : all;
        })
        .replace(/&commat;/g, '@')
        .replace(/&colon;/g, ':')
    : text;
/** A letter or a colon written as its number, or a name for some text: how a mark could be hidden. No program writes those so. */
const HIDDEN = /&#(?:0*(?:58|6[5-9]|[78]\d|90|9[789]|1[01]\d|12[0-2])|x0*(?:3a|[46][1-9a-f]|[57][0-9a]));/i;
const ENTITY = /<!ENTITY/i;
const HIDES = 'The file has letters written as numbers (such as “&#97;”), or entities of its own, so it can’t be checked. Write them as they are.';

/** Why a ZIP can't be a file of this kind, or null. Every part is looked through, whatever it is called: which ones count is said inside. */
async function unfitZip(name: string, bytes: Uint8Array): Promise<string | null> {
  const kind = kindOf(name);
  const { entries } = ZipArchive.read(bytes);
  if (!entries.has(ZIPPED[kind]!) || sourceFromFile(name, bytes.slice().buffer as ArrayBuffer)?.kind !== kind) return `The file isn’t a .${kind} file.`;
  const parts = [...entries];
  if (parts.reduce((sum, [, entry]) => sum + entry.size, 0) > MAX_UNPACKED) return 'The file is too large when it is unpacked.';
  for (const [part, entry] of parts) {
    if (/vba|macrosheets|^basic\//i.test(part)) return MACROS;
    // Without the zeros that UTF-16 has between letters.
    const text = latin((await entry.read()).filter((byte) => byte !== 0));
    if (part === '[Content_Types].xml' && /macroEnabled|vbaProject/i.test(text)) return MACROS;
    if (LIVE.test(text) || LIVE_ATTRIBUTE.test(text)) return NO_ACTIVES;
    // (Illustrator gives a picture entities. They can't hide a mark even if the picture were the main part: the app's reader leaves them as they are.)
    if (HIDDEN.test(text) || (!/\.svg$/i.test(part) && ENTITY.test(text))) return HIDES;
  }
  return null;
}
const MACROS = 'A file with macros in it can’t be saved here.';

/** Why these bytes can't be saved as a file of this name, or null. */
export async function unfitFile(name: string, bytes: Uint8Array): Promise<string | null> {
  const kind = kindOf(name);
  if (!bytes.length) return 'The file is empty.';
  if (bytes.length > MAX_FILE) return `The file is too large: at most ${MAX_FILE / 1024} KB can be sent. The person can add a larger one in Golem Docs.`;
  // The app goes by these whatever a file is called: a sealed one would be shown as locked, and its own kind can hold anything.
  if (isSealed(bytes) || isWdoc(bytes)) return 'A file of Golem Docs’ own kind can’t be saved here.';
  const wrong = `The file isn’t a whole .${kind} file. It may have been cut short, or changed on the way.`;
  if (ZIPPED[kind]) return unfitZip(name, bytes).catch(() => wrong);
  const check = BINARY[kind];
  // (What the app looks for, client/src/live/pdfFileTags.ts.)
  if (kind === 'pdf' && latin(bytes).includes('/GolemLive')) return NO_ACTIVES;
  if (check) return check(latin(bytes.subarray(0, 64)), latin(bytes.subarray(-1024))) ? null : wrong;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // As it will be read: the same mark can be written in another way.
    if (kind === 'ipynb') text += JSON.stringify(JSON.parse(text));
  } catch {
    return kind === 'ipynb' ? wrong : `A .${kind} file has to be text in UTF-8.`;
  }
  if (text.includes('\0')) return wrong;
  const opens = sourceFromFile(name, bytes.slice().buffer as ArrayBuffer)?.kind;
  if (opens === 'pdf' || opens === 'image' || opens === 'docx') return wrong;
  return LIVE.test(text) || LIVE.test(plain(text)) || actives(text).length ? NO_ACTIVES : null;
}

/** Why a file can't have this name, or null. */
function unfitKind(name: string): string | null {
  if (isNoteName(name)) return 'Markdown and text notes are made with create_document and changed with edit_document.';
  const kind = kindOf(name);
  if (!kind) return 'The name needs the file’s extension, such as “.pdf”.';
  if (!KINDS.includes(kind)) return `Files that end in .${kind} can’t be saved here. These can: ${KINDS.join(', ')}.`;
  if (configures(name)) return `A file called “${name}” would set up a program, so only the person can make or change one.`;
  return givesInstructions(name) ? `A file called “${name}” would tell AI agents what to do, so only the person can make or change one.` : null;
}

/** The bytes of a call: of its text, or of its base64; a string says what is wrong. */
export function sentBytes(text: unknown, base64: unknown): Uint8Array | string {
  if ((typeof text === 'string') === (typeof base64 === 'string')) return 'Give the file either as text or as base64.';
  if (typeof text === 'string') return new TextEncoder().encode(text);
  try {
    const raw = atob((base64 as string).replace(/\s+/g, ''));
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    return 'The base64 can’t be read. It may have been cut short.';
  }
}

const sizeOf = (bytes: Uint8Array): string => `${bytes.length} bytes`;
const pageNote = (name: string): string => (/^x?html?$/.test(kindOf(name)) ? '\n  As a web page from outside, it can’t read the person’s documents until they open it in Golem Docs and choose Mark as Mine.' : '');

/** Saves a new file in a folder that is there. */
export async function saveNewFile(env: Env, userId: string, origin: string, library: Library, path: string, bytes: Uint8Array, later: Defer): Promise<Outcome> {
  const db = await existingUserDb(env, userId);
  if (!db) return refused('This account has no documents yet.');
  const given = (path.split('/').pop() ?? '').trim();
  const kind = unfitKind(given);
  if (kind) return refused(kind);
  const place = await placeFor(env, userId, db, library, path, given, 'file');
  if ('refused' in place) return place;
  // (The place it came to, not the path as it was written: "/Scripts/" and "Scripts /" are it too.)
  if (inScripts(place.at) || inHidden(place.at)) return refused('That place can’t be used.');
  const wrong = await unfitFile(given, bytes);
  if (wrong) return refused(wrong);
  try {
    const url = new URL(`https://golemdocs.internal/api/documents?${new URLSearchParams({ name: given, ...(place.id ? { folder: place.id } : {}) })}`);
    const made = (await (await handleDocuments(new Request(url, { method: 'POST', body: bytes }), env, userId, url, { collection: 'documents', outside: true }, later)).json()) as { id: string; updatedAt: number };
    await wrote(env, userId, made.id, 0, made.updatedAt);
    return { done: `Saved “${place.at}” (${sizeOf(bytes)}).\n  id: ${made.id}\n  ${browserLink(origin, made.id)}\n  version: ${made.updatedAt}${pageNote(given)}` };
  } catch (error) {
    return error instanceof HttpError ? refused(why(error)) : unsure(error, 'Look for it with list_documents');
  }
}

/** Saves a file over one that is there, of the same kind, whose version before is kept. Only over the version that was read: nobody's newer work is replaced. */
export async function replaceFile(env: Env, userId: string, doc: LibraryDocument, version: number, bytes: Uint8Array, later: Defer): Promise<Outcome> {
  const db = await existingUserDb(env, userId);
  const live = await db?.first<Live & { folder_id: string | null; name: string; outside: number | null }>('SELECT * FROM documents WHERE id = ?', [doc.id]);
  if (!db || !live || live.encrypted) return refused('There is no such document.');
  const at = pathOf(doc);
  const kind = unfitKind(live.name);
  if (kind) return refused(kind);
  if (inScripts(at) || inHidden(at)) return refused('That place can’t be used.');
  if (live.updated_at !== version) return refused('The document has been changed since that version. Look at it again first.');
  if (await othersSee(env, userId, db, live.id, live.folder_id)) return refused(`“${at}” can be seen by other people (it, or a folder it is in, is shared or public), so it can’t be changed here.`);
  const wrong = await unfitFile(live.name, bytes);
  if (wrong) return refused(wrong);
  const file = await openDocument(env, live.r2_key, userId, live.id);
  if (!file) return refused('The document’s file is missing.');
  await file.body.cancel().catch(() => {});
  const etag = file.etag.replace(/^"|"$/g, '');
  /** The file there now. */
  const there = async () => {
    const object = await env.FILES.get(live.r2_key);
    return object && { etag: object.etag, mine: same(new Uint8Array(await new Response(object.body).arrayBuffer()), bytes) };
  };
  const url = new URL(`https://golemdocs.internal/api/documents/${live.id}?base=${live.updated_at}`);
  const save = (madeFrom: string) => handleDocuments(new Request(url, { method: 'PUT', body: bytes }), env, userId, url, { collection: 'documents', id: live.id, madeFrom, outside: true }, later);

  let from = etag;
  // (One of another size than its row says was never kept, which is how `keepBefore` tells.)
  let startedAt = file.size !== live.size ? 'half-saved' as const : await keepBefore(env, userId, db, live, etag);
  if (startedAt === 'half-saved') {
    // A save has written the file and not its row. One of this very file, whose answer was lost, is finished by sending it again; the version before it is kept already.
    const now = await there();
    if (!now?.mine) return refused('The document is being saved somewhere else. Look at it again in a moment.');
    from = now.etag;
    startedAt = live.updated_at;
  }
  if (startedAt === null) return refused('The version before could not be kept, so the file was not replaced. The account may be full, or the document is being saved somewhere else.');
  let saved: Response;
  try {
    saved = await save(from).catch(async (error) => {
      const now = error instanceof HttpError ? null : await there();
      // It stopped between the file and its row: the same save again finishes it.
      if (now?.mine) return save(now.etag);
      throw error;
    });
  } catch (error) {
    // (Refused, unless the file went in and another save's row came before its own.)
    return error instanceof HttpError && !(await there())?.mine ? refused(why(error)) : unsure(error, 'Look at the document again');
  }
  if (!(await there())?.mine) return unsure(new Error('written over'), 'Look at the document again');
  const { updatedAt } = (await saved.json()) as { updatedAt: number };
  await wrote(env, userId, live.id, startedAt, updatedAt);
  return { done: `Replaced “${at}” (${sizeOf(bytes)}). How it was before is in its Version History.\n  version: ${updatedAt}${pageNote(live.name)}` };
}
