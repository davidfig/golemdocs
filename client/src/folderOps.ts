// Changes to the folder hierarchy. Signed in with sync, the folders are the account's (and a change
// is made there first, so it only happens if it is saved); otherwise they are this browser's.

import { listFolders, moveDocuments, putFolders, throwIfFailed, type BatchResult } from './cloud.ts';
import { childNamed, folderContents, folderOf, folderPath, isInside, parentsFirst, type Folder } from './folders.ts';
import { deleteLocalFolder, listLocalFolders, putLocalFolder, putLocalFolderByPath, removeLocalFolderRecord, setSavedFolder, setSavedName, updateLocalFolder } from './storage/local.ts';
import { inTurn } from './moveTurns.ts';
import { renameInAccount } from './names.ts';
import type { LibraryChange } from './linkRename.ts';
import { isEncryptedFolder, newKey, sealNameWith } from './encryption/session.ts';
import { folderNameKey } from '@golemdocs/ops';
import { addFoldersToCatalogue, moveDocsInCatalogue, putDocInCatalogue, updateFoldersInCatalogue, type LibraryEntry } from './sync.ts';

/** Folders that were not saved by a batch call (the cloud's answer for each), as an error naming the first reason. */
/**
 * Told before each rename or move of folders and documents, as soon as it is asked for, since it reads where everything is from the library:
 * a list that shows a change before it is made shows it after asking for it. It returns what to call once the change is made, to keep the links to
 * what moved working, or with false when it wasn't made (main.ts sets it; see linkRename.ts, linkUpdates.ts). Not awaited: the links are written in the background.
 */
let linkKeeper: ((change: LibraryChange) => (made?: boolean) => void) | null = null;
export function setLinkKeeper(keeper: typeof linkKeeper): void {
  linkKeeper = keeper;
}

/** Makes a change, and has the links to what it moved or renamed (`linksAfter`) written once it is made. */
async function keepingLinks<T>(linksAfter: ((made?: boolean) => void) | undefined, change: () => Promise<T>): Promise<T> {
  let made = false;
  try {
    const result = await change();
    made = true;
    return result;
  } finally {
    linksAfter?.(made);
  }
}

function saved<T extends { id: string }>(result: BatchResult<T>): T[] {
  throwIfFailed(result);
  return result.ok;
}

/**
 * New folders, each in its `parentId` (null: the top level); in order, so one may go inside another made earlier in the list. One with
 * `reuse` (made because a path names it) is the folder of that name already in that place, if another session has made one: see
 * `folderAtPath`.
 */
export async function createFolders(cloud: boolean, wanted: readonly { name: string; parentId: string | null; id?: string; reuse?: boolean }[]): Promise<Folder[]> {
  const now = Date.now();
  // Inside an encrypted folder a new folder is encrypted too, with a key of its own and its name sealed (docs/encrypted-folders.md).
  const folders: Folder[] = await Promise.all(
    wanted.map(async (w) => ({
      id: w.id ?? crypto.randomUUID(),
      name: w.name,
      parentId: w.parentId,
      createdAt: now,
      updatedAt: now,
      ...(isEncryptedFolder(w.parentId) ? { encrypted: true, wrappedKey: await newKey() } : {}),
    })),
  );
  if (cloud) {
    // The Files panel lists from the cached catalogue first: without the folders, they (and what is put in them) would vanish until the account answers.
    const done = saved(await putFolders(folders.map((f, i) => (wanted[i]!.reuse ? { ...f, reuse: true } : f))));
    addFoldersToCatalogue(done);
    return shownAs(done, folders);
  }
  const kept: Folder[] = [];
  for (const [i, folder] of folders.entries()) {
    if (folder.wrappedKey) await putLocalFolder({ ...folder, name: await sealNameWith(folder.wrappedKey, folder.name) });
    else if (wanted[i]!.reuse) {
      kept.push(await putLocalFolderByPath(folder));
      continue;
    } else await putLocalFolder(folder);
    kept.push(folder);
  }
  return kept;
}

