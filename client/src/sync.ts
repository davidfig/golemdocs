// What the dashboard and the Files sidebar list. Signed out, that is the documents saved in this
// browser. Signed in, it is the account's documents: the cloud's catalogue, matched up with the
// copies this browser keeps of them (and any not uploaded yet).
//
// Sync is lazy on purpose. Signing in on another computer only fetches the catalogue (names,
// sizes, dates and a link to each thumbnail); a document's bytes are downloaded when it is opened
// (library.ts, and not even then if the browser already has the current version). Uploads are the
// app's job (main.ts), one at a time: this only says which copies have something to send.

import type { User } from './auth.ts';
import { CloudError, isDeleted, isDeletedDocument, listDocuments, listFolders, listShared, listSharedFolders, type CloudDocument, type SharedFolder } from './cloud.ts';
import type { Folder } from './folders.ts';
import { deleteSavedIfUnchanged, listLocalFolders, listSaved, noteEncryptedThere, ownedBy, type SavedInfo } from './storage/local.ts';
import { t } from './i18n/index.ts';
import { presentSealed, type AccountList } from './encryption/present.ts';

export type SyncState =
  /** Only in this browser: signed out, or not uploaded yet. */
  | 'local-only'
  /** Only in the cloud: nothing has been downloaded yet. */
  | 'cloud-only'
  | 'synced'
  /** Edited here since the last sync; the cloud copy is unchanged. */
  | 'local-ahead'
  /** Edited elsewhere; this browser's copy is unchanged (it's refreshed when opened). */
  | 'cloud-ahead'
  /** Edited in both places. Uploading it makes a "(conflicted copy)"; nothing is overwritten. */
  | 'conflict'
  /** Linked to the cloud, but the cloud can't be reached (offline). */
  | 'unknown';

export interface LibraryEntry {
  /** Stable across syncs: the browser copy's id, else the cloud document's. */
  key: string;
  name: string;
  size: number;
  updatedAt: number;
  local: SavedInfo | null;
  cloud: CloudDocument | null;
  state: SyncState;
  /** The folder it is in, as recorded (folders.ts says whether that folder still exists). */
  folderId: string | null;
  /**
   * Audio or video in the vault too big for the account (media/mediaFiles.ts): on this computer only, with no copy here or in the
   * account (`local` and `cloud` are null). It is opened, and shown in Finder, and nothing else: it is renamed, moved and deleted there.
   */
  vault?: { path: string };
  /** Encrypted (docs/encrypted-folders.md), and whether it is locked: shown as "Encrypted document" until the key is entered. */
  encrypted?: boolean;
  locked?: boolean;
  /** Its name isn't shown for now, as it may turn out to be encrypted: the account is being asked, and no list of its documents was kept (encryption/present.ts). */
  unsure?: boolean;
}

/**
 * A document someone shared with this person, as a row of the library (Recent lists it with their own documents): only in the account,
 * at no folder of theirs. They can open it and take it off Recent; renaming, moving, deleting and sharing it are the owner's.
 */
export function sharedEntry(doc: CloudDocument): LibraryEntry {
  return { key: `shared:${doc.id}`, name: doc.name, size: doc.size, updatedAt: doc.updatedAt, local: null, cloud: doc, state: 'cloud-only', folderId: null };
}

/** Whether a row of the library is a document someone shared with this person (`sharedEntry`) rather than one of their own. */
export function isSharedWithMe(entry: LibraryEntry): boolean {
  return !entry.local && !!entry.cloud?.role && entry.cloud.role !== 'owner';
}

/** How a browser copy and its cloud copy relate. `cloud` is null when it's missing or unknown. */
export function classify(local: SavedInfo | null, cloud: CloudDocument | null, cloudKnown: boolean): SyncState {
  if (!local) return 'cloud-only';
  if (!local.cloudId) return 'local-only';
  if (!cloudKnown) return 'unknown';
  if (!cloud) return 'local-only'; // deleted from the cloud elsewhere
  const localChanged = hasUnsentEdits(local);
  // Copies linked before the cloud's date was recorded count as unchanged there.
  const cloudChanged = local.cloudUpdatedAt !== undefined && cloud.updatedAt !== local.cloudUpdatedAt;
  if (localChanged && cloudChanged) return 'conflict';
  if (localChanged) return 'local-ahead';
  if (cloudChanged) return 'cloud-ahead'; // renamed here too, perhaps: the name given here stays when the account's version comes
  return local.nameUnsent ? 'local-ahead' : 'synced';
}

