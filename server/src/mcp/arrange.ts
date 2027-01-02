// What the connector for AI apps may do to where things are (docs/mcp-server.md, Folders and moving): make folders, and move and rename
// documents and folders. As with every change it makes (write.ts): never anything other people can see, never into such a place, and by the
// same code as the app's own requests, so the checks there are the same ones.
//
// Nothing is ever replaced or put together: a name already taken in the place is refused. Links to what has moved aren't changed (the app does
// that for a move made in it); the answer says which notes may have one.

import type { Env } from '../cf.ts';
import { handleDocuments, listDocuments } from '../documents.ts';
import { handleFolders, MAX_FOLDER_DEPTH, type FolderRow } from '../folders.ts';
import { forgetFolders, listFolders } from '../folderShares.ts';
import { HttpError, perChunk } from '../http.ts';
import { sameFolderName } from '@golemdocs/ops';
import { hasSync } from '../subscriptions.ts';
import { existingUserDb, type UserDb } from '../userDb.ts';
import { samePath } from './links.ts';
import { pathOf, type Library, type LibraryDocument } from './library.ts';
import { givesInstructions, othersSee, refused, TAKEN, unfitName, unsure, why, type Defer, type Outcome } from './write.ts';

/** Folders one call may make. */
const MAX_NEW = 8;

const split = (path: string): string[] => path.split('/').map((p) => p.trim()).filter(Boolean);
/** The vault's scripts are the files in its top folder `Scripts` (client/src/live/scriptAddress.ts): being there is what makes a file run. */
export const inScripts = (path: string): boolean => /^scripts(?:\/|$)/i.test(path.trim());
/** Agents take settings and orders from folders such as `.claude`. */
export const inHidden = (path: string): boolean => split(path).some((part) => part.startsWith('.'));
const SEEN = 'can be seen by other people (it, something in it, or a folder around it is shared or public)';

interface Place {
  id: string | null;
  path: string;
}

/** The folder a path names; the top level for an empty one. A string says why it can't be used. */
function placeAt(library: Library, path: string): Place | string {
  const wanted = split(path).join('/').toLowerCase();
  if (!wanted) return { id: null, path: '' };
  const found = library.places.filter((f) => f.path.toLowerCase() === wanted);
  if (!found.length) return `There is no folder “${split(path).join('/')}” that can be used here. list_documents shows the folders, and create_folder makes one.`;
  if (found.length > 1) return `There is more than one folder “${found[0]!.path}”, so it can’t be told which is meant. The person can rename one in Golem Docs.`;
  return found[0]!;
}

