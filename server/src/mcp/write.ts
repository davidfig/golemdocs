// What the connector for AI apps may change (docs/mcp-server.md, Writing): the text of the person's own notes, new notes, and
// moving a document to the trash. Never in a place other people can see, never without keeping the version before, and never for good.
//
// A change is saved by the same code as one from the app (handleDocuments), so the checks on encryption, live editing, a change made
// elsewhere and the account's space are the same ones.

import type { Env } from '../cf.ts';
import { handleDocuments } from '../documents.ts';
import { openDocument, readDocument } from '../fileStore.ts';
import { ancestry, listFolders, type FolderLink } from '../folderShares.ts';
import { cleanName, HttpError } from '../http.ts';
import { historyKey } from '../keys.ts';
import { hasSync } from '../subscriptions.ts';
import { existingUserDb, type UserDb } from '../userDb.ts';
import { checkpoint, removeVersions, type Live, type VersionRow } from '../versions.ts';
import { editText, isConversation, isConversationFile, isLiveSourceName, type PassageEdit } from './appFormats.js';
import { browserLink, samePath } from './links.ts';
import { pathOf, type Library, type LibraryDocument } from './library.ts';
import { isMarkdownName, isNoteName, appNote, newNote, openNote } from './note.ts';
import { put, restStays, sectionOf, withSection } from './sections.ts';

export const MAX_EDITS = 20;
/** Characters one call may send, and a note may have: reading some Markdown takes time that grows with the square of its length. */
export const MAX_SENT = 60_000;
const MAX_NOTE = { markdown: 150_000, text: 400_000 };
/** Cells the tables of a note may come to. A row is filled up to the header's width, so a few characters could ask for millions. */
const MAX_CELLS = 5_000;
const MAX_LISTS = 500;
/** The longest paragraph with link references, times the links there could be to them. */
const MAX_REFERENCED = 10_000_000;
const MAX_NAME = 120;
const MAX_NAME_BYTES = 200;
const MAX_NOTE_BYTES = 10 * 1024 * 1024;
/** The version from before a run of the connector's changes has a name, because named versions aren't thinned out with age. */
export const BEFORE = 'Before Claude’s changes';
/** Of those, this many a document: named versions are limited to 100, and the person's own must not be pushed out. */
const MAX_BEFORE = 10;
/** Of the versions between Claude's own steps, how many are kept: more would push out the person's older ones (versionPolicy.ts). */
const KEPT_STEPS = 3;
/** A change made elsewhere at the same moment: the edit is tried on the new text. */
const TRIES = 3;

/** What to tell the model: done, or why not (then nothing was changed). */
export type Outcome = { done: string } | { refused: string };

/** What to do to a note: passages and its end, or one of the others. */
export interface Change {
  edits?: readonly PassageEdit[];
  append?: string;
  /** The whole new text. */
  content?: string;
  /** All that is under a heading. */
  section?: { heading: string; content: string };
  /** More under a heading, before the next one. */
  under?: { heading: string; text: string };
}

/** What a change came to: what there was is given to put it back with, should another of the same call fail. */
export interface Written {
  done: string;
  version: number;
  /** Of the file it was saved as. */
  etag: string;
  /** The version it was made from, which is kept. */
  from: number;
  startedAt: number;
}
/** The change would go through, on this version. */
export interface Ready {
  ready: number;
  /** Characters read and written for it. */
  size: number;
}
export type Defer = ((work: Promise<unknown>) => void) | undefined;

export const refused = (why: string): { refused: string } => ({ refused: `${why} Nothing was changed.` });
/** When it can't be told whether it was done: trying again blindly could do it twice. */
export const unsure = (error: unknown, check: string): { refused: string } => {
  console.error('a change by the connector failed:', error instanceof Error ? error.name : 'unknown error');
  return { refused: `Golem Docs could not confirm whether this was done. ${check} before trying again.` };
};

/** Names (without the extension) that AI agents, and the app's own chat (Project.md), take instructions from. */
const INSTRUCTIONS = /^(?:agents?(?:\.(?:override|local))?|claude(?:\.local)?|codex|crush|gemini|qwen|warp|skill|copilot-instructions|project|project template)$/;

/** Whether an agent would obey what is in a file of this name. The vault writes notes to disk, where one with a shell may be working. */
export const givesInstructions = (name: string): boolean => INSTRUCTIONS.test(name.normalize('NFKC').toLowerCase().replace(/\p{Default_Ignorable_Code_Point}/gu, '').trim().replace(/\.[a-z]+$/, '').trim());

