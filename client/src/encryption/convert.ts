// Encrypting and decrypting what a person already has (docs/encrypted-folders.md): a document's file, name and every version it keeps, in
// the account and in this browser; a folder's subfolders and documents.
//
// A document is converted in the account first, so this browser's copy never becomes something the account's is not: the save that converts
// it there keeps no version of what it replaces, then each version is replaced in place. An encryption cut short leaves versions
// readable; `finishVersions` seals them the next time the document is opened unlocked. A decryption cut short leaves versions sealed whose key
// the account no longer has.

import { isSealed } from '@golemdocs/ops';
import { CloudError, convertCloudDocument, downloadCloudVersion, downloadDocument, listCloudVersions, listDocuments, listFolders, listTrash, purgeTrash, putFolders, replaceCloudVersion, throwIfFailed, wrappedKeysInAccount, type CloudDocument } from '../cloud.ts';
import type { Folder } from '../folders.ts';
import { versionWhen } from '../history.ts';
import { t } from '../i18n/index.ts';
import { openFromCloud, sealDeleted, sealLeft, NotConverted, Unreadable, withoutHidden } from '../library.ts';
import { convertLocalVersions, deleteSearchIndexes, getSaved, getSavedInfo, listLocalFolders, listSaved, listTrashedSaved, markSynced, noteEncrypted, noteTrashed, openInfo, purgeTrashedSaved, saveFromCloudOver, saveSavedOver, sealedWhole, updateLocalFolder, type SavedInfo } from '../storage/local.ts';
import type { LibraryEntry } from '../sync.ts';
import { addFoldersToCatalogue, putDocInCatalogue } from '../sync.ts';
import { opensFromCloud } from '../ui/dashboardFormat.ts';
import { SealError } from './crypto.ts';
import { isEncryptedFolder, isUnlocked, knowDocuments, knowFolders, knowOnlyKeys, LockedError, newKey, noteFolder, openSealedFile, openSealedName, sealFileWith, sealNameWith, whileChanging } from './session.ts';

/** What a conversion needs from the app. */
export interface ConvertHost {
  /** Who is signed in (with sync: the account's documents and folders), or undefined for a guest. */
  owner: string | undefined;
  /** Whether folders are the account's (signed in with sync) rather than this browser's. */
  cloud: boolean;
}

/**
 * A document that was listed but is gone by the time it is converted: deleted on another device, or through the account, before this
 * page's listing caught up. It has nothing left to convert, so a folder's conversion goes on without it. Only a document with no copy
 * here that the account no longer has either (404) is gone; any other failure stops the conversion.
 */
export class DocumentGone extends Error {
  constructor() {
    super('the document is not here');
  }
}

/**
 * A document whose text here isn't based on the account's newest (it was changed on another device too): converted now, that would be written over,
 * with no version kept. Its upload puts the two together, or keeps both, and then it can be converted.
 */
export class ChangedElsewhere extends Error {
  constructor(name: string) {
    super(t('encryption.changedElsewhere', { name }));
  }
}

/** The account's copy, or this browser's if that has changes of its own or the account can't be read; DocumentGone if the account no longer has it. */
async function fromCloud(cloud: NonNullable<LibraryEntry['cloud']>, host: ConvertHost): Promise<{ info: SavedInfo; bytes: Uint8Array; base?: number }> {
  try {
    const found = await openFromCloud(cloud, host.owner);
    return { info: found.info, bytes: new Uint8Array(found.bytes), base: found.info.cloudUpdatedAt ?? cloud.updatedAt };
  } catch (error) {
    if (error instanceof CloudError && error.status === 404) throw new DocumentGone();
    throw error;
  }
}

/** A document to convert: its text and name (in `info`), readable; the version of the account's it is (`base`); and its record here as stored, by which a save made since is told. */
interface Current {
  info: SavedInfo;
  bytes: Uint8Array;
  base?: number;
  seen: SavedInfo;
}

/** The document as it is now. */
async function current(entry: LibraryEntry, host: ConvertHost): Promise<Current> {
  for (;;) {
    const found = await newest(entry, host);
    const seen = await getSavedInfo(found.info.id);
    // Saved, or deleted, between the two: looked at again.
    if (seen?.updatedAt === found.info.updatedAt) return { ...found, info: await openInfo(seen), seen };
  }
}