/** Whether a browser copy holds contents its account doesn't: never uploaded, or saved since. */
export function hasUnsentEdits(local: SavedInfo): boolean {
  return !local.cloudId || local.updatedAt > (local.cloudSyncedAt ?? 0);
}

/** Whether a browser copy has changes its account doesn't: its contents, or only its name. */
export function hasUnsentChanges(local: SavedInfo): boolean {
  return hasUnsentEdits(local) || !!local.nameUnsent;
}

/** How long a new document stored only to be listed is left out of the uploads: its first save, which sends it, is at most 10 seconds away. */
export const FIRST_SAVE_MS = 30_000;

/**
 * Whether a copy is a new document's blank, stored a moment ago only so that it is listed. Its first save is on its way and uploads it. One
 * that never got that save (the page went away) is uploaded like any other once `FIRST_SAVE_MS` has passed.
 */
export function waitsForFirstSave(local: SavedInfo, now = Date.now()): boolean {
  return local.blank === 'listed' && now - local.updatedAt < FIRST_SAVE_MS;
}

/**
 * This tab's copies being made in the account, by browser copy id: what was sent, and when; once the upload has answered, the document
 * it made (`made`), until a listing has the copy linked to it.
 */
const beingMade = new Map<string, { name: string; size: number; at: number; made?: { id: string; at: number } }>();
/** How long a document made by an upload is still taken for its copy while no listing has the two linked. */
const MADE_HELD_MS = 60_000;
/** How much older than its upload a document can look, as the server's clock isn't this one. */
const CLOCK_SKEW_MS = 60_000;

/** A copy is being sent to the account for the first time: from here until `madeInAccount`, the document that makes is listed as that copy. */
export function makingInAccount(localId: string, name: string, size: number): void {
  beingMade.set(localId, { name, size, at: Date.now() });
}

/**
 * The upload has answered, and its copy is linked to the document `cloudId`; or, with no id, it failed. A listing that read this browser's
 * copies before the link was written, and merges after, would still list the copy and the document apart: until a listing has them linked
 * (or for `MADE_HELD_MS` at most), the document is still taken for the copy.
 */
export function madeInAccount(localId: string, cloudId?: string): void {
  const sent = beingMade.get(localId);
  if (sent && cloudId) beingMade.set(localId, { ...sent, made: { id: cloudId, at: Date.now() } });
  else beingMade.delete(localId);
}

/**
 * The documents that are copies still being sent. The account has them before the copy knows their id, so a listing in that moment would
 * show each one twice. Told apart by what was sent (the copy may have been edited or renamed since): the newest one like it, and only one each.
 */
function documentsBeingMade(cloud: readonly CloudDocument[], linked: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  const now = Date.now();
  // Those that have answered first, by the id they were given: one still on its way can't then take their document for its own.
  for (const [localId, sent] of beingMade) {
    if (!sent.made) continue;
    if (linked.has(sent.made.id) || now - sent.made.at > MADE_HELD_MS) beingMade.delete(localId);
    else found.add(sent.made.id);
  }
  for (const sent of beingMade.values()) {
    if (sent.made) continue;
    let newest: CloudDocument | null = null;
    for (const d of cloud) {
      if (linked.has(d.id) || found.has(d.id) || d.name !== sent.name || d.size !== sent.size || d.createdAt < sent.at - CLOCK_SKEW_MS) continue;
      if (!newest || d.createdAt > newest.createdAt) newest = d;
    }
    if (newest) found.add(newest.id);
  }
  return found;
}