/** The parts of a text that make the app do something: a live block, which copies from other documents, an embed that becomes one, and a script's button. */
const actives = (text: string): string[] => [
  ...(text.match(/golem:live[^>]*|@run:[^\]\n]*/gi) ?? []),
  ...[...text.matchAll(/!\[\[([^\]\n]+)\]\]/g)].map((m) => m[1]!).filter((source) => isLiveSourceName(source.split('|')[0]!)),
];

/** Whether `text` has a live part that `before` doesn't. */
function addsActive(text: string, before: string): boolean {
  const there = actives(before);
  return actives(text).some((active) => {
    const at = there.indexOf(active);
    if (at >= 0) there.splice(at, 1);
    return at < 0;
  });
}

/** Why the text can't be a note's as the app would read it (one too large to open here again, or with a live part that was escaped), or null. */
async function unfitRead(name: string, text: string, before: string): Promise<string | null> {
  if (!isMarkdownName(name)) return null;
  const read = async (t: string) => (await openNote(await appNote(name, t), name))?.text;
  const now = await read(text);
  if (now === undefined) return TOO_LONG;
  if (!actives(now).length) return null;
  // The text before is built only when there is something to compare, and it is no larger than a new one may be.
  return addsActive(now, (tooMuch(before) ? undefined : await read(before)) ?? '') ? NO_ACTIVES : null;
}

/** The most cells the tables in the text could come to: in each run of lines, the widest one's times the lines. */
export function tableCells(text: string): number {
  let sum = 0;
  let widest = 1;
  let lines = 0;
  // Lines and blank ones as the app's reader has them: a lone \r ends a line, and only spaces and tabs are blank.
  for (const line of [...text.split(/\r\n?|\n/), '']) {
    if (/[^ \t]/.test(line)) {
      lines++;
      widest = Math.max(widest, line.split('|').length);
      continue;
    }
    if (widest > 1) sum += widest * lines;
    widest = 1;
    lines = 0;
  }
  return sum;
}

/** Whether building the Markdown would take memory out of proportion to its length: tables, separate lists, and a long reference used over and over. */
export function tooMuch(text: string): boolean {
  if (tableCells(text) > MAX_CELLS) return true;
  let lists = 0;
  let inList = false;
  for (const line of text.split(/\r\n?|\n/)) {
    const item = LIST_ITEM.test(line);
    if (item && !inList) lists++;
    if (item || line.trim()) inList = item || (inList && /^\s/.test(line));
  }
  if (lists > MAX_LISTS) return true;
  const longest = text.split(/\n[ \t]*\n/).reduce((most, part) => (/^[\s>]*\[[^\]]+\]:/m.test(part) ? Math.max(most, part.length) : most), 0);
  return longest * (text.split('[').length - 1) > MAX_REFERENCED;
}

const TOO_LONG = 'The document, or a table in it, would be too long.';
const NO_ACTIVES = 'Live blocks and script buttons can’t be added or changed here.';

/** Why this text can't be a note's, or null. `before` is what is there now. */
function unfit(text: string, before: string, markdown: boolean): string | null {
  if (text.length > (markdown ? MAX_NOTE.markdown : MAX_NOTE.text) || (markdown && tooMuch(text))) return TOO_LONG;
  // Kept as text, one would open as a chat, with turns nobody had.
  if (text.includes('\0')) return 'The text has a character in it that a note can’t hold (a zero).';
  // (The app tells one by the start of its file, and reads all of it when it is opened.)
  const chat = (t: string) => isConversation(t.replace(/^\ufeff/, '')) || isConversationFile('x.md', new TextEncoder().encode(t));
  if (markdown && chat(text) && !chat(before)) return 'A conversation with an AI model can only be made in the app.';
  return addsActive(text, before) ? NO_ACTIVES : null;
}

/** Whether anyone else can see what is in the document, or in the folder: shared with someone, or by a public link, itself or a folder around it. */
export async function othersSee(env: Env, userId: string, db: UserDb, documentId: string | null, folderId: string | null): Promise<boolean> {
  const folders = new Map((await listFolders<FolderLink>(db)).map((f) => [f.id, f]));
  const around = new Set(ancestry(folders, folderId));
  const rows = (sql: string, id: string) => env.DIRECTORY.prepare(sql).bind(id).all<{ at: string }>().then((r) => r.results);
  const [people, links, given, open] = await Promise.all([
    rows('SELECT folder_id AS at FROM folder_shares WHERE owner_id = ?', userId),
    rows('SELECT folder_id AS at FROM folder_links WHERE owner_id = ?', userId),
    documentId === null ? [] : rows('SELECT doc_id AS at FROM shares WHERE doc_id = ? LIMIT 1', documentId),
    documentId === null ? [] : rows('SELECT doc_id AS at FROM public_links WHERE doc_id = ?', documentId),
  ]);
  return given.length > 0 || open.length > 0 || [...people, ...links].some((row) => around.has(row.at));
}