/** Folders being made by path in this session, by place and name: a second save into the same new path waits for the first's folder. */
const makingByPath = new Map<string, Promise<Folder>>();

/**
 * The folder at a path of names below `parentId` (null: the top level; an empty path is `parentId` itself), made, with those above it,
 * where there is none. `known` gives the folders this session knows (read again at each step), and `made` is told each folder that
 * it didn't (to add it to the library). Two sessions of an account, or two saves in this one, making the same new path at once get one
 * folder: the account (or this browser's store) answers the folder already there, and a save here waits for one already being made.
 */
export async function folderAtPath(cloud: boolean, names: readonly string[], parentId: string | null, known: () => readonly Folder[], made: (folder: Folder) => void): Promise<string | null> {
  let parent = parentId;
  for (const name of names) {
    let folder = childNamed(known(), parent, name);
    if (!folder) {
      const key = `${cloud ? 'cloud' : 'local'}\u0000${parent ?? ''}\u0000${folderNameKey(name)}`;
      let making = makingByPath.get(key);
      if (!making) {
        making = createFolders(cloud, [{ name, parentId: parent, reuse: true }]).then(([f]) => f!);
        makingByPath.set(key, making);
        void making.finally(() => makingByPath.delete(key)).catch(() => {});
      }
      folder = await making;
      if (!known().some((f) => f.id === folder!.id)) made(folder);
    }
    parent = folder.id;
  }
  return parent;
}

/**
 * Folders as the account answered, with the names they were given: the account keeps an encrypted folder's name sealed (and so does
 * the catalogue), and the person sees the name they typed.
 */
function shownAs(done: Folder[], sent: readonly { id: string; name?: string }[]): Folder[] {
  return done.map((f) => {
    const name = sent.find((s) => s.id === f.id)?.name;
    return name !== undefined ? { ...f, name } : f;
  });
}

/** A new folder, in `parentId` (null: the top level). */
export async function createFolder(cloud: boolean, name: string, parentId: string | null): Promise<Folder> {
  return (await createFolders(cloud, [{ name, parentId }]))[0]!;
}

/**
 * Renames and/or moves folders (`parentId` null: to the top level), in one request when they are the
 * account's. Only what changes is sent: `folder` may be an old copy (from a list shown before the
 * folder was changed elsewhere), and the rest of it would undo that change.
 */
export function updateFolders(cloud: boolean, changes: readonly { folder: Folder; name?: string; parentId?: string | null }[]): Promise<Folder[]> {
  const linksAfter = linkKeeper?.({ kind: 'folders', changes: changes.map(({ folder, name, parentId }) => ({ id: folder.id, name, parentId })) });
  return keepingLinks(linksAfter, () => updateNow(cloud, changes));
}

async function updateNow(cloud: boolean, changes: readonly { folder: Folder; name?: string; parentId?: string | null }[]): Promise<Folder[]> {
  const now = Date.now();
  if (cloud) {
    // Moved into an encrypted folder, a folder's name goes sealed (cloud.ts seals it): it is sent, whether or not it changed.
    const sent = changes.map(({ folder, name, parentId }) => ({ id: folder.id, name: name ?? (parentId !== undefined && isEncryptedFolder(parentId) ? folder.name : undefined), parentId }));
    const done = saved(await putFolders(sent));
    updateFoldersInCatalogue(done);
    return shownAs(done, changes.map(({ folder, name }) => ({ id: folder.id, name: name ?? folder.name })));
  }
  const next: Folder[] = [];
  for (const { folder, ...change } of changes) next.push((await updateLocalFolder(folder.id, change, now)) ?? { ...folder, ...change, updatedAt: now });
  return next;
}

/** Renames and/or moves a folder. */
export async function updateFolder(cloud: boolean, folder: Folder, change: { name?: string; parentId?: string | null }): Promise<Folder> {
  return (await updateFolders(cloud, [{ folder, ...change }]))[0]!;
}