/** Pairs browser copies with cloud documents (`cloud` null: signed out or unreachable), newest first. */
export function mergeLibrary(local: readonly SavedInfo[], cloud: readonly CloudDocument[] | null): LibraryEntry[] {
  const byCloudId = new Map((cloud ?? []).map((d) => [d.id, d]));
  const linked = new Set<string>();
  const entries: LibraryEntry[] = [];

  for (const l of local) {
    const c = (l.cloudId && byCloudId.get(l.cloudId)) || null;
    if (c) linked.add(c.id);
    const state = classify(l, c, cloud !== null);
    const useCloud = c !== null && state === 'cloud-ahead';
    entries.push({
      key: l.id,
      name: useCloud && !l.nameUnsent ? c.name : l.name,
      size: useCloud ? c.size : l.size,
      updatedAt: Math.max(l.updatedAt, c?.updatedAt ?? 0),
      local: l,
      cloud: c,
      state,
      folderId: c ? (c.folderId ?? null) : (l.folderId ?? null),
    });
  }
  const sending = beingMade.size && cloud ? documentsBeingMade(cloud, linked) : null;
  for (const c of cloud ?? []) {
    if (linked.has(c.id) || sending?.has(c.id)) continue;
    entries.push({ key: c.id, name: c.name, size: c.size, updatedAt: c.updatedAt, local: null, cloud: c, state: 'cloud-only', folderId: c.folderId ?? null });
  }
  return entries.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/**
 * Browser copies of documents deleted from the account elsewhere, which can go: they have nothing
 * the account is missing (a name for a document that is gone is nothing). (One edited here since is uploaded again instead, so no work is lost.)
 */
export function deletedElsewhere(local: readonly SavedInfo[], cloud: readonly CloudDocument[]): SavedInfo[] {
  const ids = new Set(cloud.map((d) => d.id));
  return local.filter((l) => l.cloudId && !ids.has(l.cloudId) && !hasUnsentEdits(l));
}

export interface Library {
  entries: LibraryEntry[];
  /** This browser's copies the entries were made from (the user's own, less those on their way out). */
  local: SavedInfo[];
  /** The account's documents they were made from; null when not known (signed out, or unreachable). */
  cloud: CloudDocument[] | null;
  /** Why the account's documents aren't all listed (offline, say); the browser's copies still are. */
  cloudProblem: string | null;
  /** The account couldn't be reached at all (rather than refusing). */
  offline: boolean;
  /** The session ended: the account needs signing in to again. */
  signedOut: boolean;
  /** Documents other people shared with the user. */
  shared: CloudDocument[];
  /** Folders other people shared with the user (docs/folder-sharing.md); null when they couldn't be listed, so the caller keeps the ones it has. */
  sharedFolders: SharedFolder[] | null;
  /** The folders the documents are arranged in; null when they couldn't be listed, so the caller keeps the ones it has. */
  folders: Folder[] | null;
}

const CATALOGUE_KEY = 'wm.catalogue';

/**
 * Changes made to the cached catalogue in this page (a move, a rename, a delete). A listing asked for
 * before one of them may answer after it, with the account as it was: it isn't written over them.
 */
let catalogueEdits = 0;

/** The account's catalogue as last listed, kept so the dashboard can show it before the network answers. */
function readCatalogue(user: User | null): { cloud: CloudDocument[]; shared: CloudDocument[]; folders: Folder[] } | null {
  if (!user) return null;
  try {
    const saved = JSON.parse(localStorage.getItem(CATALOGUE_KEY) ?? 'null');
    return saved && saved.user === user.id ? { cloud: saved.cloud, shared: saved.shared, folders: saved.folders ?? [] } : null;
  } catch {
    return null;
  }
}

function writeCatalogue(user: User, cloud: CloudDocument[], shared: CloudDocument[], folders: Folder[]): void {
  try {
    localStorage.setItem(CATALOGUE_KEY, JSON.stringify({ user: user.id, cloud, shared, folders }));
  } catch {
    // Only a head start; the next listing fills it in.
  }
}

/** Forgets the cached catalogue (on signing out: it names the account's documents and folders, and the computer may be shared). */
export function forgetCatalogue(): void {
  madeFolders.clear();
  try {
    localStorage.removeItem(CATALOGUE_KEY);
  } catch {
    // Nothing kept, or nothing to remove it from.
  }
}

/** Takes deleted documents and folders out of the cached catalogue, so the next head start doesn't show them again. */
export function forgetInCatalogue(user: User, cloudIds: readonly string[], folderIds: readonly string[]): void {
  catalogueEdits++;
  const cached = readCatalogue(user);
  if (!cached) return;
  // A deleted folder takes the documents in it along, whether or not they were named.
  writeCatalogue(user, cached.cloud.filter((d) => !cloudIds.includes(d.id) && !(d.folderId && folderIds.includes(d.folderId))), cached.shared, cached.folders.filter((f) => !folderIds.includes(f.id)));
}

/** Edits the cached catalogue, whoever's it is (changes to the account only happen for the one signed in), so a head start from it matches what was just saved. */
function patchCatalogue(edit: (cached: { cloud: CloudDocument[]; shared: CloudDocument[]; folders: Folder[] }) => void): void {
  catalogueEdits++;
  try {
    const saved = JSON.parse(localStorage.getItem(CATALOGUE_KEY) ?? 'null');
    if (!saved) return;
    const cached = { cloud: saved.cloud ?? [], shared: saved.shared ?? [], folders: saved.folders ?? [] };
    edit(cached);
    localStorage.setItem(CATALOGUE_KEY, JSON.stringify({ ...saved, ...cached }));
  } catch {
    // Only a head start; the next listing fills it in.
  }
}

/** Folders made in the account during this page's life, so a head start knows them even when the cache is missing or a moment behind. */
const madeFolders = new Map<string, Folder>();

/** Adds folders just made in the account to the cached catalogue, so a head start from it knows them (documents in them would otherwise show at the top level). */
export function addFoldersToCatalogue(folders: readonly Folder[]): void {
  for (const f of folders) madeFolders.set(f.id, f);
  patchCatalogue((cached) => {
    const ids = new Set(folders.map((f) => f.id));
    cached.folders = [...cached.folders.filter((f) => !ids.has(f.id)), ...folders];
  });
}

/** Records folders just renamed or moved in the account in the cached catalogue, so the next head start doesn't show them as they were. */
export function updateFoldersInCatalogue(folders: readonly Folder[]): void {
  for (const f of folders) if (madeFolders.has(f.id)) madeFolders.set(f.id, f);
  patchCatalogue((cached) => {
    const next = new Map(folders.map((f) => [f.id, f]));
    cached.folders = cached.folders.map((f) => next.get(f.id) ?? f);
  });
}

/** Records a document just saved to the account (renamed, say) in the cached catalogue, so the next head start shows it as it is now. */
export function putDocInCatalogue(doc: CloudDocument): void {
  patchCatalogue((cached) => {
    const replace = (list: CloudDocument[]) => list.map((d) => (d.id === doc.id ? { ...d, ...doc } : d));
    const known = cached.cloud.some((d) => d.id === doc.id) || cached.shared.some((d) => d.id === doc.id);
    cached.cloud = replace(cached.cloud);
    cached.shared = replace(cached.shared);
    // One just uploaded for the first time (or a conflicted copy): without it, a head start would
    // take the account's list for one that no longer has it, and the copy here for deleted elsewhere.
    if (!known && (doc.role ?? 'owner') === 'owner') cached.cloud = [doc, ...cached.cloud];
  });
}

/** Takes a document shared with this user out of the cached catalogue, once they have left it. */
export function forgetSharedInCatalogue(id: string): void {
  patchCatalogue((cached) => {
    cached.shared = cached.shared.filter((d) => d.id !== id);
  });
}

/** Records documents just moved to a folder in the account in the cached catalogue. */
export function moveDocsInCatalogue(ids: readonly string[], folderId: string | null): void {
  patchCatalogue((cached) => {
    cached.cloud = cached.cloud.map((d) => (ids.includes(d.id) ? { ...d, folderId } : d));
  });
}

/** `user`'s copies in this browser, as `notDeleted` has them; null if they can't be read. */
export async function localCopies(user: User | null): Promise<SavedInfo[] | null> {
  const saved = await listSaved().catch(() => null);
  return saved && notDeleted(saved, user);
}

/** `user`'s copies in this browser, less those of documents deleted from the account (they are on their way out). */
function notDeleted(saved: readonly SavedInfo[], user: User | null): SavedInfo[] {
  return ownedBy(saved, user?.id ?? null).filter((l) => !isDeleted(l.cloudId) && !isDeleted(l.folderId));
}

/** The entries for these copies and the account's list, as they show (encrypted names opened): a listing's, with the copies read again. */
export async function presentEntries(local: SavedInfo[], cloud: CloudDocument[] | null, folders: Folder[] | null, list: AccountList = 'known'): Promise<LibraryEntry[]> {
  return (await presentSealed({ entries: mergeLibrary(local, cloud), local, cloud, folders }, list)).entries;
}

/** What the account last said of a document, for when it can't be asked. */
export const lastHeard = (user: User | null, cloudId: string | undefined): CloudDocument | undefined => (cloudId ? readCatalogue(user)?.cloud.find((d) => d.id === cloudId) : undefined);

/** What this browser has for `user` (null: signed out): instant, and all there is offline. */
export async function loadLocalLibrary(user: User | null): Promise<{ entries: LibraryEntry[]; local: SavedInfo[]; cloud: CloudDocument[] | null; shared: CloudDocument[]; folders: Folder[] }> {
  const cached = readCatalogue(user);
  const local = notDeleted(await listSaved().catch(() => []), user);
  // Signed in, the folders are the account's; otherwise they are this browser's.
  const folders = user ? [...(cached?.folders ?? []), ...[...madeFolders.values()].filter((m) => !cached?.folders.some((f) => f.id === m.id))].filter((f) => !isDeleted(f.id)) : await listLocalFolders().catch(() => []);
  const cloud = cached ? cached.cloud.filter((d) => !isDeletedDocument(d)) : null;
  return presentSealed({ entries: mergeLibrary(local, cloud), local, cloud, shared: cached?.shared ?? [], folders }, user && !cached ? 'asking' : 'known');
}

/**
 * The documents to show for `user` (null: signed out, or signed in without sync). Signed in, copies
 * of documents deleted from the account elsewhere are removed from this browser on the way.
 * `identity` is who is signed in: without sync they still see what subscribers shared with them.
 */
export async function loadLibrary(user: User | null, identity: User | null = user): Promise<Library> {
  const local = notDeleted(await listSaved().catch(() => []), user);
  if (!user) {
    const sharedFoldersRequest = identity ? listSharedFolders().catch(() => null) : Promise.resolve([]);
    const shared = identity ? await listShared().catch(() => []) : [];
    return presentSealed({ entries: mergeLibrary(local, null), local, cloud: null, cloudProblem: null, offline: false, signedOut: false, shared, sharedFolders: await sharedFoldersRequest, folders: await listLocalFolders().catch(() => []) });
  }

  const editsBefore = catalogueEdits;
  // Asked together: each is a round trip, and none depends on another.
  const sharedRequest = listShared().catch(() => []);
  const sharedFoldersRequest = listSharedFolders().catch(() => null);
  const foldersRequest = listFolders().catch(() => null);
  let cloud: CloudDocument[];
  try {
    cloud = await listDocuments();
  } catch (error) {
    const signedOut = error instanceof CloudError && error.status === 401;
    const problem = signedOut ? t('app.signedOutProblem') : t('app.cloudUnreachable', { message: (error as Error).message });
    return presentSealed({ entries: mergeLibrary(local, null), local, cloud: null, cloudProblem: problem, offline: error instanceof TypeError, signedOut, shared: [], sharedFolders: null, folders: null }, 'unreachable');
  }

  // Decided from copies read before the account was asked: one saved to meanwhile is kept.
  const gone: SavedInfo[] = [];
  for (const l of deletedElsewhere(local, cloud)) if (await deleteSavedIfUnchanged(l).catch(() => false)) gone.push(l);
  // One whose document was encrypted on another device is still readable: that is noted on it, for when the list isn't there to say so.
  const kept = await noteEncryptedThere(gone.length ? local.filter((l) => !gone.includes(l)) : local, cloud).catch(() => local.filter((l) => !gone.includes(l)));
  // Not worth failing the dashboard over.
  const shared = await sharedRequest;
  // If they can't be listed this time, say so: the documents would otherwise all fall back to the top level.
  const folders = await foldersRequest;
  // Unless the catalogue was changed here meanwhile: this answer may be from before, and the next one writes it.
  if (catalogueEdits === editsBefore) writeCatalogue(user, cloud, shared, folders ?? readCatalogue(user)?.folders ?? []);
  return presentSealed({ entries: mergeLibrary(kept, cloud), local: kept, cloud, cloudProblem: null, offline: false, signedOut: false, shared, sharedFolders: await sharedFoldersRequest, folders });
}