/** Why the app's own save said no, for the model. */
export function why(error: unknown): string {
  if (!(error instanceof HttpError)) throw error;
  if (error.status === 423) return 'Several people are editing this document right now.';
  if (error.status === 507) return 'The account is full.';
  if (error.status === 409) return error.code === 'encrypted' ? 'This document is being encrypted.' : 'The document keeps being changed somewhere else at the same time. Read it again and retry.';
  if (error.status === 404) return 'The document has just been deleted.';
  return 'Golem Docs did not accept the change.';
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

/** Whether the version kept under the live file's number is what the live file holds. A save elsewhere writes the file, then the number. */
async function isKept(env: Env, userId: string, live: Live): Promise<boolean> {
  const [kept, file] = await Promise.all([historyKey(userId, live.id, live.updated_at), live.r2_key].map(async (key) => {
    const object = await env.FILES.get(key);
    return object && new Uint8Array(await new Response(object.body).arrayBuffer());
  }));
  return !!kept && !!file && same(kept, file);
}

/**
 * Keeps the document as it is now; null when it couldn't be kept, and 'half-saved' when the file isn't the one its row is of. Otherwise the version this run of Claude's changes started from: every
 * later one is Claude's own text.
 */
async function keepBefore(env: Env, userId: string, db: UserDb, live: Live, etag: string): Promise<number | 'half-saved' | null> {
  const last = await env.DIRECTORY.prepare('SELECT started_at, updated_at FROM mcp_written WHERE user_id = ? AND document_id = ?').bind(userId, live.id).first<{ started_at: number; updated_at: number }>();
  const kept = await db.first<VersionRow>('SELECT * FROM versions WHERE doc_id = ? AND version = ?', [live.id, live.updated_at]);
  if (kept && !(await isKept(env, userId, live))) return 'half-saved';
  if (last?.updated_at === live.updated_at) {
    // Claude's own last text: an ordinary version is enough, since the one from before it started is there. Only a few steps are kept,
    // and the older ones of Claude's own go, so a long run doesn't push the person's older versions out.
    if (!(await checkpoint(env, userId, db, live, { force: true, etag }))) return null;
    const steps = await db.all<VersionRow>('SELECT * FROM versions WHERE doc_id = ? AND version > ? AND name IS NULL AND pinned = 0 ORDER BY version DESC', [live.id, last.started_at]);
    await removeVersions(env, userId, db, live.id, steps.slice(KEPT_STEPS));
    return last.started_at;
  }
  // Under a name of the person's own already.
  if (kept?.name) return live.updated_at;
  if (!(await checkpoint(env, userId, db, live, { force: true, name: BEFORE, etag }))) return null;
  await db.run(
    'UPDATE versions SET name = NULL WHERE doc_id = ? AND name = ? AND version NOT IN (SELECT version FROM versions WHERE doc_id = ? AND name = ? ORDER BY version DESC LIMIT ?)',
    [live.id, BEFORE, live.id, BEFORE, MAX_BEFORE],
  );
  return live.updated_at;
}

/** Notes that this version of the document is Claude's (see `keepBefore`). The change is saved by now: failing here only means the next one is taken to start a new run. */
async function wrote(env: Env, userId: string, id: string, startedAt: number, updatedAt: number): Promise<void> {
  try {
    await env.DIRECTORY.prepare('INSERT INTO mcp_written (user_id, document_id, started_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, document_id) DO UPDATE SET started_at = excluded.started_at, updated_at = excluded.updated_at')
      .bind(userId, id, startedAt, updatedAt)
      .run();
  } catch (error) {
    console.error('noting a change by the connector failed:', error instanceof Error ? error.name : 'unknown error');
  }
}

const LIST_ITEM = /^\s*(?:[-*+]|\d{1,9}[.)])\s/;

/** `text` with more after it: as a paragraph of its own in Markdown, unless both are items of a list. */
export function appended(text: string, more: string, markdown: boolean): string {
  const before = text.trimEnd();
  const last = before.slice(before.lastIndexOf('\n') + 1);
  const gap = !before ? '' : markdown && !(LIST_ITEM.test(last) && LIST_ITEM.test(more)) ? '\n\n' : '\n';
  return `${before}${gap}${more.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd()}\n`;
}