/** This browser's copy, opened, if it is the newer, else the account's. */
async function newest(entry: LibraryEntry, host: ConvertHost): Promise<{ info: SavedInfo; bytes: Uint8Array; base?: number }> {
  if (entry.cloud && opensFromCloud(entry)) return fromCloud(entry.cloud, host);
  const saved = entry.local ? await getSaved(entry.local.id) : null;
  if (saved) return { info: saved.info, bytes: new Uint8Array(saved.bytes), ...(saved.info.cloudUpdatedAt !== undefined ? { base: saved.info.cloudUpdatedAt } : {}) };
  // No copy here (it went with a deletion this page has not heard of yet): the account's, if it still has it.
  if (entry.cloud) return fromCloud(entry.cloud, host);
  throw new DocumentGone();
}

/** Whether what stopped one document's conversion is about that document only, not the connection, the key, the account or this browser's storage. */
const itsOwn = (error: unknown): boolean =>
  error instanceof ChangedElsewhere || error instanceof Unreadable || error instanceof NotConverted || (error instanceof CloudError && [409, 413, 423].includes(error.status));

/**
 * Converts each document in turn, leaving out those gone since they were listed. One that can't be for a reason of its own (`itsOwn`) keeps none
 * of the others back; anything else stops it there. All are told of at the end, each with its document's name (several: an AggregateError of them).
 */
export async function convertEach(docs: readonly LibraryEntry[], convert: (entry: LibraryEntry) => Promise<unknown>, progress?: Progress): Promise<void> {
  const failed: Error[] = [];
  const named = (error: Error, { name }: LibraryEntry): Error =>
    docs.length === 1 || error instanceof ChangedElsewhere || error instanceof Unreadable ? error : new Error(`${name}: ${error.message}`, { cause: error });
  let stopped = false;
  for (let i = 0; i < docs.length && !stopped; i++) {
    progress?.(i, docs.length);
    try {
      await convert(docs[i]!);
    } catch (error) {
      if (error instanceof DocumentGone) continue;
      failed.push(named(error as Error, docs[i]!));
      stopped = !itsOwn(error);
    }
  }
  if (!stopped) progress?.(docs.length, docs.length);
  if (failed.length) throw failed.length === 1 ? failed[0]! : new AggregateError(failed, failed.map((e) => e.message).join('\n'));
}

/** Converts the account's document, if its newest version is still `base`; `name`: the document's, readable. */
async function convertInAccount(cloudId: string, name: string, ...[bytes, change, base]: [Uint8Array, Parameters<typeof convertCloudDocument>[2], number | undefined]): Promise<CloudDocument> {
  try {
    return await convertCloudDocument(cloudId, bytes, change, base);
  } catch (error) {
    // ('encrypted': refused for where it is, not for its version.)
    if (error instanceof CloudError && error.status === 409 && error.code !== 'encrypted') throw new ChangedElsewhere(name);
    throw error;
  }
}

/** The account's own document, encrypted as it is there. */
async function encryptTheirs(cloudId: string, key: string, name: string): Promise<CloudDocument> {
  const theirs = (await listDocuments()).find((d) => d.id === cloudId);
  if (!theirs) throw new DocumentGone();
  if (theirs.encrypted) throw new ChangedElsewhere(name);
  const bytes = new Uint8Array(await downloadDocument(cloudId));
  return convertInAccount(cloudId, name, await sealFileWith(key, bytes), { encrypt: key, name: await sealNameWith(key, theirs.name) }, theirs.updatedAt);
}

/**
 * Stores the converted copy (`input`) over the one it was made from. Null, having written nothing, if that was saved, renamed or deleted
 * meanwhile, as it can be in another pane or tab: converting takes the account seconds, and what was typed since is only there.
 */
const store = (input: Parameters<typeof saveSavedOver>[0], seen: SavedInfo, cloudId: string | undefined, cloudUpdatedAt: number | undefined): Promise<SavedInfo | null> =>
  cloudId ? saveFromCloudOver({ ...input, unsure: !!seen.unsure, cloudId, ...(cloudUpdatedAt !== undefined && { cloudUpdatedAt }) }, seen) : saveSavedOver(input, seen);