const join = (folder: string, name: string): string => (folder ? `${folder}/${name}` : name);
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** The app's own request to make or change a folder. */
async function putFolder(env: Env, userId: string, db: UserDb, id: string, body: object): Promise<{ id: string; name: string }> {
  const request = new Request(`https://golemdocs.internal/api/folders/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  const response = await handleFolders(request, id, db, await hasSync(env, userId), (ids) => forgetFolders(env, userId, ids));
  return (await response.json()) as { id: string; name: string };
}

const NO_SYNC = 'The subscription has ended, so folders can’t be changed here.';

/** Makes the folders of a path that aren't there yet. */
export async function createFolder(env: Env, userId: string, library: Library, path: string): Promise<Outcome> {
  const db = await existingUserDb(env, userId);
  if (!db) return refused('This account has no documents yet.');
  const parts = split(path);
  if (!parts.length) return refused('Give the folder’s path, such as "Recipes/Soups".');
  if (parts.length > MAX_FOLDER_DEPTH) return refused('That is too many folders inside each other.');
  if (!(await hasSync(env, userId))) return refused(NO_SYNC);
  // As far as there are folders already; names match as paths do in the app ("My_Notes" is "My notes").
  const readable = new Set(library.places.map((p) => p.id));
  const every = await listFolders<FolderRow>(db);
  const folders = every.filter((f) => readable.has(f.id)).sort((a, b) => a.created_at - b.created_at);
  let at: string | null = null;
  let there = '';
  let next = 0;
  for (; next < parts.length; next++) {
    const found = folders.find((f) => f.parent_id === at && sameFolderName(f.name, parts[next]!));
    if (!found) break;
    at = found.id;
    there = join(there, found.name);
  }
  const missing = parts.slice(next);
  if (!missing.length) return { done: `“${there}” is there already.` };
  if (missing.length > MAX_NEW) return refused(`At most ${MAX_NEW} folders can be made at once.`);
  const unusable = missing.map(unfitFolder).find((reason) => reason !== null);
  if (unusable) return refused(unusable);
  if (inHidden(there)) return refused('That place can’t be used.');
  if (at !== null && (await othersSee(env, userId, db, null, at))) return refused(`“${there}” ${SEEN}, so nothing can be added there.`);
  // One that can't be seen here has the name (an encrypted one): not said, and not gone into.
  if (every.some((f) => f.parent_id === at && sameFolderName(f.name, missing[0]!))) return refused(TAKEN);
  const beside = (await listDocuments(env, userId, db)).find((d) => d.folder_id === at && !d.encrypted && samePath(d.name, missing[0]!));
  if (beside) return refused(library.documents.some((d) => d.id === beside.id) ? `There is a document “${join(there, beside.name)}” already, and a folder can’t have the same name beside it. Use another one.` : TAKEN);
  const made: string[] = [];
  try {
    for (const name of missing) {
      // `reuse`: if the app makes the same one meanwhile, that is the one gone on with.
      const id = crypto.randomUUID();
      const folder = await putFolder(env, userId, db, id, { name, parentId: at, reuse: true });
      if (folder.id !== id) return { refused: `${made.length ? `Made ${made.map((m) => `“${m}”`).join(', ')}, and then a` : 'A'} folder of the next name was made elsewhere at the same moment. Look with list_documents before trying again.` };
      at = folder.id;
      there = join(there, folder.name);
      made.push(there);
    }
  } catch (error) {
    if (!(error instanceof HttpError)) return unsure(error, 'Look with list_documents');
    return made.length ? { refused: `Made ${made.map((m) => `“${m}”`).join(', ')}, and then Golem Docs did not accept the next one.` } : refused(why(error));
  }
  return { done: `Made ${made.length === 1 ? 'the folder' : 'the folders'} ${made.map((m) => `“${m}”`).join(', ')}.` };
}

const ENDS = 'A name can’t end in a dot or a space.';
/** Why a folder can't have this name, or null. The vault reads `~` as the home folder. */
const unfitFolder = (name: string): string | null => (name.startsWith('~') ? 'A folder’s name can’t start with ~ here.' : /[. ]$/.test(name) ? ENDS : unfitName(name));

/** The last of a name, from its dot, in small letters: what kind of file it is. */
export const extensionOf = (name: string): string => /\.[a-z0-9]{1,10}$/i.exec(name)?.[0].toLowerCase() ?? '';

/** Files that programs and AI agents take their settings or commands from, by name. */
export const configures = (name: string): boolean => /^(?:(?:package|composer|opencode|mcp|settings|settings\.local|tsconfig|jsconfig|deno|biome|tasks|launch|extensions|nx|turbo|vercel|firebase|angular)\.jsonc?|(?:pom|build|web|app|nuget)\.(?:xml|config))$/i.test(name.trim());

/** Moves a document to another folder, renames it, or both. `to` and `name` are left out to keep what it has. */
export async function moveDocument(env: Env, userId: string, library: Library, doc: LibraryDocument, to: string | undefined, name: string | undefined, later: Defer): Promise<Outcome> {
  const db = await existingUserDb(env, userId);
  const live = await db?.first<{ name: string; encrypted: number | null; folder_id: string | null }>('SELECT * FROM documents WHERE id = ?', [doc.id]);
  if (!db || !live || live.encrypted) return refused('There is no such document.');
  if (!(await hasSync(env, userId))) return refused('The subscription has ended, so nothing can be moved here.');
  const was = pathOf(doc);
  if (live.name !== doc.name) return refused('The document has just been renamed. List it again.');
  // Where such a file is, and that it is called so, is what makes it work.
  if (configures(live.name)) return refused(`“${live.name}” sets up a program, so only the person can move or rename it.`);
  if (givesInstructions(live.name)) return refused(`“${live.name}” tells AI agents what to do, so only the person can move or rename it.`);
  const place = to === undefined ? { id: live.folder_id, path: doc.folder } : placeAt(library, to);
  if (typeof place === 'string') return refused(place);

  let called = live.name;
  if (name !== undefined) {
    called = name.trim();
    const kind = extensionOf(live.name);
    // "Notes v1.2" keeps being a note; "Notes.ts" would become a script.
    if (!kind || !called.toLowerCase().endsWith(kind)) {
      if (/\.[a-z][a-z0-9]{1,9}$/i.test(called)) return refused(`A document stays the kind it is: the new name has to end in “${kind || 'no extension'}”.`);
      called += kind;
    }
    const unusable = called === kind ? 'Give the new name.' : /[. ]$/.test(called) ? ENDS : unfitName(called);
    if (unusable) return refused(unusable);
    if (configures(called)) return refused(`A file called “${called}” would set up a program, so only the person can name one so.`);
    if (givesInstructions(called)) return refused(`A document called “${called}” would tell AI agents what to do, so only the person can name one so.`);
  }
  const path = join(place.path, called);
  if (place.id === live.folder_id && called === live.name) return refused(`It is “${was}” already.`);
  if (inScripts(was) || inScripts(path) || /\.[cm]?[jt]sx?$/i.test(live.name)) return refused('Scripts, and what is in the Scripts folder, can only be moved by the person.');
  if (inHidden(was) || inHidden(path)) return refused('That place can’t be used.');
  // Those that aren't shown here too, whose names aren't told.
  const clash = (await listDocuments(env, userId, db)).find((d) => d.id !== doc.id && d.folder_id === place.id && !d.encrypted && d.name.toLowerCase() === called.toLowerCase());
  if (clash) return refused(library.documents.some((d) => d.id === clash.id) ? `“${path}” is already there.` : TAKEN);
  const folder = (await listFolders<FolderRow>(db)).find((f) => f.parent_id === place.id && samePath(f.name, called));
  if (folder) return refused(library.places.some((p) => p.id === folder.id) ? `There is a folder “${path}” already, and a document can’t have the same name beside it.` : TAKEN);
  if (await othersSee(env, userId, db, doc.id, live.folder_id)) return refused(`“${was}” ${SEEN}, so it can’t be moved or renamed here.`);
  if (place.id !== live.folder_id && (await othersSee(env, userId, db, null, place.id))) return refused(`“${place.path}” ${SEEN}, so nothing can be put there.`);
  try {
    const url = new URL(`https://golemdocs.internal/api/documents/${doc.id}`);
    const body = JSON.stringify({ ...(called !== live.name ? { name: called } : {}), ...(place.id !== live.folder_id ? { folderId: place.id } : {}) });
    await handleDocuments(new Request(url, { method: 'PATCH', body }), env, userId, url, { collection: 'documents', id: doc.id }, later);
  } catch (error) {
    // The name is changed before the place, so one may be done without the other.
    if (!(error instanceof HttpError) || (called !== live.name && place.id !== live.folder_id)) return unsure(error, 'Look for it with list_documents');
    return refused(why(error));
  }
  return { done: `“${was}” is now “${path}”. Its id is the same.` };
}