/** Whether the text ends inside a code block that was never closed. */
function leftOpen(text: string): boolean {
  let fence = '';
  for (const line of text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (!mark) continue;
    if (!fence) fence = mark[1]!;
    else if (mark[1]!.startsWith(fence) && !mark[2]!.trim()) fence = '';
  }
  return fence !== '';
}

/** Whether `after` still has all of `before` but the paragraphs the change to `wanted` was in. A code fence left open would swallow what follows it. */
export function restKept(before: string, wanted: string, after: string): boolean {
  if (leftOpen(wanted) && !leftOpen(before)) return false;
  // The paragraphs between two edits: those the change leaves as they are have to be in the result, in the same order.
  const wantedParts = wanted.split('\n\n');
  const afterParts = after.trimEnd().split('\n\n');
  let w = 0;
  let a = 0;
  for (const part of before.trimEnd().split('\n\n')) {
    const at = wantedParts.indexOf(part, w);
    if (at < 0) continue;
    w = at + 1;
    a = afterParts.indexOf(part, a) + 1;
    if (!a) return false;
  }
  const most = Math.min(before.length, wanted.length);
  let head = 0;
  while (head < most && before[head] === wanted[head]) head++;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === wanted[wanted.length - 1 - tail]) tail++;
  const from = before.lastIndexOf('\n\n', head);
  const to = before.indexOf('\n\n', before.length - tail);
  return after.startsWith(from < 0 ? '' : before.slice(0, from)) && after.trimEnd().endsWith(to < 0 ? '' : before.slice(to).trimEnd());
}

/** What the app's own document could not keep as it was sent, for the model to know and tell: the lines of it that aren't there. */
export function keptOtherwise(wanted: string, after: string, made = false): string {
  const there = new Set(after.split('\n').map((line) => line.trim()));
  const lost = wanted.split('\n').filter((line) => line.trim() && !there.has(line.trim()));
  if (!lost.length) return '';
  const shown = lost.slice(0, 5).map((line) => `\n  > ${line.trim().slice(0, 120)}`).join('');
  return `\n  Not kept quite as sent: ${made ? 'text that starts like another kind of file is kept as a document of the app’s own' : 'this note is a document of the app’s own by now (saved in it, or made here before 2027)'}, which can’t hold everything Markdown can (a code block’s language, a line break alone, a comment). Read it again to see how it is now. ${lost.length === 1 ? 'This line is' : 'These lines are'} different:${shown}${lost.length > 5 ? `\n  and ${lost.length - 5} more` : ''}`;
}

const PROBLEMS = {
  notFound: 'is not in the document as quoted. Read the document again and quote it exactly, with its Markdown.',
  many: 'is in the document more than once. Quote more of what is around it.',
  overlap: 'overlaps another one. Make them one edit.',
  repeats: 'would repeat a line that is already elsewhere in the document. Quote everything being rewritten.',
};

const OTHERS = 'That would change other parts of the document too (an unclosed code block, for example).';
const CHANGED = 'The document has changed since you read it. Read it again, and make the change to what it is now.';

/** The text a change makes of a note's, or why it can't be made. */
async function changed(text: string, change: Change, markdown: boolean): Promise<{ text: string } | { wrong: string }> {
  if (change.content !== undefined) return { text: `${change.content.trimEnd()}\n` };
  const part = change.section ?? change.under;
  if (part) {
    if (!markdown) return { wrong: 'Only Markdown notes have headings.' };
    // Before any of it is built, here and below: a small table can come to millions of cells.
    const long = (t: string) => t.length > MAX_NOTE.markdown || tooMuch(t);
    if (long(text) || long(change.section?.content ?? change.under!.text)) return { wrong: TOO_LONG };
    const section = await sectionOf(text, part.heading);
    if (typeof section === 'string') return { wrong: section };
    // As for the end of a note: an item goes on with the list there.
    const end = change.section ? section.end : section.ownEnd;
    const made = change.section ? await withSection(text, section, change.section.content) : put(text, section.from, section.ownEnd, appended(text.slice(section.from, section.ownEnd).replace(/^(?:[ \t]*\n)+/, ''), change.under!.text, true).trimEnd());
    if (long(made)) return { wrong: TOO_LONG };
    return (await restStays(text, made, section.from, end)) ? { text: made } : { wrong: OTHERS };
  }
  const edits = change.edits ?? [];
  const edited = edits.length ? editText(text, edits) : { text };
  if ('fail' in edited) return { wrong: `${edits.length > 1 ? `Passage ${edited.at + 1}` : 'The passage'} ${PROBLEMS[edited.fail]}` };
  return { text: change.append?.trim() ? appended(edited.text, change.append, markdown) : edited.text };
}