/** What was changed here while the account's document was converted is based on what was converted: it goes in over that, not beside it as a conflicted copy. */
async function basedOnConverted(seen: SavedInfo, key: string | undefined, cloudId: string, cloudUpdatedAt: number | undefined): Promise<void> {
  const now = await getSavedInfo(seen.id);
  // (Only in the form the account's has, with its `key`: over it, one sealed with another couldn't be opened.)
  if (now?.cloudId === cloudId && now.wrappedKey === key && now.cloudUpdatedAt === seen.cloudUpdatedAt) await markSynced(seen.id, { cloudId, syncedAt: seen.updatedAt, sentName: seen.name, ...(cloudUpdatedAt !== undefined && { cloudUpdatedAt }) });
}

const cloudIdOf = (entry: LibraryEntry, info: SavedInfo): string | undefined => entry.cloud?.id ?? info.cloudId;

/** Encrypts a document: its file, name and every version, in the account and here. Returns its new key (null if it was encrypted already). */
export async function encryptDocument(entry: LibraryEntry, host: ConvertHost): Promise<string | null> {
  if (entry.encrypted || entry.local?.encrypted || entry.cloud?.encrypted) return null;
  let { info, bytes, base, seen } = await current(entry, host);
  const key = await newKey();
  const name = info.name;
  const cloudId = cloudIdOf(entry, info);
  let cloudUpdatedAt: number | undefined;
  let beside = false;
  if (cloudId) {
    const versions = await listCloudVersions(cloudId);
    const doc = await convertInAccount(cloudId, name, await sealFileWith(key, bytes), { encrypt: key, name: await sealNameWith(key, name) }, base).catch((error) => {
      // In an encrypted folder the account takes no upload that would put the two together: its own text is encrypted, and what is here goes
      // beside it, as an encrypted conflicted copy.
      if (!(error instanceof ChangedElsewhere) || !isEncryptedFolder(entry.folderId)) throw error;
      beside = true;
      return encryptTheirs(cloudId, key, name);
    });
    putDocInCatalogue(doc);
    cloudUpdatedAt = doc.updatedAt;
    // Known here from now on, whatever happens next (locked, say): the copy is sealed at the next unlock then.
    await noteEncrypted({ ...seen, cloudId }, key);
    await noteTrashed(info.id, key);
    for (const v of versions) {
      const old = new Uint8Array(await downloadCloudVersion(cloudId, v.version));
      await replaceCloudVersion(cloudId, v.version, await sealFileWith(key, old), v.name === null ? undefined : await sealNameWith(key, v.name));
    }
  }
  while (beside || !(await store({ id: info.id, name: info.name, bytes, wrappedKey: key, noVersion: true }, seen, cloudId, cloudUpdatedAt))) {
    // Moved to this browser's trash meanwhile.
    if (await sealDeleted(info.id, key)) return key;
    if (cloudId) {
      // The copy here stays, sealed as it is, with changes to send.
      await sealLeft(info.id);
      if (!beside) await basedOnConverted(seen, key, cloudId, cloudUpdatedAt);
      return key;
    }
    ({ info, bytes, seen } = await current(entry, host));
    if (seen.encrypted) return seen.wrappedKey ?? null; // in another tab
  }
  await convertLocalVersions(info.id, async (old, versionName) => ({
    bytes: await sealFileWith(key, old),
    name: versionName === null ? null : await sealNameWith(key, versionName),
  }));
  if (cloudId) {
    // Nothing is left to do of what `noteEncrypted` noted, here or in the trash.
    await sealedWhole(info.id);
    await sealDeleted(info.id, key);
  }
  // Its search index holds its text: the copy's went with the save above; one kept under the account's id goes too.
  await deleteSearchIndexes([...new Set([entry.key, ...(cloudId ? [cloudId] : [])])]);
  return key;
}

/**
 * Encrypts an account document known only from a listing, as `encryptDocument` does (with this browser's copy, if it has one): the vault
 * moving an ordinary document into an encrypted folder decrypted into it. Returns its new key.
 */