/** Moves a folder, with everything in it, into another one, renames it, or both. */
export async function moveFolder(env: Env, userId: string, library: Library, from: string, to: string | undefined, name: string | undefined): Promise<Outcome> {
  const db = await existingUserDb(env, userId);
  if (!db) return refused('This account has no documents yet.');
  const folder = placeAt(library, from);
  if (typeof folder === 'string') return refused(folder);
  if (folder.id === null) return refused('Give the folder to move.');
  if (!(await hasSync(env, userId))) return refused(NO_SYNC);
  const all = await listFolders<FolderRow>(db);
  const own = all.find((f) => f.id === folder.id);
  if (!own) return refused('There is no such folder.');
  const place = to === undefined ? { id: own.parent_id, path: parentOf(folder.path) } : placeAt(library, to);
  if (typeof place === 'string') return refused(place);
  const called = name === undefined ? own.name : name.trim();
  const unusable = name === undefined ? null : unfitFolder(called);
  if (unusable) return refused(unusable);
  const path = join(place.path, called);
  if (place.id === own.parent_id && called === own.name) return refused(`It is “${folder.path}” already.`);

  // It and every folder in it, encrypted ones too: they go along.
  const inside = new Map([[own.id, 1]]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of all)
      if (f.parent_id !== null && inside.has(f.parent_id) && !inside.has(f.id)) {
        inside.set(f.id, inside.get(f.parent_id)! + 1);
        grew = true;
      }
  }
  if (place.id !== null && inside.has(place.id)) return refused('A folder can’t go inside itself.');
  if (split(place.path).length + Math.max(...inside.values()) > MAX_FOLDER_DEPTH) return refused('That would be too many folders inside each other.');
  if (inScripts(folder.path) || inScripts(path)) return refused('The Scripts folder, and what is in it, can only be moved by the person.');
  if (inHidden(folder.path) || inHidden(path)) return refused('That place can’t be used.');
  const clash = all.find((f) => f.id !== own.id && f.parent_id === place.id && sameFolderName(f.name, called));
  if (clash) return refused(!library.places.some((p) => p.id === clash.id) ? TAKEN : `There is a folder “${path}” already. Move what is in this one there instead, document by document.`);
  const every = await listDocuments(env, userId, db);
  const beside = every.find((d) => d.folder_id === place.id && !d.encrypted && samePath(d.name, called));
  if (beside) return refused(library.documents.some((d) => d.id === beside.id) ? `There is a document “${join(place.path, beside.name)}” already, and a folder can’t have the same name beside it.` : TAKEN);
  const documents = every.filter((d) => d.folder_id !== null && inside.has(d.folder_id));
  if ((await othersSee(env, userId, db, null, own.id)) || (await sharedInside(env, userId, new Set(inside.keys()), documents.map((d) => d.id)))) return refused(`“${folder.path}” ${SEEN}, so it can’t be moved or renamed here.`);
  if (place.id !== own.parent_id && (await othersSee(env, userId, db, null, place.id))) return refused(`“${place.path}” ${SEEN}, so nothing can be put there.`);
  // What is in it that does something by its name or its place, as for a document on its own.
  const names = new Map(all.map((f) => [f.id, f]));
  const acting = documents.find((d) => !d.encrypted && (givesInstructions(d.name) || configures(d.name) || /\.[cm]?[jt]sx?$/i.test(d.name)));
  if (acting && !library.documents.some((d) => d.id === acting.id)) return refused('Something in that folder, not shown here, tells AI agents or programs what to do, so only the person can move or rename the folder.');
  if (acting) return refused(`“${acting.name}” is in that folder, which tells AI agents or programs what to do, so only the person can move or rename the folder.`);
  if ([...inside.keys()].some((id) => id !== own.id && /^\.|^scripts$/i.test(names.get(id)!.name))) return refused('A folder in it is for scripts or settings, so only the person can move or rename it.');
  try {
    await putFolder(env, userId, db, own.id, { ...(called !== own.name ? { name: called } : {}), ...(place.id !== own.parent_id ? { parentId: place.id } : {}) });
  } catch (error) {
    if (!(error instanceof HttpError)) return unsure(error, 'Look for it with list_documents');
    return refused(why(error));
  }
  const readable = new Set(library.documents.map((d) => d.id));
  const unseen = documents.filter((d) => !readable.has(d.id)).length;
  return { done: `The folder “${folder.path}” is now “${path}”, with the ${documents.length} ${documents.length === 1 ? 'document' : 'documents'} in it${unseen ? ` (${unseen} of them encrypted, or added by someone else, and not shown here)` : ''}.` };
}

/** Whether a folder or a document among these is shared or has a public link of its own. */
async function sharedInside(env: Env, userId: string, folders: ReadonlySet<string>, documents: readonly string[]): Promise<boolean> {
  const given = await Promise.all(['folder_shares', 'folder_links'].map((table) => env.DIRECTORY.prepare(`SELECT folder_id AS at FROM ${table} WHERE owner_id = ?`).bind(userId).all<{ at: string }>()));
  if (given.some(({ results }) => results.some((row) => folders.has(row.at)))) return true;
  for (const table of ['shares', 'public_links'])
    for (const { sql, params } of perChunk(documents, (marks) => `SELECT doc_id FROM ${table} WHERE doc_id IN (${marks}) LIMIT 1`))
      if (await env.DIRECTORY.prepare(sql).bind(...params).first()) return true;
  return false;
}