/**
 * Changes a note. With a `version`, only that one: a document changed since is refused. `dry` does everything but save, to know
 * whether it would go through.
 */
export async function editNote(env: Env, userId: string, doc: LibraryDocument, change: Change, version: number | undefined, later: Defer): Promise<Written | { refused: string }>;
export async function editNote(env: Env, userId: string, doc: LibraryDocument, change: Change, version: number | undefined, later: Defer, dry: true): Promise<Ready | { refused: string }>;
export async function editNote(env: Env, userId: string, doc: LibraryDocument, change: Change, version: number | undefined, later: Defer, dry = false): Promise<Written | Ready | { refused: string }> {
  const db = await existingUserDb(env, userId);
  if (!db) return refused('There is no such document.');
  if (!isNoteName(doc.name)) return refused(`Only Markdown and text notes can be changed here, and “${doc.name}” is neither.`);
  if (givesInstructions(doc.name)) return refused(`“${doc.name}” tells AI agents what to do, so only the person can change it.`);
  let finished = false;
  let sent = false;
  for (let tries = 1; ; tries++) {
    // The row before the file, so a save in between is noticed: the version no longer matches.
    const live = await db.first<Live & { folder_id: string | null; name: string }>('SELECT * FROM documents WHERE id = ?', [doc.id]);
    if (!live || live.encrypted || givesInstructions(live.name)) return refused('There is no such document.');
    if (version !== undefined && live.updated_at !== version) return refused(CHANGED);
    if (await othersSee(env, userId, db, live.id, live.folder_id)) return refused(`“${pathOf(doc)}” can be seen by other people (it, or a folder it is in, is shared or public), so it can’t be changed here.`);
    const file = await openDocument(env, live.r2_key, userId, live.id);
    if (!file) return refused('The document’s file is missing.');
    if (file.size > MAX_NOTE_BYTES) return (await file.body.cancel().catch(() => {}), refused('This document is too large to change here.'));
    const etag = file.etag.replace(/^"|"$/g, '');
    const stored = new Uint8Array(await new Response(file.body).arrayBuffer());
    const note = await openNote(stored, live.name);
    if (!note) return refused('This document is too large to change here, or isn’t kept as a note.');

    const made = await changed(note.text, change, isMarkdownName(live.name));
    if ('wrong' in made) return refused(made.wrong);
    const wanted = made.text;
    const wrong = unfit(wanted, note.text, isMarkdownName(live.name));
    if (wrong) return refused(wrong);
    const misread = await unfitRead(live.name, wanted, note.text);
    if (misread) return refused(misread);
    const bytes = await note.with(wanted);
    const after = (await openNote(bytes, live.name))?.text;
    if (after === undefined) return refused('The document would be too long.');
    if (!restKept(note.text, wanted, after)) return refused(OTHERS);
    if (after === note.text) return refused('The document already reads like that.');
    if (dry) return { ready: live.updated_at, size: Math.max(note.text.length, wanted.length) };

    const url = new URL(`https://golemdocs.internal/api/documents/${doc.id}?base=${live.updated_at}`);
    // Only over the file it was made from: anything else there is a save from elsewhere, whose row may not have changed yet.
    const save = (body: Uint8Array, madeFrom: string) => handleDocuments(new Request(url, { method: 'PUT', body }), env, userId, url, { collection: 'documents', id: doc.id, madeFrom }, later);

    const startedAt = await keepBefore(env, userId, db, live, etag);
    if (startedAt === 'half-saved' && (tries < TRIES || !finished)) {
      // A save, from elsewhere or an earlier one of these, has written the file and not its row. Given time it finishes; one that was cut
      // short is finished here, by saving the same file again, so that its text is a version of its own before it is changed.
      if (tries < TRIES) await new Promise((resolve) => setTimeout(resolve, 200));
      else {
        finished = true;
        tries = 0;
        await save(stored, etag).catch((error) => console.error('finishing a save failed:', error instanceof Error ? error.name : 'unknown error'));
      }
      continue;
    }
    if (typeof startedAt !== 'number') return refused('The version before the change could not be kept, so the change was not made. The account may be full, or the document is being saved somewhere else.');
    let saved: Response;
    try {
      saved = await save(bytes, etag).catch(async (error) => {
        if (error instanceof HttpError) throw error;
        // It may have stopped between the file and its row. If the file there is this one, the same save again finishes it.
        const there = await env.FILES.get(live.r2_key);
        const mine = there && same(new Uint8Array(await new Response(there.body).arrayBuffer()), bytes);
        if (mine) sent = true;
        return save(bytes, mine ? there.etag : etag);
      });
    } catch (error) {
      if (!(error instanceof HttpError)) return unsure(error, 'Read the document again');
      // The first try may have been whole, and the text be there already.
      if (sent) return unsure(error, 'Read the document again');
      if (tries < TRIES && error.status === 409 && error.code !== 'encrypted') continue;
      return refused(why(error));
    }
    // A save from elsewhere can still have come in between the file and its row: then what is there is not Claude's.
    const there = await env.FILES.get(live.r2_key);
    if (!there || !same(new Uint8Array(await new Response(there.body).arrayBuffer()), bytes)) return unsure(new Error('written over'), 'Read the document again');
    const { updatedAt } = (await saved.json()) as { updatedAt: number };
    await wrote(env, userId, doc.id, startedAt, updatedAt);
    return { done: `Changed “${pathOf(doc)}”. How it was before is in its Version History.\n  version: ${updatedAt}${note.app ? keptOtherwise(wanted, after) : ''}`, version: updatedAt, etag: there.etag, from: live.updated_at, startedAt };
  }
}