/** The folders and documents left once `targets` (with everything in them) and `docs` are gone, to show a delete before it is saved. */
export function withoutDeleted(folders: readonly Folder[], entries: readonly LibraryEntry[], targets: readonly Folder[], docs: readonly LibraryEntry[] = []): { folders: Folder[]; entries: LibraryEntry[] } {
  const goneFolders = new Set<string>();
  const goneEntries = new Set<LibraryEntry>(docs);
  for (const target of targets) {
    const inside = folderContents(folders, entries, target);
    for (const f of inside.folders) goneFolders.add(f.id);
    for (const entry of inside.items) goneEntries.add(entry);
  }
  return { folders: folders.filter((f) => !goneFolders.has(f.id)), entries: entries.filter((e) => !goneEntries.has(e)) };
}

/**
 * Deletes folders with everything in them: `deleteEntries` is called once with all their documents and
 * all the folders (the account deletes both in one request). A folder inside another one being deleted
 * goes with it, once. The copies of the folders kept in this browser go too.
 */
export async function removeFolderTree(folders: readonly Folder[], entries: readonly LibraryEntry[], targets: readonly Folder[], deleteEntries: (entries: LibraryEntry[], folderIds: string[]) => Promise<void>): Promise<void> {
  const doomed = new Map<string, Folder>();
  const items = new Set<LibraryEntry>();
  for (const target of targets) {
    const inside = folderContents(folders, entries, target);
    for (const f of inside.folders) doomed.set(f.id, f);
    for (const entry of inside.items) items.add(entry);
  }
  await deleteEntries([...items], [...doomed.keys()]);
  // Deepest first, so each folder is removed before the one it is in.
  const depth = (f: Folder) => folderPath(folders, f.id).length;
  for (const folder of [...doomed.values()].sort((a, b) => depth(b) - depth(a))) await deleteLocalFolder(folder.id, folder.parentId);
}

/** A document or folder being dragged, in the Files Sidebar or on the Documents screen. */
export type Dragged = { kind: 'doc'; entry: LibraryEntry } | { kind: 'folder'; folder: Folder };

/** Whether `item` can be dropped in folder `to` (null: the top level): somewhere it isn't already, and a folder never inside itself. */
export function canDrop(folders: readonly Folder[], item: Dragged, to: string | null): boolean {
  if (outOfReach(folders, item, to)) return false;
  // Audio or video in the vault only is moved in Finder, not here.
  if (item.kind === 'doc') return !item.entry.vault && folderOf(item.entry, folders) !== to;
  return item.folder.parentId !== to && to !== item.folder.id && !isInside(folders, to, item.folder.id);
}

/**
 * Whether `to` is somewhere `item` can never be moved to, for encryption's sake (docs/encrypted-folders.md): into a locked folder, or
 * across the edge of an encrypted one (that is a conversion, not a move). The top of an encrypted folder moves among ordinary folders.
 */
export function outOfReach(folders: readonly Folder[], item: Dragged, to: string | null): boolean {
  // Into a locked folder nothing goes; into an encrypted one, what goes is encrypted on the way (see `needsEncrypting`).
  if (to !== null && folders.find((f) => f.id === to)?.locked) return true;
  // Something locked can't be encrypted or moved anywhere it would need to be.
  return (item.kind === 'doc' ? !!item.entry.locked : !!item.folder.locked) && needsEncrypting(item, to);
}

/** Whether moving `item` into `to` encrypts it first (docs/encrypted-folders.md): it goes into an encrypted folder and isn't encrypted. */
export function needsEncrypting(item: Dragged, to: string | null): boolean {
  if (!isEncryptedFolder(to)) return false;
  return item.kind === 'doc' ? !item.entry.encrypted && !item.entry.local?.encrypted && !item.entry.cloud?.encrypted : !item.folder.encrypted;
}

/**
 * `entries`, with those in `moved` (matched by key) now in folder `to`: new objects, to show a move
 * before it is saved. The entries on screen aren't changed in place, as a list fetched meanwhile may
 * already have replaced them (and the change would then be lost from view).
 */