export async function encryptAccountDocument(cloud: CloudDocument, owner: string): Promise<string> {
  const local = (await listSaved()).find((d) => d.cloudId === cloud.id && (d.owner === undefined || d.owner === owner)) ?? null;
  // Read from the account (or this browser's copy, if it has changes the account hasn't yet), then converted in the account first.
  const entry: LibraryEntry = { key: local?.id ?? cloud.id, name: cloud.name, size: cloud.size, updatedAt: cloud.updatedAt, local, cloud, state: 'cloud-ahead', folderId: cloud.folderId ?? null };
  const key = await encryptDocument(entry, { owner, cloud: true });
  if (!key) throw new Error('it is encrypted already');
  return key;
}

/** Decrypts a document: its file, name and every version, in the account and here. The server can read it again. */
export async function decryptDocument(entry: LibraryEntry, host: ConvertHost): Promise<void> {
  if (!entry.local?.encrypted && !entry.cloud?.encrypted) return;
  let { info, bytes, base, seen } = await current(entry, host).catch(damaged(entry.name));
  bytes = await withoutHidden(entry.key, info.name, bytes);
  const name = info.name; // opened
  const cloudId = cloudIdOf(entry, info);
  let cloudUpdatedAt: number | undefined;
  if (cloudId) {
    // All are opened before anything is changed: while one can't be read, all of it stays encrypted. (Blobs, which needn't be held in memory.)
    const versions: { version: number; name?: string; file: Blob }[] = [];
    for (const v of await listCloudVersions(cloudId)) {
      const old = new Uint8Array(await downloadCloudVersion(cloudId, v.version));
      const called = v.name === null ? undefined : await openSealedName(v.name).catch(damaged(name, versionWhen(v.version)));
      const version = called ?? versionWhen(v.version);
      const file = await withoutHidden(entry.key, name, isSealed(old) ? await openSealedFile(old).catch(damaged(name, version)) : old, version);
      versions.push({ version: v.version, name: called, file: new Blob([file as Uint8Array<ArrayBuffer>]) });
    }
    const doc = await convertInAccount(cloudId, name, bytes, { decrypt: true, name }, base);
    putDocInCatalogue(doc);
    cloudUpdatedAt = doc.updatedAt;
    for (const v of versions) await replaceCloudVersion(cloudId, v.version, new Uint8Array(await v.file.arrayBuffer()), v.name);
  }
  const converted = seen;
  let changed = false;
  // Changed here meanwhile, the newer copy is what becomes an ordinary one, with changes to send.
  while (!(await store({ id: info.id, name: info.name, bytes, decrypt: true, noVersion: true }, seen, changed ? undefined : cloudId, cloudUpdatedAt))) {
    changed = true;
    if (cloudId && !(await getSavedInfo(info.id))) return; // deleted
    ({ info, bytes, seen } = await current({ ...entry, cloud: null, local: seen }, host));
    if (!seen.encrypted && !seen.encryptedThere) break; // in another tab
    bytes = await withoutHidden(entry.key, info.name, bytes);
  }
  if (changed && cloudId) await basedOnConverted(converted, undefined, cloudId, cloudUpdatedAt);
  await convertLocalVersions(info.id, async (old, versionName) => {
    // (One that can't be read stays as it is, with the key it needs.)
    try {
      const file = await withoutHidden(entry.key, name, isSealed(old) ? await openSealedFile(old) : old);
      return { bytes: file, name: versionName === null ? null : await openSealedName(versionName) };
    } catch (error) {
      if (error instanceof LockedError) throw error;
      return null;
    }
  });
}

/** Tells sealed bytes that don't open with their own key as what they are: a document, or a version of it, that can't be read. */
const damaged = (name: string, version?: string) => (error: unknown): never => {
  throw error instanceof SealError ? new Unreadable(name, version, error) : error;
};

/**
 * Finishes sealing the account's versions of a document whose encryption was cut short, with its `key`. Quietly does nothing it cannot do now
 * (locked, offline).
 */