/** One that isn't shown here has the name: not said. */
export const TAKEN = 'That name can’t be used there. Pick another one.';

/** Why a document or a folder can't have this name, or null. */
export function unfitName(name: string): string | null {
  if (name.startsWith('.')) return 'A name can’t start with a dot here.';
  if (/[\\/\u0000-\u001f\u007f]/.test(name)) return 'A name can’t have a slash, a backslash or a control character in it.';
  // Characters that hide or turn others round; the joiners in emoji and in Persian and Indic words are ordinary.
  if (/[\u2028\u2029]|\p{Cf}/u.test(name.replace(/[\u200c\u200d]/g, ''))) return 'The name has a character that can’t be seen, or that turns the text around it.';
  // The vault cuts long names short, which could leave another extension at the end.
  if (name.length > MAX_NAME || new TextEncoder().encode(name).length > MAX_NAME_BYTES) return 'That name is too long.';
  return null;
}

export async function createNote(env: Env, userId: string, origin: string, library: Library, path: string, content: string, later: Defer, dry = false): Promise<{ done: string; id: string } | { refused: string }> {
  const db = await existingUserDb(env, userId);
  if (!db) return refused('This account has no documents yet.');
  const parts = path.split('/').map((p) => p.trim()).filter(Boolean);
  const given = cleanName(parts.pop() ?? null);
  if (!given) return refused('Give the note’s path, such as "Recipes/Lentil soup.md".');
  const name = isNoteName(given) ? given : `${given}.md`;
  if (/[\\\u0000-\u001f\u007f]/.test(path)) return refused('A path can’t have a backslash or a control character in it.');
  const unusable = unfitName(name);
  if (unusable) return refused(unusable);
  if (givesInstructions(name)) return refused(`A document called “${name}” would tell AI agents what to do, so only the person can make one.`);
  // "Page.html" would become "Page.html.md": more likely a kind of file that can't be made here.
  if (!isNoteName(given) && /\.[a-z][a-z0-9]{1,4}$/i.test(given)) return refused('Only Markdown (.md) and text (.txt) notes can be made here.');
  const folder = parts.join('/');
  const place = folder ? library.places.find((f) => f.path.toLowerCase() === folder.toLowerCase()) : { id: null, path: '' };
  if (!place) return refused(`There is no folder “${folder}” that can be used here. Pick one from list_documents, make it with create_folder if the person wants it, or leave the folder out.`);
  const at = place.path ? `${place.path}/${name}` : name;
  if (library.documents.some((d) => pathOf(d).toLowerCase() === at.toLowerCase())) return refused(`“${at}” is already there. Change it with edit_document, or use another name.`);
  const taken = (await listFolders<FolderLink & { name: string }>(db)).find((f) => f.parent_id === place.id && samePath(f.name, name));
  if (taken) return refused(library.places.some((p) => p.id === taken.id) ? `There is a folder “${at}” already, and a note can’t have the same name beside it. Use another one.` : TAKEN);
  if (await othersSee(env, userId, db, null, place.id)) return refused(`Other people can see what is in “${place.path}” (it, or a folder around it, is shared or public), so nothing can be added there.`);
  const wrong = unfit(content, '', isMarkdownName(name));
  if (wrong) return refused(wrong);
  const misread = await unfitRead(name, content, '');
  if (misread) return refused(misread);
  const bytes = await newNote(name, content);
  const kept = await openNote(bytes, name);
  if (dry) return { done: at, id: '' };
  try {
    const url = new URL(`https://golemdocs.internal/api/documents?${new URLSearchParams({ name, ...(place.id ? { folder: place.id } : {}) })}`);
    const made = (await (await handleDocuments(new Request(url, { method: 'POST', body: bytes }), env, userId, url, { collection: 'documents' }, later)).json()) as { id: string; updatedAt: number };
    await wrote(env, userId, made.id, 0, made.updatedAt);
    return { done: `Made “${at}”.\n  id: ${made.id}\n  ${browserLink(origin, made.id)}\n  version: ${made.updatedAt}${kept?.app ? keptOtherwise(content, kept.text, true) : ''}`, id: made.id };
  } catch (error) {
    if (!(error instanceof HttpError)) return unsure(error, 'Look for it with list_documents');
    return refused(why(error));
  }
}