export function withMoved(entries: readonly LibraryEntry[], moved: readonly LibraryEntry[], to: string | null): LibraryEntry[] {
  const keys = new Set(moved.map((e) => e.key));
  return entries.map((entry) => {
    if (!keys.has(entry.key)) return entry;
    const local = entry.local && { ...entry.local, folderId: to ?? undefined };
    if (local && to === null) delete local.folderId;
    return { ...entry, folderId: to, cloud: entry.cloud && { ...entry.cloud, folderId: to }, local };
  });
}

/**
 * Moves documents to a folder (null: the top level); the account's in one request. A move of one still being moved waits for that one
 * (`inTurn`), so the last place it was put is the one that stays, here and in the account. To show the move at once, call this first, then
 * change what is listed: the links to keep are worked out from where the documents are listed when it is called.
 */
export function moveEntries(entries: readonly LibraryEntry[], folderId: string | null): Promise<void> {
  const ids = entries.flatMap((e) => [e.local?.id, e.cloud?.id ?? e.local?.cloudId].filter((id) => id !== undefined));
  const linksAfter = linkKeeper?.({ kind: 'move', keys: entries.map((e) => e.key), to: folderId });
  return keepingLinks(linksAfter, () => inTurn(ids, () => moveNow(entries, folderId)));
}

async function moveNow(entries: readonly LibraryEntry[], folderId: string | null): Promise<void> {
  // A copy linked to the account is moved there too, even when the account's list hasn't come yet.
  const cloudIdOf = (e: LibraryEntry) => e.cloud?.id ?? e.local?.cloudId;
  const cloudIds = entries.flatMap((e) => {
    const id = cloudIdOf(e);
    return id ? [id] : [];
  });
  const result = cloudIds.length ? await moveDocuments(cloudIds, folderId) : { ok: [], failed: [] };
  // What did move is recorded, here too, even when some did not (and that is then reported).
  const refused = new Set(result.failed.map((f) => f.id));
  if (result.ok.length) moveDocsInCatalogue(result.ok, folderId);
  // A copy not linked to the account as far as the list knows may be linked by now, its upload answering. It is filed here first and its
  // link read in the same step: either that sees the link, and the account's document is moved here, or the upload sees the folder
  // afterwards and moves it there (`placedAsHere`). One way or the other, the account has it where it was put.
  const late: string[] = [];
  for (const entry of entries) {
    if (!entry.local || refused.has(cloudIdOf(entry) ?? '')) continue;
    const linked = await setSavedFolder(entry.local.id, folderId);
    if (linked && !cloudIdOf(entry)) late.push(linked);
  }
  if (late.length) {
    const moved = await moveDocuments(late, folderId);
    if (moved.ok.length) moveDocsInCatalogue(moved.ok, folderId);
    result.failed.push(...moved.failed);
  }
  throwIfFailed(result); // (links are only written for a move that all happened)
}

/**
 * Renames a document that is not open (the open one is renamed through the editor, which saves it under the new name). The
 * account's copy is renamed first, so nothing changes here unless it is saved there; the name is all that changes.
 */
export function renameEntry(entry: LibraryEntry, name: string): Promise<void> {
  return keepingLinks(linkKeeper?.({ kind: 'rename', key: entry.key, name }), async () => {
    // A copy linked to the account is renamed there too, even when the account's list hasn't come yet.
    const cloudId = entry.cloud?.id ?? entry.local?.cloudId;
    if (cloudId) putDocInCatalogue(await renameInAccount(cloudId, entry.local?.id, name));
    else if (entry.local) await setSavedName(entry.local.id, name);
  });
}

/**
 * Sends the folders made while signed out to the account that has just signed in, so the documents
 * made with them keep their places. Whatever can't be sent stays here for next time.
 */
export async function adoptGuestFolders(): Promise<void> {
  const mine = await listLocalFolders();
  if (!mine.length) return;
  const theirs = new Set((await listFolders()).map((f) => f.id));
  // Parents first, in one request; those the account refused stay here for next time.
  const result = await putFolders(parentsFirst(mine).filter((f) => !theirs.has(f.id)));
  addFoldersToCatalogue(result.ok);
  const refused = new Set(result.failed.map((f) => f.id));
  for (const folder of mine) if (!refused.has(folder.id)) await removeLocalFolderRecord(folder.id);
}