export async function finishVersions(cloudId: string, key: string): Promise<void> {
  const versions = await listCloudVersions(cloudId).catch(() => []);
  for (const v of versions) {
    if (v.sealed) continue;
    const old = new Uint8Array(await downloadCloudVersion(cloudId, v.version));
    await replaceCloudVersion(cloudId, v.version, await sealFileWith(key, old), v.name === null ? undefined : await sealNameWith(key, v.name));
  }
}

/**
 * Conversions one at a time (docs/encrypted-folders.md): what the person asks for and finishing one cut short (`finishEncrypting`) would
 * otherwise convert the same document twice.
 */
let queue: Promise<unknown> = Promise.resolve();
let queued = 0;
export function exclusive<T>(work: () => Promise<T>): Promise<T> {
  queued++;
  const run = queue.then(work).finally(() => queued--);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Finishes encrypting folders whose encryption was cut short (a tab closed, the network lost): an encrypted folder is marked first, then
 * what is in it is converted one at a time, so anything left readable in one is encrypted now, and the folders inside it too. Only while
 * unlocked (the server refuses readable saves to what is left meanwhile). Answers whether it did anything. `folders` and `entries` are the
 * library as shown.
 */
export async function finishEncrypting(folders: readonly Folder[], entries: readonly LibraryEntry[], host: ConvertHost): Promise<boolean> {
  if (!isUnlocked() || queued > 0) return false;
  const readable = (e: LibraryEntry) => !e.encrypted && !e.locked && !e.local?.encrypted && !e.cloud?.encrypted;
  const unfinished = folders.filter(
    (top) => top.encrypted && !top.locked && !isEncryptedFolder(top.parentId) && (foldersUnder(folders, top.id).some((f) => !f.encrypted) || entriesIn(top, folders, entries).some(readable)),
  );
  if (!unfinished.length) return false;
  await exclusive(async () => {
    for (const top of unfinished) await encryptFolder(top, folders, entries, host);
  });
  return true;
}

/**
 * Learns, for certain, what the person has encrypted: the account's documents, folders and trash (signed in with sync), and this browser's
 * copies, folders and trash. Before a key is made or first used to encrypt with (`ensureKey`, ui.ts), so a second key is never made beside
 * the first because the library had not been listed. What is gone for good is forgotten, so a new key can be set up once nothing encrypted
 * is left (a lost key). Throws when the account can't be reached.
 */
export async function learnEncrypted(host: ConvertHost): Promise<void> {
  const [saved, trashed] = await Promise.all([listSaved(), listTrashedSaved()]);
  // Another account's copies in this browser are not this person's. Signed out, or without sync, whose they are can't be told: all count.
  const here = [...trashed.map((t) => t.info), ...saved].filter((s) => !host.owner || !s.owner || s.owner === host.owner).flatMap((s) => [s.wrappedKey, s.encryptedThere]);
  if (!host.cloud) {
    const folders = await listLocalFolders();
    knowFolders(folders);
    knowOnlyKeys([...here, ...folders.map((f) => f.wrappedKey)]);
    return;
  }
  const [docs, folders, keys] = await Promise.all([listDocuments(), listFolders(), wrappedKeysInAccount()]);
  knowDocuments(docs);
  knowFolders(folders);
  knowOnlyKeys([...here, ...keys]);
}

/** Documents in the trash that are still readable: in the account's (`cloud`), and in this browser's (`local`), by id. */
export interface ReadableTrash {
  cloud: string[];
  local: string[];
}

/**
 * What was deleted from a folder (or a folder inside it) before it was encrypted, and is still readable in the trash until it is deleted
 * for good: encrypting the folder doesn't reach it, so the person is offered to delete it now (docs/encrypted-folders.md).
 */
export async function readableTrashIn(folder: Folder, folders: readonly Folder[], host: ConvertHost): Promise<ReadableTrash> {
  const tree = new Set([folder.id, ...foldersUnder(folders, folder.id).map((f) => f.id)]);
  const inTree = (id: string | null | undefined) => !!id && tree.has(id);
  const local = (await listTrashedSaved()).filter((r) => !r.info.encrypted && inTree(r.info.folderId)).map((r) => r.info.id);
  const cloud = host.cloud ? (await listTrash()).filter((d) => !d.encrypted && inTree(d.folderId)).map((d) => d.id) : [];
  return { cloud, local };
}

/** Deletes those documents for good, in the account and here. */
export async function purgeReadableTrash(trash: ReadableTrash): Promise<void> {
  for (const id of trash.cloud) await purgeTrash(id);
  for (const id of trash.local) await purgeTrashedSaved(id);
}

/** The folders under `root` (not itself), parents before children. */
function foldersUnder(folders: readonly Folder[], root: string): Folder[] {
  const out: Folder[] = [];
  const walk = (parent: string) => {
    for (const f of folders) {
      if (f.parentId !== parent) continue;
      out.push(f);
      walk(f.id);
    }
  };
  walk(root);
  return out;
}

/** The documents in a folder and every folder inside it. */
export function entriesIn(folder: Folder, folders: readonly Folder[], entries: readonly LibraryEntry[]): LibraryEntry[] {
  const tree = new Set([folder.id, ...foldersUnder(folders, folder.id).map((f) => f.id)]);
  return entries.filter((e) => e.folderId !== null && tree.has(e.folderId));
}

/** Marks a folder encrypted (with its key, its name sealed inside an encrypted folder) or not, in the account or here. */
async function setFolder(folder: Folder, change: { encrypted: true; wrappedKey: string; name: string } | { encrypted: false; name: string }, host: ConvertHost): Promise<void> {
  noteFolder({ id: folder.id, parentId: folder.parentId, ...(change.encrypted ? { encrypted: true, wrappedKey: change.wrappedKey } : {}) });
  if (host.cloud) {
    const result = await whileChanging(folder.id, putFolders([{ id: folder.id, name: change.name, encrypted: change.encrypted, ...(change.encrypted ? { wrappedKey: change.wrappedKey } : {}) }]));
    throwIfFailed(result);
    addFoldersToCatalogue(result.ok);
    return;
  }
  const inside = isEncryptedFolder(folder.parentId);
  const name = change.encrypted && inside ? await sealNameWith(change.wrappedKey, change.name) : change.name;
  await updateLocalFolder(folder.id, { ...change, name }, Date.now());
}

/** What a folder conversion reports as it goes: how many of its documents are done. */
export type Progress = (done: number, total: number) => void;

/**
 * Encrypts a folder: it is marked encrypted first (so whatever is added meanwhile is encrypted on the way in), then every folder inside it,
 * parents first, with sealed names, then every document in it. `folders` and `entries` are the library as shown (names opened).
 */
export async function encryptFolder(folder: Folder, folders: readonly Folder[], entries: readonly LibraryEntry[], host: ConvertHost, progress?: Progress): Promise<void> {
  if (!folder.encrypted) await setFolder(folder, { encrypted: true, wrappedKey: await newKey(), name: folder.name }, host);
  const inside = foldersUnder(folders, folder.id);
  for (const sub of inside) if (!sub.encrypted) await setFolder(sub, { encrypted: true, wrappedKey: await newKey(), name: sub.name }, host);
  const tree = new Set([folder.id, ...inside.map((f) => f.id)]);
  const docs = entries.filter((e) => e.folderId !== null && tree.has(e.folderId) && !e.encrypted && !e.local?.encrypted && !e.cloud?.encrypted);
  await convertEach(docs, (entry) => encryptDocument(entry, host), progress);
}

/**
 * Decrypts a folder: it and every folder inside it stop being encrypted, parents first (a folder inside an encrypted one can't be), then
 * every document in them is decrypted.
 */
export async function decryptFolder(folder: Folder, folders: readonly Folder[], entries: readonly LibraryEntry[], host: ConvertHost, progress?: Progress): Promise<void> {
  const inside = foldersUnder(folders, folder.id);
  for (const f of [folder, ...inside]) if (f.encrypted) await setFolder(f, { encrypted: false, name: f.name }, host);
  const tree = new Set([folder.id, ...inside.map((f) => f.id)]);
  const docs = entries.filter((e) => e.folderId !== null && tree.has(e.folderId) && (e.local?.encrypted || e.cloud?.encrypted));
  await convertEach(docs, (entry) => decryptDocument(entry, host), progress);
}