/** Moves one document to the trash, where the person can restore it for 30 days. The trash itself is out of the connector's reach. */
export async function trashDocument(env: Env, userId: string, doc: LibraryDocument, name: string, later: Defer): Promise<Outcome> {
  const db = await existingUserDb(env, userId);
  const live = await db?.first<{ name: string; encrypted: number | null; folder_id: string | null }>('SELECT * FROM documents WHERE id = ?', [doc.id]);
  if (!db || !live || live.encrypted) return refused('There is no such document.');
  // Restoring needs a subscription, so without one it would be gone.
  if (!(await hasSync(env, userId))) return refused('The subscription has ended, so it could not be restored from the trash.');
  // The id alone could be another document's, mixed up.
  if (name.trim().toLowerCase() !== live.name.trim().toLowerCase()) return refused(`That id is of “${live.name}”, not “${name}”.`);
  // Deleting ends its shares and links, which restoring doesn't bring back, and others would lose it.
  if (await othersSee(env, userId, db, doc.id, live.folder_id)) return refused(`“${pathOf(doc)}” can be seen by other people (it, or a folder it is in, is shared or public), so it can’t be deleted here.`);
  try {
    const url = new URL(`https://golemdocs.internal/api/documents/${doc.id}`);
    await handleDocuments(new Request(url, { method: 'DELETE' }), env, userId, url, { collection: 'documents', id: doc.id }, later);
  } catch (error) {
    if (!(error instanceof HttpError)) return unsure(error, 'Look for it with list_documents');
    return refused(why(error));
  }
  return { done: `Moved “${pathOf(doc)}” to the trash. The person can restore it in Golem Docs for 30 days.` };
}

/** Changes and new notes one call may make: each takes over a dozen requests to the accounts' databases, which are limited for all accounts together. */
export const MAX_CHANGES = 10;
/** Characters the notes one call changes may have together: the server's time has to do for trying them all and making them. */
const MAX_TOGETHER = 250_000;

export type Writing = { doc: LibraryDocument; change: Change; version: number | undefined } | { path: string; content: string };

/**
 * Several changes and new notes, all or none. There is no transaction over several files, so each is tried without saving first, which
 * finds nearly everything that can be wrong; then they are made, each on the very version it was tried on; and if one fails all the same, those
 * made before it are put back. What can't be put back is said. (A server that stops in the middle leaves those it had made.)
 */
export async function writeAll(env: Env, userId: string, origin: string, library: Library, writings: readonly Writing[], later: Defer): Promise<Outcome> {
  const which = (i: number) => (writings.length > 1 ? `Change ${i + 1}: ` : '');
  const versions: number[] = [];
  let size = 0;
  const paths = new Set<string>();
  for (const [i, writing] of writings.entries()) {
    if ('path' in writing) {
      const tried = await createNote(env, userId, origin, library, writing.path, writing.content, later, true);
      if ('refused' in tried) return { refused: which(i) + tried.refused };
      if (paths.has(tried.done.toLowerCase())) return refused(`${which(i)}“${tried.done}” is made twice.`);
      paths.add(tried.done.toLowerCase());
      versions.push(0);
      continue;
    }
    const tried = await editNote(env, userId, writing.doc, writing.change, writing.version, later, true);
    if ('refused' in tried) return { refused: which(i) + tried.refused };
    versions.push(tried.ready);
    if ((size += tried.size) > MAX_TOGETHER) return refused('These notes are too long to change together. Change fewer at once.');
  }

  const made: { said: string; undo: () => Promise<Undone>; name: string }[] = [];
  for (const [i, writing] of writings.entries()) {
    let failed: string;
    try {
      if ('path' in writing) {
        const note = await createNote(env, userId, origin, library, writing.path, writing.content, later);
        if (!('refused' in note)) {
          made.push({ said: note.done, name: `“${writing.path}”`, undo: () => unmake(env, userId, note.id, later) });
          continue;
        }
        failed = note.refused;
      } else {
        const note = await editNote(env, userId, writing.doc, writing.change, versions[i], later);
        if (!('refused' in note)) {
          made.push({ said: note.done, name: `“${pathOf(writing.doc)}”`, undo: () => putBack(env, userId, writing.doc, note, later) });
          continue;
        }
        failed = note.refused;
      }
    } catch (error) {
      failed = unsure(error, 'Read the document again').refused;
    }
    if (!made.length) return { refused: which(i) + failed };
    const undone = new Map<Undone, string[]>([['back', []], ['theirs', []], ['gone', []], ['stuck', []]]);
    for (const one of made.reverse()) undone.get(await one.undo())!.push(one.name);
    const [back, theirs, gone, stuck] = (['back', 'theirs', 'gone', 'stuck'] as const).map((what) => undone.get(what)!) as [string[], string[], string[], string[]];
    return {
      refused: [
        `${which(i)}${failed.replace(/ Nothing was changed\.$/, '')} The others were made before it, and this is what became of them.`,
        ...(back.length ? [`Put back as they were (a new note is in the trash): ${back.join(', ')}. Read a note again before changing it: it has a new version.`] : []),
        ...(theirs.length ? [`Changed by someone else since, so left alone, and your change may still be in it: ${theirs.join(', ')}.`] : []),
        ...(gone.length ? [`Deleted by someone else since: ${gone.join(', ')}.`] : []),
        ...(stuck.length ? [`Could not be confirmed as put back, so your change may still be there: ${stuck.join(', ')}. Read again, and tell the person.`] : []),
      ].join('\n'),
    };
  }
  return { done: made.map((one) => one.said).join('\n\n') };
}

/** What became of a change taken back: undone, changed by someone else meanwhile (and left alone), or still there. */
type Undone = 'back' | 'theirs' | 'gone' | 'stuck';

/** Puts the text from before a change back, if the document is still as the change left it. */
async function putBack(env: Env, userId: string, doc: LibraryDocument, written: Written, later: Defer): Promise<Undone> {
  try {
    // From the version kept, rather than held all the while: ten notes' files are more than the server's memory.
    const before = await readDocument(env, historyKey(userId, doc.id, written.from), userId, doc.id, MAX_NOTE_BYTES);
    if (!before || before === 'too-large') return 'stuck';
    const url = new URL(`https://golemdocs.internal/api/documents/${doc.id}?base=${written.version}`);
    const saved = await handleDocuments(new Request(url, { method: 'PUT', body: before }), env, userId, url, { collection: 'documents', id: doc.id, madeFrom: written.etag }, later);
    await wrote(env, userId, doc.id, written.startedAt, ((await saved.json()) as { updatedAt: number }).updatedAt);
    return 'back';
  } catch (error) {
    console.error('putting a change back failed:', error instanceof Error ? error.name : 'unknown error');
    if (!(error instanceof HttpError) || error.code === 'encrypted') return 'stuck';
    return error.status === 404 ? 'gone' : error.status === 409 ? 'theirs' : 'stuck';
  }
}

/** Moves a note just made to the trash, if nobody has changed it since. */
async function unmake(env: Env, userId: string, id: string, later: Defer): Promise<Undone> {
  try {
    const db = await existingUserDb(env, userId);
    const ours = await env.DIRECTORY.prepare('SELECT updated_at FROM mcp_written WHERE user_id = ? AND document_id = ?').bind(userId, id).first<{ updated_at: number }>();
    const live = await db?.first<{ updated_at: number }>('SELECT updated_at FROM documents WHERE id = ?', [id]);
    if (!live) return 'gone';
    // Not noted as Claude's: it can't be told whose it is.
    if (!ours) return 'stuck';
    if (live.updated_at !== ours.updated_at) return 'theirs';
    const url = new URL(`https://golemdocs.internal/api/documents/${id}`);
    await handleDocuments(new Request(url, { method: 'DELETE' }), env, userId, url, { collection: 'documents', id }, later);
    return 'back';
  } catch (error) {
    console.error('removing a new note failed:', error instanceof Error ? error.name : 'unknown error');
    return 'stuck';
  }
}
