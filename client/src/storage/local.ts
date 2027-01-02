// Documents saved in this browser (IndexedDB). Signed out, these are the user's documents and
// nothing leaves the device. Signed in, the account is where documents live and these are its
// cache: each is marked with the account it belongs to and linked to its cloud copy (../library.ts).
import type { DocIndex } from '@golemdocs/docx';
import { HISTORY_SNAPSHOT_MAX, isSealed, isSealedName, isSealedSize, LOCAL_LIMITS, SEALED_NAME_PREFIX, sealedKeyId, sealedNameKeyId, TRASH_MS, byteBudget, sameFolderName, shouldCheckpoint, versionsToDrop, wrappedKeyId, type VersionStamp } from '@golemdocs/ops';
import type { Folder } from '../folders.ts';
import { notedOwn } from '../pages/ownBytes.ts';
import { t } from '../i18n/index.ts';
import { traced } from '../quietRunner.ts';
import { isEncryptedFolder, keyReplaced, knowKey, knowVersionKey, LockedError, markSealedCopy, newKey, opens, openSealedFile, openSealedName, sealFileWith, sealNameWith, wrappedFor } from '../encryption/session.ts';
import { CHUNK_ALGO, CHUNK_MIN_FILE, assemble, chunkBytes } from './chunker.ts';
import type { Chunked } from './chunker.ts';
import type { JournalMarker } from './editJournal.ts';
import { isConversationFile } from '../chat/conversation.ts';

export interface SavedInfo {
  id: string;
  name: string;
  size: number;
  updatedAt: number;
  /** The account (user id) this is a copy for; absent for a document made while signed out. */
  owner?: string;
  /** The cloud document this is a copy of, once it has been saved to (or opened from) the cloud. */
  cloudId?: string;
  /** How far through the edit journal of the session that saved it this copy reaches (see editJournal.ts). Only that session's saves have one. */
  journal?: JournalMarker;
  /** The account's document this was made from, as a copy of its own (a conflicted copy, an older version): a page from elsewhere is one in it too (docs/html-pages.md §1). */
  copyOf?: string;
  /**
   * It came from the account without word that a page in it is only the person's own, and the account's list hasn't said so since: what was
   * heard of the document before may be of another version (docs/html-pages.md §1). Kept through edits made here.
   */
  unsure?: true;
  /** `updatedAt` as of the last time this copy and the cloud copy were identical. */
  cloudSyncedAt?: number;
  /** The cloud copy's `updatedAt` as of that sync (the server's clock), to tell whether it has changed since. */
  cloudUpdatedAt?: number;
  /** It was given a name here that the account hasn't been told yet (see ../names.ts): sent when next possible, after a restart too. */
  nameUnsent?: true;
  /** The folder it is in (see ../folders.ts); absent at the top level. */
  folderId?: string;
  /** The account it was a copy for, until that account lost sync (see `releaseToGuest`); its cloud link is that account's. */
  releasedFrom?: string;
  /**
   * Encrypted (docs/encrypted-folders.md): its bytes, name and version names are kept sealed with its item key (`wrappedKey`), here as in
   * the account, and `getSaved` opens them only while that key is unlocked. No thumbnail, undo steps or search index is kept for it.
   */
  encrypted?: true;
  wrappedKey?: string;
  /**
   * The account's document was encrypted on another device since this copy was made: its wrapped item key there, from the account's list
   * (`noteEncryptedThere`). What is kept here is still readable, so it counts as locked until it is sealed, once its key is open
   * (`sealLeft`, ../library.ts); it stays until the versions kept here are sealed too, so one cut short is finished later.
   */
  encryptedThere?: string;
  /**
   * A conversation with an AI model (docs/ai-chat.md), wherever it is: shown as a chat in the lists and in the chat panel's list. Set
   * from the bytes on every save of a `.md`; absent on copies saved before it was kept (main.ts checks those once) and on anything else.
   */
  conversation?: boolean;
  /**
   * The blank a New starts from, as nothing has been typed in it yet: no version is kept of it when a save replaces it. `listed`: stored
   * only so that it is listed, a moment before its first save (see `waitsForFirstSave` in ../sync.ts); `saved`: saved like any other.
   */
  blank?: 'listed' | 'saved';
  /** The account's version (`cloudUpdatedAt`) that is such a blank: the account is told not to keep it when a save replaces it. */
  cloudBlank?: number;
}

/** A first-page thumbnail, and which save of the document it shows. */
export interface Thumbnail {
  blob: Blob;
  /** The `updatedAt` of the saved copy it was rendered from. */
  forUpdatedAt: number;
}

const DB_NAME = 'word';
const META = 'meta';
const BYTES = 'bytes';
const THUMBS = 'thumbs';
const FOLDERS = 'folders';
const SEARCH = 'search';
// A document of CHUNK_MIN_FILE bytes or more is kept as chunks (see chunker.ts) rather than as one value in BYTES: its manifest
// (the chunks in order), the chunks by hash, and how many documents hold each (so a chunk goes when the last one lets go).
const MANIFESTS = 'manifests';
const CHUNKS = 'chunks';
const CHUNK_REFS = 'chunkRefs';
// A document's history in this browser (see "History" below): its checkpoints' details by document id, and what each one holds by `<id>/<version>`.
const HISTORY = 'history';
const HISTORY_DATA = 'historyData';
// Documents deleted from this browser, kept for 30 days (see "Trash" below): their catalogue records by document id. Everything else about them (bytes, chunks, history, thumbnail) stays where it was.
const TRASH = 'trash';
// The last version a document and its cloud copy agreed on (see "Synced base" below), by document id: what a merge starts from.
const BASES = 'bases';
// Memory images (see docs/spreadsheets.md, "The memory image"): a document's in-memory form, kept by document id next to its file
// so the next open maps it instead of reading the file. Per device, never uploaded; used only while it matches the file.
const IMAGES = 'images';
// Undo history (see "Undo history" below): what each document's undo and redo steps take (UNDO) and the steps themselves, as JSON
// (UNDO_DATA), by document id. Per device, never uploaded; written with the bytes they belong to, and gone with any write without them.
const UNDO = 'undo';
const UNDO_DATA = 'undoData';

/** What is stored of a document kept as chunks. */
export interface StoredManifest {
  algo: string;
  size: number;
  /** The chunks in order (a hash may repeat), and the length of each. */
  hashes: string[];
  lengths: number[];
  /** The chunks the cloud copy is known to have, as of the last upload or download (see library.ts). */
  syncedHashes?: string[];
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 10);
      request.onupgradeneeded = (event) => {
        const from = event?.oldVersion ?? 0;
        if (from < 1) {
          request.result.createObjectStore(META, { keyPath: 'id' });
          request.result.createObjectStore(BYTES);
        }
        if (from < 2) request.result.createObjectStore(THUMBS);
        if (from < 3) request.result.createObjectStore(FOLDERS, { keyPath: 'id' });
        if (from < 4) request.result.createObjectStore(SEARCH);
        if (from < 5) {
          request.result.createObjectStore(MANIFESTS);
          request.result.createObjectStore(CHUNKS);
          request.result.createObjectStore(CHUNK_REFS);
        }
        if (from < 6) {
          request.result.createObjectStore(HISTORY);
          request.result.createObjectStore(HISTORY_DATA);
        }
        if (from < 7) request.result.createObjectStore(TRASH);
        if (from < 8) request.result.createObjectStore(BASES);
        if (from < 9) request.result.createObjectStore(IMAGES);
        if (from < 10) {
          request.result.createObjectStore(UNDO);
          request.result.createObjectStore(UNDO_DATA);
        }
      };
      request.onsuccess = () => {
        // Let another tab delete (or upgrade) the database instead of blocking it.
        request.result.onversionchange = () => {
          request.result.close();
          dbPromise = null;
        };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error ?? new Error(t('app.storageOpenFailed')));
    }).catch((error) => {
      dbPromise = null; // storage can be blocked (private windows, policies); try again next time
      throw error;
    });
  }
  return dbPromise;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error(t('app.storageAborted')));
  });
}

/** Saved documents, most recently saved first. */
export async function listSaved(): Promise<SavedInfo[]> {
  const db = await openDb();
  const all = await done(db.transaction(META).objectStore(META).getAll() as IDBRequest<SavedInfo[]>);
  for (const info of all) {
    if (info.encrypted) seen(info);
    knowKey(info.encryptedThere);
  }
  return all.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/**
 * A saved document. An encrypted one is opened (its bytes and name), and so needs its key unlocked: else this throws `LockedError`. So does
 * one encrypted on another device, though it is still readable here (`SavedInfo.encryptedThere`).
 * `sealed` reads it as stored, sealed, which is what is uploaded.
 */
export async function getSaved(id: string, options: { sealed?: boolean } = {}): Promise<{ info: SavedInfo; bytes: ArrayBuffer } | null> {
  return opened(await readStored(id, META, (record) => record as SavedInfo | undefined), options);
}

/** A document in this browser's trash, with its bytes: to look at before bringing it back. Null if it isn't there (or is damaged). Opened as `getSaved` opens. */
export async function getTrashedSaved(id: string, options: { sealed?: boolean } = {}): Promise<{ info: SavedInfo; bytes: ArrayBuffer } | null> {
  return opened(await readStored(id, TRASH, (record) => (record as TrashedSaved | undefined)?.info), options);
}

/** A stored copy as read: an encrypted one opened, unless it is wanted `sealed` (docs/encrypted-folders.md). */
async function opened(stored: { info: SavedInfo; bytes: ArrayBuffer } | null, options: { sealed?: boolean }): Promise<{ info: SavedInfo; bytes: ArrayBuffer } | null> {
  if (stored?.info.encrypted) seen(stored.info);
  if (!stored || options.sealed) return stored;
  if (!stored.info.encrypted) {
    if (stored.info.encryptedThere && !(await opens(stored.info.encryptedThere))) throw new LockedError();
    return stored;
  }
  // Marked encrypted, and readable all the same (`isTorn`): it opens as it is, once its key is.
  if (!isSealed(new Uint8Array(stored.bytes))) {
    if (!(await opens(stored.info.wrappedKey))) throw new LockedError();
    return { info: isSealedName(stored.info.name) ? await openInfo(stored.info) : stored.info, bytes: stored.bytes };
  }
  return { info: await openInfo(stored.info), bytes: (await openSealedFile(new Uint8Array(stored.bytes))).slice().buffer as ArrayBuffer };
}

/**
 * A copy marked encrypted that a save wrote over readable, as versions before 0.71.3 could when it was sealed that moment: nothing of it is
 * lost, but its file is no sealed one, so it couldn't be opened. Told by its name, which that save wrote too, and a sealed name never looks like.
 * (Not `isSealedName`: a very long name is longer sealed than any the account takes.)
 */
export const isTorn = (info: Pick<SavedInfo, 'encrypted' | 'wrappedKey' | 'name'>): boolean => !!info.encrypted && !!info.wrappedKey && !info.name.startsWith(SEALED_NAME_PREFIX);

/** Whether a copy is one, or may be one that was renamed since, which sealed its name: its size is none a sealed file has. Its file says for sure. */
export const mayBeTorn = (info: SavedInfo): boolean => isTorn(info) || (!!info.encrypted && !!info.wrappedKey && !isSealedSize(info.size));

/** Seals such a copy again, as it is, with its key. Null, having written nothing, if it was saved or renamed since it was `seen` (as stored). */
export function sealTorn(seen: SavedInfo, bytes: ArrayBuffer): Promise<SavedInfo | null> {
  return saveSavedOver({ id: seen.id, name: seen.name, bytes, wrappedKey: seen.wrappedKey, noVersion: true, sameSave: true, ...(seen.journal && { journal: seen.journal }) }, seen);
}

/** An encrypted copy has been read: the session learns it is one, and its key. */
function seen(info: SavedInfo): void {
  markSealedCopy(info.id);
  knowKey(info.wrappedKey);
}

/** An encrypted document's record with its name opened (see `getSaved`). */
export async function openInfo(info: SavedInfo): Promise<SavedInfo> {
  return info.encrypted ? { ...info, name: await openSealedName(info.name) } : info;
}

/** A document's info, from `infoStore` (the saved documents, or the trash), and its bytes, whole or put back together from its chunks. */
async function readStored(id: string, infoStore: string, infoOf: (record: unknown) => SavedInfo | undefined): Promise<{ info: SavedInfo; bytes: ArrayBuffer } | null> {
  const db = await openDb();
  const tx = db.transaction([infoStore, BYTES, MANIFESTS, CHUNKS]);
  const [record, bytes, manifest] = await Promise.all([
    done(tx.objectStore(infoStore).get(id) as IDBRequest<unknown>),
    done(tx.objectStore(BYTES).get(id) as IDBRequest<ArrayBuffer | undefined>),
    done(tx.objectStore(MANIFESTS).get(id) as IDBRequest<StoredManifest | undefined>),
  ]);
  const info = infoOf(record);
  if (!info) return null;
  if (!manifest) return bytes ? { info, bytes } : null;
  // Kept as chunks: put back together (a missing chunk means the copy is damaged, which reads as no copy).
  const chunks = tx.objectStore(CHUNKS);
  const found = await Promise.all([...new Set(manifest.hashes)].map(async (h) => [h, await done(chunks.get(h) as IDBRequest<ArrayBuffer | undefined>)] as const));
  const byHash = new Map(found.flatMap(([h, bytes]) => (bytes ? [[h, new Uint8Array(bytes)] as const] : [])));
  const whole = assemble({ algo: CHUNK_ALGO, size: manifest.size, chunks: manifest.hashes.map((h, i) => ({ h, n: manifest.lengths[i]! })) }, (h) => byHash.get(h));
  return whole ? { info, bytes: whole.buffer as ArrayBuffer } : null;
}

/** A document kept as chunks: what it is made of, without the chunks (null for one kept whole, or no document). */
export async function getSavedManifest(id: string): Promise<{ info: SavedInfo; manifest: StoredManifest } | null> {
  const db = await openDb();
  const tx = db.transaction([META, MANIFESTS]);
  const [info, manifest] = await Promise.all([done(tx.objectStore(META).get(id) as IDBRequest<SavedInfo | undefined>), done(tx.objectStore(MANIFESTS).get(id) as IDBRequest<StoredManifest | undefined>)]);
  return info && manifest ? { info, manifest } : null;
}

/** Chunks by hash (those that are stored). */
export async function getChunks(hashes: readonly string[]): Promise<Map<string, Uint8Array>> {
  const db = await openDb();
  const store = db.transaction(CHUNKS).objectStore(CHUNKS);
  const found = await Promise.all([...new Set(hashes)].map(async (h) => [h, await done(store.get(h) as IDBRequest<ArrayBuffer | undefined>)] as const));
  return new Map(found.flatMap(([h, bytes]) => (bytes ? [[h, new Uint8Array(bytes)] as const] : [])));
}

interface WriteInput {
  id?: string;
  name: string;
  bytes: Uint8Array | ArrayBuffer;
  /** The account it belongs to; kept from the saved copy when absent. */
  owner?: string;
  /** The folder it goes in; kept from the saved copy when absent. */
  folderId?: string;
  /** What it is a copy of (`SavedInfo.copyOf`); kept from the saved copy when absent. */
  copyOf?: string;
  /** A copy of bytes that aren't known to be the person's own (`SavedInfo.unsure`). From the account, the bytes themselves say (`notedOwn`) where this doesn't. */
  unsure?: boolean;
  /** Written with the bytes, so a crash can't leave a copy that doesn't say which edits it holds. Absent, whatever was there goes: these bytes aren't that session's. */
  journal?: JournalMarker;
  /** The open document's undo and redo steps as these bytes stand (see "Undo history"). Absent, whatever was kept goes: they belong to other bytes. */
  undo?: string;
  /** Only over a copy of the same cloud document with nothing unsent (see `keepSyncedCopy` in ../library.ts): otherwise nothing is written. */
  onlyIfSent?: boolean;
  /** Only over the copy as it was saved then (its `updatedAt`), and with the name it had (as stored), or only where there is `none`: otherwise nothing is written. */
  onlyOver?: { updatedAt: number; name: string } | 'none';
  /** The account's version is not written over a newer one of it (which may have been encrypted meanwhile), nor beside another copy of it: nothing is, then. */
  notOlder?: boolean;
  /** An encrypted document's wrapped item key: from the account, or a conversion's new one. */
  wrappedKey?: string;
  /** A conversion to an ordinary document: the bytes and name are readable, and the copy stops being encrypted. */
  decrypt?: true;
  /** No version is kept of what this save replaces (a conversion: it would be the copy in the other form). */
  noVersion?: true;
  /** The copy as it is, only sealed (`sealSaved`): it keeps its dates, so what of it the account has, and what was kept to go back into it, still fit. */
  sameSave?: true;
  /** These bytes are a new document's blank (`SavedInfo.blank`). Absent, the copy is one no more. */
  blank?: 'listed' | 'saved';
  /** Set by `sealed`: whether the bytes and name are sealed. */
  encrypted?: boolean;
}

/**
 * What a save stores, for an encrypted document (docs/encrypted-folders.md): its bytes and name sealed with its item key, and no undo
 * steps. A new document saved into an encrypted folder gets its key here. Bytes that come sealed (from the account) are stored as they are,
 * so a copy is recognised as encrypted from its file. An ordinary document is not encrypted by being saved or moved: that is a conversion.
 * `form` is what the copy was as this was decided: the write is only good for a copy still in it (`commit`).
 */
async function sealed(db: IDBDatabase, input: WriteInput, view: Uint8Array): Promise<{ input: WriteInput; view: Uint8Array; form: Form }> {
  const existing = input.id ? ((await done(db.transaction(META).objectStore(META).get(input.id))) as SavedInfo | undefined) : undefined;
  const form = formOf(existing);
  if (input.decrypt) {
    if (isSealed(view)) throw new Error('a decrypted document’s file is readable');
    return { input: { ...input, encrypted: false }, view, form };
  }
  const folderId = input.folderId ?? existing?.folderId;
  let key = input.wrappedKey ?? (existing?.encrypted ? existing.wrappedKey : undefined) ?? (isSealed(view) ? (wrappedFor(sealedKeyId(view)) ?? undefined) : undefined);
  if (!key && isEncryptedFolder(folderId)) {
    if (existing && input.folderId !== undefined && input.folderId !== existing.folderId) throw new Error('an ordinary document is encrypted before it goes into an encrypted folder');
    // A new document in an encrypted folder is encrypted from the start; one that was there before the folder was is converted (convert.ts).
    if (!existing) key = await newKey();
  }
  // An ordinary document stays as it is, even one whose file happens to start like a sealed one.
  if (!key) return { input, view, form };
  const bytes = await sealFileWith(key, view);
  const name = await sealNameWith(key, input.name);
  return { input: { ...input, name, undo: undefined, encrypted: true, wrappedKey: key }, view: bytes, form };
}

/** Which form a copy is stored in: the wrapped key it is sealed with, or null for a readable one (or none). */
type Form = string | null;
const formOf = (info: SavedInfo | undefined): Form => (info?.encrypted ? (info.wrappedKey ?? '') : null);
/** How often a write starts again because the copy was sealed, opened or given another key while it was made ready. */
const TURNS = 20;

/** A copy of bytes that owns its buffer exactly (a view of a bigger buffer would take all of it into the database). */
const own = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer as ArrayBuffer;

async function write(input: WriteInput, cloud?: { id: string; updatedAt?: number }): Promise<SavedInfo> {
  if (!input.undo) return (await writeUnlessUnsent(input, cloud))!;
  let info: SavedInfo;
  try {
    info = (await writeUnlessUnsent(input, cloud))!;
  } catch (e) {
    // Kept undo steps never make a save fail: past the browser's quota, the document is saved without them (which drops the old ones).
    if ((e as Error)?.name !== 'QuotaExceededError') throw e;
    return (await writeUnlessUnsent({ ...input, undo: undefined }, cloud))!;
  }
  void trimUndo().catch(() => undefined);
  return info;
}

/** `write`, except that with `onlyIfSent` it writes nothing (and is null) over a copy that has changes the cloud hasn't got, with `onlyOver` over one saved or renamed since, and with `notOlder` over a newer version. */
async function writeUnlessUnsent(asked: WriteInput, cloud?: { id: string; updatedAt?: number }): Promise<SavedInfo | null> {
  const given = cloud ? { ...asked, unsure: asked.unsure ?? !notedOwn(asked.bytes) } : asked;
  const db = await openDb();
  const bytes = given.bytes instanceof Uint8Array ? given.bytes : new Uint8Array(given.bytes);
  const id = given.id ?? crypto.randomUUID();
  for (let turn = 0; turn < TURNS; turn++) {
    const { input, view, form } = await sealed(db, given, bytes);
    // Chunking is done before the transaction (it is not database work, and a transaction ends when it waits for anything else).
    let plan: Chunked | null = null;
    if (view.length >= CHUNK_MIN_FILE) {
      const before = input.id ? await readManifest(db, input.id) : undefined;
      plan = await traced('chunkBytes', () => chunkBytes(view, new Set(before?.hashes)));
    }
    // Does this save replace a version worth keeping? Decided before, while it can still be read (see "History").
    const previous = input.id && !input.noVersion ? await versionDue(db, input.id, view.length) : null;
    for (;;) {
      const unsent = cloud && input.id ? await unsentName(db, input, cloud.id) : null;
      const info = await commit(db, id, input, view, plan, form, cloud, previous, unsent);
      if (info === 'unsent') return null;
      // Sealed, opened or given another key meanwhile: these bytes are in the form it had, so all of it is made ready again.
      if (info === 'turned') break;
      if (info) {
        if (previous?.whole) await keepWhole(db, id, previous.info, previous.whole);
        return info;
      }
      // What was stored changed while this was being made ready (another tab saved it): everything is sent again, nothing assumed.
      if (plan) plan = await traced('chunkBytes', () => chunkBytes(view, new Set()));
    }
  }
  throw new Error(t('app.storageAborted'));
}

/**
 * The name given to the copy here that the account hasn't got yet, as the copy is to keep it once the account's version (`input`) is in it:
 * sealed for an encrypted one, readable for an ordinary one, whichever it was here (it may have been encrypted or decrypted on another
 * device meanwhile). `name` is null when that can't be told while locked: the copy takes the account's. Null when there is no such name.
 */
async function unsentName(db: IDBDatabase, input: WriteInput, cloudId: string): Promise<{ was: string; name: string | null } | null> {
  const existing = (await done(db.transaction(META).objectStore(META).get(input.id!))) as SavedInfo | undefined;
  if (!existing?.nameUnsent || existing.cloudId !== cloudId) return null;
  const was = existing.name;
  const encrypted = input.encrypted ?? !!existing.encrypted;
  // (Encrypted again elsewhere, it has another key.)
  if (encrypted === !!existing.encrypted && (!encrypted || input.wrappedKey === existing.wrappedKey)) return { was, name: was };
  const turned = encrypted ? openSealedName(was).then((name) => sealNameWith(input.wrappedKey!, name)) : openSealedName(was);
  return { was, name: await turned.catch(() => null) };
}

async function readManifest(db: IDBDatabase, id: string): Promise<StoredManifest | undefined> {
  return (await done(db.transaction(MANIFESTS).objectStore(MANIFESTS).get(id))) as StoredManifest | undefined;
}

/** Lets go of the chunks a stored manifest holds (those nobody else holds are deleted), and forgets the manifest. */
async function release(tx: IDBTransaction, id: string, manifest?: StoredManifest): Promise<void> {
  const manifests = tx.objectStore(MANIFESTS);
  const stored = manifest ?? ((await done(manifests.get(id))) as StoredManifest | undefined);
  if (!stored) return;
  await letGo(tx, new Set(stored.hashes));
  manifests.delete(id);
}

/** One document's hold on each of these chunks ends. */
async function letGo(tx: IDBTransaction, hashes: Iterable<string>): Promise<void> {
  const refs = tx.objectStore(CHUNK_REFS);
  const chunks = tx.objectStore(CHUNKS);
  const list = [...hashes];
  const counts = await Promise.all(list.map(async (h) => ((await done(refs.get(h))) as number | undefined) ?? 1));
  list.forEach((h, i) => {
    if (counts[i]! <= 1) {
      refs.delete(h);
      chunks.delete(h);
    } else refs.put(counts[i]! - 1, h);
  });
}

/**
 * Writes a document in one transaction: null (having written nothing) if a chunk the plan counted on is not there, or its name changed meanwhile;
 * 'turned' (the same) if the copy is no longer in the `form` this was made ready for: written over a copy sealed since, readable bytes would be
 * taken for a sealed file, and nothing could open it.
 */
async function commit(db: IDBDatabase, id: string, input: WriteInput, view: Uint8Array, plan: Chunked | null, form: Form, cloud?: { id: string; updatedAt?: number }, previous?: DueVersion | null, unsent?: { was: string; name: string | null } | null): Promise<SavedInfo | null | 'unsent' | 'turned'> {
  const tx = db.transaction([META, BYTES, MANIFESTS, CHUNKS, CHUNK_REFS, HISTORY, HISTORY_DATA, BASES, UNDO, UNDO_DATA, THUMBS, SEARCH, IMAGES], 'readwrite');
  const meta = tx.objectStore(META);
  const manifests = tx.objectStore(MANIFESTS);
  const existing = input.id ? ((await done(meta.get(input.id))) as SavedInfo | undefined) : undefined;
  // Checked here, in the transaction that writes, so a save made since the caller looked is never written over.
  if (input.onlyIfSent && existing && (existing.cloudId !== cloud?.id || existing.updatedAt > (existing.cloudSyncedAt ?? 0))) {
    await finished(tx);
    return 'unsent';
  }
  if (input.onlyOver && (input.onlyOver === 'none' ? existing : existing?.updatedAt !== input.onlyOver.updatedAt || existing.name !== input.onlyOver.name)) {
    await finished(tx);
    return 'unsent';
  }
  if (input.notOlder && cloud) {
    const newer = existing?.cloudId === cloud.id && cloud.updatedAt !== undefined && (existing.cloudUpdatedAt ?? 0) > cloud.updatedAt;
    // None there was when it was looked for: another was made meanwhile (to be encrypted, say), and this would be a second one beside it.
    const another = !existing && ((await done(meta.getAll())) as SavedInfo[]).some((d) => d.cloudId === cloud.id && (d.owner === undefined || d.owner === input.owner));
    if (newer || another) {
      await finished(tx);
      return 'unsent';
    }
  }
  if (existing && formOf(existing) !== form) {
    await finished(tx);
    return 'turned';
  }
  // Renamed here since its name was looked at (`unsentName`): looked at again.
  if (cloud && existing?.nameUnsent && existing.cloudId === cloud.id && existing.name !== unsent?.was) {
    await finished(tx);
    return null;
  }
  const old = input.id ? ((await done(manifests.get(input.id))) as StoredManifest | undefined) : undefined;
  let write: (() => void) | null = null;
  if (plan) {
    const wanted = new Set(plan.manifest.chunks.map((c) => c.h));
    const had = new Set(old?.hashes);
    const fresh = new Map(plan.fresh.map((f) => [f.hash, f.bytes]));
    const adds = [...wanted].filter((h) => !had.has(h));
    const drops = [...had].filter((h) => !wanted.has(h));
    const refs = tx.objectStore(CHUNK_REFS);
    const held = await Promise.all(adds.map(async (h) => ((await done(refs.get(h))) as number | undefined) ?? 0));
    // A chunk nobody holds and the plan did not bring: it was counted on from an earlier copy that has changed since.
    if (adds.some((h, i) => held[i] === 0 && !fresh.has(h))) {
      await finished(tx);
      return null;
    }
    // A checkpoint of the chunked version being replaced holds its chunks before the save lets go of the ones it drops.
    if (previous && old && existing?.updatedAt === previous.info.updatedAt) await holdChunked(tx, id, previous.info, old);
    // What was stored of the cloud copy still is; a copy that has just come from the cloud is the cloud copy.
    const synced = cloud ? [...wanted] : old?.syncedHashes;
    write = () => {
      adds.forEach((h, i) => {
        if (held[i] === 0) tx.objectStore(CHUNKS).put(own(fresh.get(h)!), h);
        refs.put(held[i]! + 1, h);
      });
      manifests.put(
        {
          algo: plan.manifest.algo,
          size: plan.manifest.size,
          hashes: plan.manifest.chunks.map((c) => c.h),
          lengths: plan.manifest.chunks.map((c) => c.n),
          ...(synced && { syncedHashes: synced }),
        } satisfies StoredManifest,
        id,
      );
      tx.objectStore(BYTES).delete(id);
    };
    if (drops.length) await letGo(tx, drops);
  } else if (old) {
    if (previous && existing?.updatedAt === previous.info.updatedAt) await holdChunked(tx, id, previous.info, old);
    await release(tx, id, old);
  }
  const info: SavedInfo = {
    ...existing,
    id,
    ...(input.owner !== undefined && { owner: input.owner }),
    ...(input.folderId !== undefined && { folderId: input.folderId }),
    ...(input.copyOf !== undefined && { copyOf: input.copyOf }),
    ...(input.unsure && { unsure: true }),
    name: input.name,
    size: view.length,
    // Strictly increasing per document, so "saved after the last sync" is always decidable.
    updatedAt: input.sameSave && existing ? existing.updatedAt : Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
  };
  if (cloud && !input.unsure) delete info.unsure;
  // The account's version came readable: its document is an ordinary one again.
  if (cloud && !input.encrypted) delete info.encryptedThere;
  // A name given here that the account hasn't got stays, whatever name the account's version comes with. One given with a save is as new.
  // (An encrypted copy's names are sealed, each differently, so they can't be told apart here: its name goes with its upload.)
  if (cloud) {
    if (existing?.nameUnsent && existing.cloudId === cloud.id) {
      if (unsent?.name != null) info.name = unsent.name;
      else delete info.nameUnsent;
    }
  } else if (existing?.cloudId && existing.name !== input.name && !existing.encrypted && !input.encrypted) info.nameUnsent = true;
  if (input.journal) info.journal = input.journal;
  else delete info.journal;
  // Over something that is no blank it is none, whatever the page thinks: another tab, the vault or the account wrote there meanwhile.
  if (input.blank && (!existing || existing.blank)) info.blank = input.blank;
  else delete info.blank;
  if (input.encrypted) {
    info.encrypted = true;
    if (input.wrappedKey) info.wrappedKey = input.wrappedKey;
    seen(info);
    // Nothing readable made from it is kept beside it (docs/encrypted-folders.md): its thumbnail, search index, memory image and the
    // readable base a merge starts from (the sealed one stays, for a merge once it is decrypted elsewhere: `followDecrypted`, ../library.ts).
    tx.objectStore(THUMBS).delete(id);
    tx.objectStore(SEARCH).delete(id);
    tx.objectStore(IMAGES).delete(id);
    const base = (await done(tx.objectStore(BASES).get(id))) as SyncedBase | undefined;
    if (base && !isSealed(new Uint8Array(base.bytes))) tx.objectStore(BASES).delete(id);
  } else if (input.encrypted === false) {
    delete info.encrypted;
    delete info.wrappedKey;
    delete info.encryptedThere;
  }
  // Whether it is a chat, read from what is saved (never from a sealed copy, whose bytes can't be read here).
  if (!info.encrypted && /\.md$/i.test(input.name)) info.conversation = isConversationFile(input.name, view);
  else delete info.conversation;
  if (cloud) {
    info.cloudId = cloud.id;
    info.cloudSyncedAt = info.updatedAt;
    if (cloud.updatedAt !== undefined) info.cloudUpdatedAt = cloud.updatedAt;
  }
  meta.put(info);
  if (existing?.encrypted && existing.wrappedKey && existing.wrappedKey !== info.wrappedKey) {
    const key = existing.wrappedKey;
    await keepVersionKeys(tx, id, key);
    knowVersionKey(key);
    if (!((await done(meta.getAll())) as SavedInfo[]).some((d) => d.id !== id && d.wrappedKey === key)) keyReplaced(key, existing.cloudId);
  }
  keepUndo(tx, id, input.undo, info.updatedAt);
  if (write) write();
  else tx.objectStore(BYTES).put(own(view), id);
  // A copy that has just come from the cloud is the cloud copy: what a later merge starts from.
  if (cloud) keepBase(tx, id, plan ? null : view, cloud.updatedAt);
  await finished(tx);
  return info;
}

/** Saves (creating or replacing) a document in this browser. Keeps any cloud link, now out of sync. */
export function saveSaved(input: WriteInput): Promise<SavedInfo> {
  return write(input);
}

/** Saves bytes that came from the cloud, and marks this copy as identical to it. */
export function saveFromCloud(input: WriteInput & { cloudId: string; cloudUpdatedAt?: number }): Promise<SavedInfo> {
  return write(input, { id: input.cloudId, updatedAt: input.cloudUpdatedAt });
}

/** `saveFromCloud` unless the copy here is of a newer version than this one, or was made since it was looked for: null then, having written nothing. */
export function saveFromCloudIfNewer(input: WriteInput & { cloudId: string; cloudUpdatedAt?: number }): Promise<SavedInfo | null> {
  return writeUnlessUnsent({ ...input, notOlder: true }, { id: input.cloudId, updatedAt: input.cloudUpdatedAt });
}

/** `saveFromCloudIfNewer` over a copy with nothing unsent only: null, having written nothing, when the copy has changes the cloud hasn't got too. */
export function saveFromCloudIfSent(input: WriteInput & { cloudId: string; cloudUpdatedAt?: number }): Promise<SavedInfo | null> {
  return writeUnlessUnsent({ ...input, onlyIfSent: true, notOlder: true }, { id: input.cloudId, updatedAt: input.cloudUpdatedAt });
}

/** `saveFromCloud` over the copy as it was `seen` (its `updatedAt`, and its name as stored; undefined for none): null, having written nothing, if it was saved or renamed since. */
export function saveFromCloudOver(input: WriteInput & { cloudId: string; cloudUpdatedAt?: number }, seen: { updatedAt: number; name: string } | undefined): Promise<SavedInfo | null> {
  return writeUnlessUnsent({ ...input, onlyOver: seen ?? 'none' }, { id: input.cloudId, updatedAt: input.cloudUpdatedAt });
}

/** The account's list has said whether the copy, as it was `seen`, holds something that isn't the person's own (`SavedInfo.unsure`): not of one that came since. */
export async function setSavedUnsure(seen: SavedInfo, unsure: boolean): Promise<void> {
  if (!!seen.unsure === unsure) return;
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const info = (await done(tx.objectStore(META).get(seen.id))) as SavedInfo | undefined;
  if (info && info.cloudId === seen.cloudId && info.cloudUpdatedAt === seen.cloudUpdatedAt && info.cloudSyncedAt === seen.cloudSyncedAt) {
    const { unsure: _was, ...rest } = info;
    tx.objectStore(META).put(unsure ? { ...rest, unsure: true } : rest);
  }
  await finished(tx);
}

/** `saveSaved` over the copy as it was `seen` (its `updatedAt`, and its name as stored): null, having written nothing, if it was saved or renamed since. */
export function saveSavedOver(input: WriteInput & { id: string }, seen: { updatedAt: number; name: string }): Promise<SavedInfo | null> {
  return writeUnlessUnsent({ ...input, onlyOver: seen });
}

/**
 * Makes an encrypted copy, with its changes and still out of sync, an ordinary one: `bytes` and `name` are its own, opened. Null, having
 * written nothing, if it was saved or renamed again since it was `seen` (its `updatedAt`, and its name as stored).
 */
export function decryptSaved(id: string, seen: { updatedAt: number; name: string }, copy: Pick<WriteInput, 'name' | 'bytes' | 'journal'>): Promise<SavedInfo | null> {
  return saveSavedOver({ ...copy, id, decrypt: true, noVersion: true }, seen);
}

/**
 * Seals the copy here of a document that was encrypted on another device (`SavedInfo.encryptedThere`), with the key the document has there:
 * the same copy, as much in step with the account as it was. Null, having written nothing, if it was saved or renamed since it was `seen`.
 */
export function sealSaved(seen: SavedInfo, bytes: ArrayBuffer): Promise<SavedInfo | null> {
  return saveSavedOver({ id: seen.id, name: seen.name, bytes, wrappedKey: seen.encryptedThere, noVersion: true, sameSave: true, ...(seen.journal && { journal: seen.journal }) }, seen);
}

/** The versions kept here of a copy that was sealed are sealed as well: nothing of it is left readable (`SavedInfo.encryptedThere`). */
export async function sealedWhole(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (info?.encrypted && info.encryptedThere) {
    const { encryptedThere: _was, ...rest } = info;
    tx.objectStore(META).put(rest);
  }
  await finished(tx);
}

/** What a list of the account's documents says of the copy here: the key to note on it, null to take a note off it, undefined for nothing to change. */
function toNote(info: SavedInfo, doc: ListedDocument | undefined): string | null | undefined {
  // (A list from before the version here, which may have been encrypted or decrypted since, says nothing.)
  if (!doc || info.encrypted || doc.updatedAt < (info.cloudUpdatedAt ?? 0)) return undefined;
  const key = doc.encrypted ? doc.wrappedKey : undefined;
  if (key === info.encryptedThere) return undefined;
  return key ?? (doc.encrypted ? undefined : null);
}
type ListedDocument = { id: string; updatedAt: number; encrypted?: boolean; wrappedKey?: string };

/**
 * Notes on the copies here (`local`) which of their documents the account's list says are encrypted, and forgets what was made from those and
 * would show them: the thumbnail and the search index. The copy itself, versions and all, stays as it is. Answers the copies as they are now.
 */
export async function noteEncryptedThere(local: readonly SavedInfo[], listed: readonly ListedDocument[]): Promise<SavedInfo[]> {
  const byId = new Map(listed.map((d) => [d.id, d]));
  const docOf = (info: SavedInfo) => (info.cloudId ? byId.get(info.cloudId) : undefined);
  if (!local.some((info) => toNote(info, docOf(info)) !== undefined)) return [...local];
  const db = await openDb();
  const tx = db.transaction([META, THUMBS, SEARCH], 'readwrite');
  const meta = tx.objectStore(META);
  const noted = await Promise.all(
    local.map(async (info) => {
      if (toNote(info, docOf(info)) === undefined) return info;
      const now = (await done(meta.get(info.id))) as SavedInfo | undefined;
      const key = now && toNote(now, docOf(now));
      if (!now || key === undefined) return info;
      const { encryptedThere: _was, ...rest } = now;
      meta.put(key === null ? rest : { ...rest, encryptedThere: key });
      if (key !== null) for (const store of [THUMBS, SEARCH]) for (const kept of [now.id, now.cloudId!]) tx.objectStore(store).delete(kept);
      return key === null ? (({ encryptedThere: _key, ...ordinary }) => ordinary)(info) : { ...info, encryptedThere: key };
    }),
  );
  await finished(tx);
  return noted;
}

/** The copy's document is encrypted in the account, found out some other way than from its list (it has since been deleted there). */
export const noteEncrypted = async (info: SavedInfo, wrappedKey: string): Promise<void> =>
  void (await noteEncryptedThere([info], [{ id: info.cloudId!, updatedAt: Infinity, encrypted: true, wrappedKey }]));

/**
 * Records that the saved copy as of `syncedAt` (its `updatedAt` when it was read for upload) is
 * what's in the cloud. Saves made while it was uploading stay out of sync. A `name` renames it; `blank`: what was sent is a new document's blank;
 * `sentName`: the name that went with it, as stored.
 */
export async function markSynced(id: string, sync: { cloudId: string; syncedAt: number; cloudUpdatedAt?: number; name?: string; sentName?: string; syncedHashes?: readonly string[]; base?: Uint8Array; blank?: boolean; own?: { from: number | undefined } }): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META, MANIFESTS, BASES], 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (info) {
    // The chunks the cloud copy now has, for the next upload to leave out.
    const manifest = sync.syncedHashes ? ((await done(tx.objectStore(MANIFESTS).get(id))) as StoredManifest | undefined) : undefined;
    if (manifest) tx.objectStore(MANIFESTS).put({ ...manifest, syncedHashes: [...sync.syncedHashes!] }, id);
    const { cloudBlank: _was, nameUnsent, ...rest } = info;
    // (Unless another version came from the account meanwhile, which the answer isn't about.)
    if (sync.own && sync.own.from === info.cloudUpdatedAt) delete rest.unsure;
    // Sealed while what was sent was on its way: nothing readable goes beside it, or on it.
    const name = info.encrypted && sync.name !== undefined && !isSealedName(sync.name) ? undefined : sync.name;
    const base = info.encrypted && sync.base && !isSealed(sync.base) ? null : (sync.base ?? null);
    tx.objectStore(META).put({
      ...rest,
      ...(nameUnsent && sync.name === undefined && sync.sentName !== info.name && { nameUnsent }),
      ...(sync.blank && sync.cloudUpdatedAt !== undefined && { cloudBlank: sync.cloudUpdatedAt }),
      ...(name !== undefined && { name }),
      cloudId: sync.cloudId,
      cloudSyncedAt: sync.syncedAt,
      ...(sync.cloudUpdatedAt !== undefined && { cloudUpdatedAt: sync.cloudUpdatedAt }),
    });
    // The bytes the cloud copy now has (`base`: what was uploaded) are the next merge's starting point; without them the old one is out of date.
    if (sync.cloudUpdatedAt !== undefined) keepBase(tx, id, base, sync.cloudUpdatedAt);
  }
  await finished(tx);
}

/**
 * Puts a saved document in a folder (null: the top level). Not an edit: its dates stay as they were. Gives back the account's document the
 * copy was linked to as it was filed, read in the same step (see `moveEntries`).
 */
export async function setSavedFolder(id: string, folderId: string | null): Promise<string | undefined> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (info) {
    if (!info.encrypted && isEncryptedFolder(folderId)) {
      await finished(tx);
      throw new Error('an ordinary document is encrypted before it goes into an encrypted folder');
    }
    const { folderId: _was, ...rest } = info;
    tx.objectStore(META).put(folderId === null ? rest : { ...rest, folderId });
  }
  await finished(tx);
  return info?.cloudId;
}

/** Records whether a saved copy is a conversation (for copies saved before that was kept with each save). */
export async function setSavedConversation(id: string, conversation: boolean): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (info) tx.objectStore(META).put({ ...info, conversation });
  await finished(tx);
}

/** The name a saved copy has (an encrypted one's opened), or null when there is none. */
export async function getSavedName(id: string): Promise<string | null> {
  const db = await openDb();
  const info = (await done(db.transaction(META).objectStore(META).get(id))) as SavedInfo | undefined;
  return info ? (await openInfo(info)).name : null;
}

/** What is kept of a saved copy beside its bytes, or null when there is none. An encrypted one's name is as stored: sealed. */
export async function getSavedInfo(id: string): Promise<SavedInfo | null> {
  const db = await openDb();
  return ((await done(db.transaction(META).objectStore(META).get(id))) as SavedInfo | undefined) ?? null;
}

/** The account has been given `name`: true when that is still the copy's name (or the copy is gone), so there is nothing more to send. */
export async function nameSent(id: string, name: string): Promise<boolean> {
  const before = await getSavedInfo(id);
  if (!before) return true;
  if ((await openInfo(before)).name !== name) return false;
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  const same = !info || info.name === before.name;
  if (info && same && info.nameUnsent) {
    const { nameUnsent: _sent, ...rest } = info;
    tx.objectStore(META).put(rest);
  }
  await finished(tx);
  return same;
}

/**
 * Gives a saved copy a new name, leaving its contents (and when they were saved) as they are. An encrypted one's is sealed. `unsent`: the
 * account hasn't been told yet, which is remembered until it has (`nameSent`); otherwise it is the name the account has.
 */
export async function setSavedName(id: string, name: string, { unsent = false } = {}): Promise<void> {
  const db = await openDb();
  for (;;) {
    const before = (await done(db.transaction(META).objectStore(META).get(id))) as SavedInfo | undefined;
    const stored = before?.encrypted && before.wrappedKey ? await sealNameWith(before.wrappedKey, name) : name;
    const tx = db.transaction(META, 'readwrite');
    const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
    // Encrypted, decrypted or given another key while its name was being sealed: the name goes in the form it has now.
    const turned = !!info && info.wrappedKey !== before?.wrappedKey;
    if (info && !turned) {
      const { nameUnsent: _was, ...rest } = info;
      tx.objectStore(META).put({ ...rest, name: stored, ...(unsent && info.cloudId && { nameUnsent: true as const }) });
    }
    await finished(tx);
    if (!turned) return;
  }
}

/** The folders kept in this browser: those of someone not signed in (an account's are in the cloud). */
export async function listLocalFolders(): Promise<Folder[]> {
  const db = await openDb();
  return done(db.transaction(FOLDERS).objectStore(FOLDERS).getAll() as IDBRequest<Folder[]>);
}

/** Creates or replaces a folder kept in this browser. */
export async function putLocalFolder(folder: Folder): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(FOLDERS, 'readwrite');
  tx.objectStore(FOLDERS).put(folder);
  await finished(tx);
}

/**
 * Keeps a folder made because a path names it, unless this browser already has a folder of that name in that place (another tab may have
 * just made it): that one is answered instead. One transaction, so two tabs can't both make it.
 */
export async function putLocalFolderByPath(folder: Folder): Promise<Folder> {
  const db = await openDb();
  const tx = db.transaction(FOLDERS, 'readwrite');
  const store = tx.objectStore(FOLDERS);
  const all = (await done(store.getAll())) as Folder[];
  const same = all.filter((f) => f.parentId === folder.parentId && !f.wrappedKey && sameFolderName(f.name, folder.name)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))[0];
  if (!same) store.put(folder);
  await finished(tx);
  return same ?? folder;
}

/**
 * Renames and/or moves a folder kept in this browser, keeping what is stored for whatever `change`
 * leaves out (a list shown elsewhere may be behind it). Returns the folder as saved, or null if it is gone.
 */
export async function updateLocalFolder(id: string, change: { name?: string; parentId?: string | null; encrypted?: boolean; wrappedKey?: string }, updatedAt: number): Promise<Folder | null> {
  const db = await openDb();
  const tx = db.transaction(FOLDERS, 'readwrite');
  const store = tx.objectStore(FOLDERS);
  const stored = (await done(store.get(id))) as Folder | undefined;
  if (!stored) return null;
  const next: Folder = { ...stored, name: change.name ?? stored.name, parentId: change.parentId === undefined ? stored.parentId : change.parentId, updatedAt };
  // Encrypted (docs/encrypted-folders.md), or not any more.
  if (change.encrypted === true) Object.assign(next, { encrypted: true, wrappedKey: change.wrappedKey ?? stored.wrappedKey });
  if (change.encrypted === false) {
    delete next.encrypted;
    delete next.wrappedKey;
  }
  store.put(next);
  await finished(tx);
  return next;
}

/** Forgets a folder record only, leaving the documents and folders that refer to it as they are. */
export async function removeLocalFolderRecord(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(FOLDERS, 'readwrite');
  tx.objectStore(FOLDERS).delete(id);
  await finished(tx);
}

/**
 * Removes a folder kept in this browser, if it is one; what was in it (folders and saved
 * documents) moves to `parentId`, the folder's own parent, so nothing is lost.
 */
export async function deleteLocalFolder(id: string, parentId: string | null): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([FOLDERS, META], 'readwrite');
  const folders = tx.objectStore(FOLDERS);
  for (const f of (await done(folders.getAll())) as Folder[]) if (f.parentId === id) folders.put({ ...f, parentId });
  const meta = tx.objectStore(META);
  for (const info of (await done(meta.getAll())) as SavedInfo[]) {
    if (info.folderId !== id) continue;
    const { folderId: _was, ...rest } = info;
    meta.put(parentId === null ? rest : { ...rest, folderId: parentId });
  }
  folders.delete(id);
  await finished(tx);
}

/** The documents that belong in view: an account's, or (for null) those made while signed out. */
export function ownedBy(docs: readonly SavedInfo[], owner: string | null): SavedInfo[] {
  return docs.filter((d) => (d.owner ?? null) === owner);
}

/** Gives every document made while signed out to `owner` (they have just signed in). Returns their ids. */
export async function adoptGuestDocuments(owner: string): Promise<string[]> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const store = tx.objectStore(META);
  const guests = ((await done(store.getAll())) as SavedInfo[]).filter((d) => d.owner === undefined);
  for (const { releasedFrom, ...info } of guests) {
    // A copy of another account's document is a new document for this one: linked to that one, it
    // would be taken for deleted (it isn't in this account's list) or saved over someone else's.
    if (releasedFrom !== undefined && releasedFrom !== owner) {
      const { cloudId, cloudSyncedAt: _synced, cloudUpdatedAt: _updated, nameUnsent: _name, folderId: _folder, ...own } = info;
      // (Nor does this account know whose a page in it is.)
      store.put({ ...own, owner, ...(cloudId !== undefined && { copyOf: cloudId }) });
    } else store.put({ ...info, owner });
  }
  await finished(tx);
  return guests.map((d) => d.id);
}

/**
 * Makes an account's copies in this browser its own again, like a guest's (it has no sync any more),
 * so they stay in view. Their cloud copies are untouched; subscribing again moves them back. `only`: just that one.
 */
export async function releaseToGuest(owner: string, only?: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(META, 'readwrite');
  const store = tx.objectStore(META);
  for (const info of ownedBy((await done(store.getAll())) as SavedInfo[], owner)) {
    if (only !== undefined && info.id !== only) continue;
    const { owner: _gone, ...rest } = info;
    store.put({ ...rest, ...(rest.cloudId !== undefined && { releasedFrom: owner }) });
  }
  await finished(tx);
}

/** Deletes an account's copies from this browser (it signed out). Its cloud documents are untouched. */
export async function deleteOwnedBy(owner: string): Promise<void> {
  for (const info of ownedBy(await listSaved(), owner)) await deleteSaved(info.id);
  // What the account deleted from this browser goes too: it is not the next person's to restore.
  for (const { info } of await trashedRecords()) if (info.owner === owner) await deleteSaved(info.id);
}

export async function deleteSaved(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META, BYTES, THUMBS, SEARCH, MANIFESTS, CHUNKS, CHUNK_REFS, HISTORY, HISTORY_DATA, TRASH, BASES, IMAGES, UNDO, UNDO_DATA], 'readwrite');
  tx.objectStore(TRASH).delete(id);
  keepUndo(tx, id, undefined);
  tx.objectStore(BASES).delete(id);
  await forgetHistory(tx, id);
  await release(tx, id);
  tx.objectStore(META).delete(id);
  tx.objectStore(BYTES).delete(id);
  tx.objectStore(THUMBS).delete(id);
  tx.objectStore(IMAGES).delete(id);
  tx.objectStore(SEARCH).delete(id);
  await finished(tx);
}

/**
 * Deletes a saved copy only if it is still as `seen` (nothing saved to it since) and holds nothing
 * the account is missing; returns whether it did. For copies found to be deleted from the account
 * elsewhere: an edit saved here while the account was being asked keeps it, to be uploaded again.
 */
export async function deleteSavedIfUnchanged(seen: SavedInfo): Promise<boolean> {
  const db = await openDb();
  const tx = db.transaction([META, BYTES, THUMBS, SEARCH, MANIFESTS, CHUNKS, CHUNK_REFS, HISTORY, HISTORY_DATA, BASES, IMAGES, UNDO, UNDO_DATA], 'readwrite');
  const now = (await done(tx.objectStore(META).get(seen.id))) as SavedInfo | undefined;
  const unchanged = now !== undefined && now.updatedAt === seen.updatedAt && now.updatedAt <= (now.cloudSyncedAt ?? 0);
  if (unchanged) {
    await forgetHistory(tx, seen.id);
    await release(tx, seen.id);
    tx.objectStore(META).delete(seen.id);
    tx.objectStore(BYTES).delete(seen.id);
    tx.objectStore(THUMBS).delete(seen.id);
    tx.objectStore(IMAGES).delete(seen.id);
    tx.objectStore(SEARCH).delete(seen.id);
    tx.objectStore(BASES).delete(seen.id);
    keepUndo(tx, seen.id, undefined);
  }
  await finished(tx);
  return unchanged;
}

/** Keeps the thumbnail for a saved document (replacing any older one). */
export async function saveThumbnail(id: string, blob: Blob, forUpdatedAt: number): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META, THUMBS], 'readwrite');
  // A document deleted while its thumbnail was being made must not leave an orphan behind; an encrypted one has none (it would show its page).
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (info && !info.encrypted && !info.encryptedThere) tx.objectStore(THUMBS).put({ blob, forUpdatedAt } satisfies Thumbnail, id);
  await finished(tx);
}

/** Lets go of a document's thumbnail, unless it is of a later version than `upTo`. */
export async function dropThumbnail(id: string, upTo: number): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(THUMBS, 'readwrite');
  const kept = (await done(tx.objectStore(THUMBS).get(id))) as Thumbnail | undefined;
  if (kept && kept.forUpdatedAt <= upTo) tx.objectStore(THUMBS).delete(id);
  await finished(tx);
}

/** Keeps a document's memory image (it is only ever used while it matches the document's file; see image/container.ts). */
export async function saveImage(id: string, image: Uint8Array): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META, IMAGES], 'readwrite');
  // An encrypted document has none: the image is its contents, readable (docs/encrypted-folders.md).
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (!info?.encrypted && !info?.encryptedThere) tx.objectStore(IMAGES).put(new Blob([image as Uint8Array<ArrayBuffer>]), id);
  await finished(tx);
}

/** A document's memory image, or null. */
export async function getImage(id: string): Promise<Uint8Array | null> {
  const db = await openDb();
  const blob = (await done(db.transaction(IMAGES).objectStore(IMAGES).get(id))) as Blob | undefined;
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

export async function getThumbnail(id: string): Promise<Thumbnail | null> {
  const db = await openDb();
  return ((await done(db.transaction(THUMBS).objectStore(THUMBS).get(id))) as Thumbnail | undefined) ?? null;
}

/** A document's search index, and which version of the document it was made from. */
export interface StoredIndex {
  /** The version of the document it describes (see ../search/searchLibrary.ts). */
  stamp: string;
  index: DocIndex;
  /** What its live blocks show was read from the document itself, which the index can't hold (`SearchLibrary.learnLive`). */
  looked?: true;
}

/** The search index kept for a document (null if none): `key` is the library entry's. */
export async function getSearchIndex(key: string): Promise<StoredIndex | null> {
  const db = await openDb();
  return ((await done(db.transaction(SEARCH).objectStore(SEARCH).get(key))) as StoredIndex | undefined) ?? null;
}

/** Every kept index with its stamp, to see which documents need indexing again. */
export async function listSearchIndexes(): Promise<Map<string, StoredIndex>> {
  const db = await openDb();
  const store = db.transaction(SEARCH).objectStore(SEARCH);
  const [keys, values] = await Promise.all([done(store.getAllKeys() as IDBRequest<IDBValidKey[]>), done(store.getAll() as IDBRequest<StoredIndex[]>)]);
  return new Map(keys.map((k, i) => [String(k), values[i]!]));
}

export async function putSearchIndex(key: string, stored: StoredIndex): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META, SEARCH], 'readwrite');
  // Sealed while its text was being read: an index would show it.
  const info = (await done(tx.objectStore(META).get(key))) as SavedInfo | undefined;
  if (!info?.encrypted && !info?.encryptedThere) tx.objectStore(SEARCH).put(stored, key);
  await finished(tx);
}

/** Forgets the indexes of documents that are gone. */
export async function deleteSearchIndexes(keys: readonly string[]): Promise<void> {
  if (!keys.length) return;
  const db = await openDb();
  const tx = db.transaction(SEARCH, 'readwrite');
  for (const key of keys) tx.objectStore(SEARCH).delete(key);
  await finished(tx);
}

// --- Undo history ----------------------------------------------------------------------------------------------------------
//
// A document's undo and redo steps are kept with its saved copy, so Undo still works after a reload, a closed tab or the next day
// (docs/undo-history.md). They are written in the same transaction as the bytes they belong to and say which save that was
// (`forUpdatedAt`); any other write of the document (a copy from the account, the vault file changed, a version put back) has none,
// so they go. Each document keeps at most HISTORY_SNAPSHOT_MAX of them (the layout worker drops the oldest steps to fit), and the device
// at most undoBudget(): past it, the documents least recently saved or opened lose theirs.

/** What a document's kept undo steps take, and which save of it they belong to. */
interface UndoRecord {
  size: number;
  forUpdatedAt: number;
  /** When it was last saved or opened, for dropping the least recently used. */
  usedAt: number;
}


/** The most every document's undo steps may take together: less on a phone. */
export function undoBudget(): number {
  const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (hover: none)').matches;
  return (phone ? 20 : 50) * 1024 * 1024;
}

/** Writes (or, with none, forgets) a document's undo steps in a transaction that has UNDO and UNDO_DATA. */
function keepUndo(tx: IDBTransaction, id: string, undo: string | undefined, forUpdatedAt = 0): void {
  if (undo && undo.length <= HISTORY_SNAPSHOT_MAX) {
    tx.objectStore(UNDO).put({ size: undo.length, forUpdatedAt, usedAt: Date.now() } satisfies UndoRecord, id);
    tx.objectStore(UNDO_DATA).put(undo, id);
  } else {
    tx.objectStore(UNDO).delete(id);
    tx.objectStore(UNDO_DATA).delete(id);
  }
}

/** A saved copy's undo steps, if they were kept with the save `info` describes. */
export async function getUndo(info: Pick<SavedInfo, 'id' | 'updatedAt'>): Promise<string | null> {
  const db = await openDb();
  const tx = db.transaction([UNDO, UNDO_DATA], 'readwrite');
  const record = (await done(tx.objectStore(UNDO).get(info.id))) as UndoRecord | undefined;
  if (!record || record.forUpdatedAt !== info.updatedAt) {
    await finished(tx);
    return null;
  }
  const undo = (await done(tx.objectStore(UNDO_DATA).get(info.id))) as string | undefined;
  tx.objectStore(UNDO).put({ ...record, usedAt: Date.now() } satisfies UndoRecord, info.id);
  await finished(tx);
  return undo ?? null;
}

/** Drops the undo steps of the documents least recently used until what is kept fits the budget. */
export async function trimUndo(budget = undoBudget()): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([UNDO, UNDO_DATA], 'readwrite');
  const store = tx.objectStore(UNDO);
  const [keys, records] = await Promise.all([done(store.getAllKeys()), done(store.getAll() as IDBRequest<UndoRecord[]>)]);
  let total = records.reduce((sum, r) => sum + r.size, 0);
  const oldest = records.map((r, i) => ({ id: keys[i] as string, ...r })).sort((a, b) => a.usedAt - b.usedAt);
  for (const r of oldest) {
    if (total <= budget) break;
    store.delete(r.id);
    tx.objectStore(UNDO_DATA).delete(r.id);
    total -= r.size;
  }
  await finished(tx);
}

/** Deletes every saved document and thumbnail in this browser. Cloud copies are untouched. */
export async function clearAllSaved(): Promise<void> {
  const open = dbPromise;
  dbPromise = null;
  (await open?.catch(() => null))?.close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error(t('app.storageClearFailed')));
  });
}

// --- History ---------------------------------------------------------------------------------------------------------------
// A document's earlier versions, kept in this browser whether or not it is signed in (the cloud keeps its own, for paying accounts:
// server/src/versions.ts). A save keeps the version it replaces when the shared rules say one is due (`shouldCheckpoint` in
// @golemdocs/ops), and the same rules thin them. A version of a document kept as chunks holds its chunks by reference (CHUNK_REFS),
// so it costs only what changed; a small one is a copy of its bytes. History never makes a save fail: a copy that cannot be stored
// (the browser's quota) is skipped, and a chunked version's hold is just a few counters.

/** One kept version (what the dialog lists). */
export interface LocalVersion {
  /** The `updatedAt` of the document as it was; also its identity. */
  version: number;
  size: number;
  /** Set when the person saved it on purpose; those are kept longer. */
  name: string | null;
  /** Kept as a hold on the document's chunks rather than a copy. */
  chunked: boolean;
  /**
   * The wrapped item key it is sealed with, when the document no longer has that key: decrypted, or encrypted again, with that key not open here
   * (or not turned yet). Nothing else keeps it, and it opens with the personal key it was made with.
   */
  wrappedKey?: string;
}

/** What a chunked version's data is: the manifest without the chunks. */
interface HeldManifest {
  hashes: string[];
  lengths: number[];
}

/** A version a save is about to replace and should keep; `whole` is its bytes when it is not chunked. */
interface DueVersion {
  info: SavedInfo;
  whole?: ArrayBuffer;
}

const dataKey = (id: string, version: number): string => `${id}/${version}`;
const stampOf = (v: LocalVersion): VersionStamp => ({ at: v.version, size: v.chunked ? Math.ceil(v.size / 10) : v.size, ...(v.name !== null ? { named: true } : {}) });

/** The saved copy as it is now, if replacing it with `nextSize` bytes should keep it as a version. */
async function versionDue(db: IDBDatabase, id: string, nextSize: number): Promise<DueVersion | null> {
  try {
    const tx = db.transaction([META, HISTORY, MANIFESTS, BYTES]);
    const [info, list, manifest] = await Promise.all([
      done(tx.objectStore(META).get(id)) as Promise<SavedInfo | undefined>,
      done(tx.objectStore(HISTORY).get(id)) as Promise<LocalVersion[] | undefined>,
      done(tx.objectStore(MANIFESTS).get(id)) as Promise<StoredManifest | undefined>,
    ]);
    if (!info || info.blank) return null;
    const kept = list ?? [];
    if (kept.some((v) => v.version === info.updatedAt)) return null;
    const lastAt = kept.length ? Math.max(...kept.map((v) => v.version)) : null;
    if (!shouldCheckpoint({ lastAt, replacedAt: info.updatedAt, replacedSize: info.size, nextSize, now: Date.now() })) return null;
    if (manifest) return { info };
    const whole = (await done(tx.objectStore(BYTES).get(id))) as ArrayBuffer | undefined;
    return whole ? { info, whole } : null;
  } catch (error) {
    console.error('history: could not look at the saved copy', error);
    return null;
  }
}

/** The document's key is replaced, or goes: the versions sealed with it take it along, in the same step (`convertLocalVersions` lets go of it again). */
async function keepVersionKeys(tx: IDBTransaction, id: string, wrappedKey: string): Promise<void> {
  const list = (await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined;
  if (list?.length) tx.objectStore(HISTORY).put(list.map((v) => (v.wrappedKey ? v : { ...v, wrappedKey })), id);
}

/** Adds `entry` to the document's list and lets go of the versions the rules no longer keep. */
async function recordVersion(tx: IDBTransaction, id: string, entry: LocalVersion, liveSize: number, data: ArrayBuffer | HeldManifest): Promise<void> {
  const history = tx.objectStore(HISTORY);
  const list = (((await done(history.get(id))) as LocalVersion[] | undefined) ?? []).filter((v) => v.version !== entry.version);
  list.push(entry);
  list.sort((a, b) => b.version - a.version);
  tx.objectStore(HISTORY_DATA).put(data, dataKey(id, entry.version));
  const doomed = new Set(versionsToDrop(list.map(stampOf), Date.now(), { ...LOCAL_LIMITS, maxBytes: byteBudget(liveSize) }));
  const going = list.filter((v) => doomed.has(v.version));
  history.put(
    list.filter((v) => !doomed.has(v.version)),
    id,
  );
  for (const v of going) await dropData(tx, id, v);
}

/** Deletes what a version held: its copy, or its hold on the chunks. */
async function dropData(tx: IDBTransaction, id: string, v: LocalVersion): Promise<void> {
  const data = tx.objectStore(HISTORY_DATA);
  if (v.chunked) {
    const held = (await done(data.get(dataKey(id, v.version)))) as HeldManifest | undefined;
    if (held) await letGo(tx, new Set(held.hashes));
  }
  data.delete(dataKey(id, v.version));
}

/** Keeps the chunked version `old` (of the saved copy `info`) as a version: counts one more hold on each of its chunks. */
async function holdChunked(tx: IDBTransaction, id: string, info: SavedInfo, old: StoredManifest, name: string | null = null): Promise<void> {
  const refs = tx.objectStore(CHUNK_REFS);
  const distinct = [...new Set(old.hashes)];
  const counts = await Promise.all(distinct.map(async (h) => ((await done(refs.get(h))) as number | undefined) ?? 0));
  distinct.forEach((h, i) => refs.put(counts[i]! + 1, h));
  await recordVersion(tx, id, { version: info.updatedAt, size: info.size, name, chunked: true }, info.size, { hashes: old.hashes, lengths: old.lengths });
}

/** Keeps a small version as a copy of its bytes, after the save that replaced it went through (a failure costs the version, not the save). */
async function keepWhole(db: IDBDatabase, id: string, info: SavedInfo, bytes: ArrayBuffer, name: string | null = null): Promise<void> {
  try {
    // Beside a copy that is encrypted by now, it is kept sealed like the rest of it.
    const now = (await done(db.transaction(META).objectStore(META).get(id))) as SavedInfo | undefined;
    const readable = !isSealed(new Uint8Array(bytes));
    const kept = readable && now?.encrypted && now.wrappedKey ? own(await sealFileWith(now.wrappedKey, new Uint8Array(bytes))) : bytes;
    const tx = db.transaction([META, HISTORY, HISTORY_DATA, CHUNK_REFS, CHUNKS], 'readwrite');
    const live = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
    if (!live) return; // deleted meanwhile
    if (readable && formOf(live) !== formOf(now)) {
      await finished(tx);
      return keepWhole(db, id, info, bytes, name);
    }
    // Of a copy sealed with a key the document no longer has: with that key (see `keepVersionKeys`).
    const old = info.encrypted && info.wrappedKey !== live.wrappedKey ? info.wrappedKey : undefined;
    await recordVersion(tx, id, { version: info.updatedAt, size: kept === bytes ? info.size : kept.byteLength, name, chunked: false, ...(old && !readable && { wrappedKey: old }) }, live.size, kept);
    await finished(tx);
  } catch (error) {
    console.error('history: could not keep a version', error);
  }
}

/** Forgets all of a document's history (the document is deleted). */
async function forgetHistory(tx: IDBTransaction, id: string): Promise<void> {
  const list = ((await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined) ?? [];
  for (const v of list) await dropData(tx, id, v);
  tx.objectStore(HISTORY).delete(id);
}

/** A document's kept versions, newest first. */
export async function listVersions(id: string): Promise<LocalVersion[]> {
  const db = await openDb();
  const list = (await done(db.transaction(HISTORY).objectStore(HISTORY).get(id))) as LocalVersion[] | undefined;
  return list ? [...list].sort((a, b) => b.version - a.version) : [];
}

/** The bytes of a kept version (null if it is gone, or a chunk of it is); an encrypted document's, opened (`LockedError` while locked). */
export async function getVersion(id: string, version: number): Promise<ArrayBuffer | null> {
  const bytes = await getStoredVersion(id, version);
  const old = (await listVersions(id)).find((v) => v.version === version)?.wrappedKey;
  if (old) knowVersionKey(old);
  return bytes && isSealed(new Uint8Array(bytes)) ? ((await openSealedFile(new Uint8Array(bytes))).slice().buffer as ArrayBuffer) : bytes;
}

async function getStoredVersion(id: string, version: number): Promise<ArrayBuffer | null> {
  const db = await openDb();
  const tx = db.transaction([HISTORY_DATA, CHUNKS, HISTORY]);
  const data = (await done(tx.objectStore(HISTORY_DATA).get(dataKey(id, version)))) as ArrayBuffer | HeldManifest | undefined;
  if (!data) return null;
  if (!('hashes' in data)) return data;
  const list = (await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined;
  const size = list?.find((v) => v.version === version)?.size ?? data.lengths.reduce((a, b) => a + b, 0);
  const chunks = tx.objectStore(CHUNKS);
  const found = await Promise.all([...new Set(data.hashes)].map(async (h) => [h, await done(chunks.get(h) as IDBRequest<ArrayBuffer | undefined>)] as const));
  const byHash = new Map(found.flatMap(([h, bytes]) => (bytes ? [[h, new Uint8Array(bytes)] as const] : [])));
  const whole = assemble({ algo: CHUNK_ALGO, size, chunks: data.hashes.map((h, i) => ({ h, n: data.lengths[i]! })) }, (h) => byHash.get(h));
  return whole ? (whole.buffer as ArrayBuffer) : null;
}

/** Keeps the document as it is now as a version (named if `name` is given), whatever the rules say. Null if there is no such document. */
export async function keepVersion(id: string, given: string | null = null): Promise<LocalVersion | null> {
  const db = await openDb();
  const { name, form } = await versionName(db, id, given);
  const tx = db.transaction([META, BYTES, MANIFESTS, CHUNKS, CHUNK_REFS, HISTORY, HISTORY_DATA], 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (!info) {
    await finished(tx);
    return null;
  }
  if (name !== null && formOf(info) !== form) {
    await finished(tx);
    return keepVersion(id, given); // sealed or opened meanwhile: its name goes in the form it has now
  }
  const list = ((await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined) ?? [];
  const existing = list.find((v) => v.version === info.updatedAt);
  let entry: LocalVersion;
  if (existing) {
    // Already kept: a name goes on it.
    entry = { ...existing, name: name ?? existing.name };
    tx.objectStore(HISTORY).put(list.map((v) => (v.version === entry.version ? entry : v)), id);
  } else {
    const manifest = (await done(tx.objectStore(MANIFESTS).get(id))) as StoredManifest | undefined;
    entry = { version: info.updatedAt, size: info.size, name, chunked: manifest !== undefined };
    if (manifest) await holdChunked(tx, id, info, manifest, name);
    else {
      const bytes = (await done(tx.objectStore(BYTES).get(id))) as ArrayBuffer | undefined;
      if (!bytes) {
        await finished(tx);
        return null;
      }
      await recordVersion(tx, id, entry, info.size, bytes);
    }
  }
  await finished(tx);
  return entry;
}

/**
 * Keeps `bytes`, something the document had that its copy here doesn't, as a version of it: what was typed before a newer version from the
 * account took its place, say. Not for an encrypted document. Null if there is no such document.
 */
export async function addVersion(id: string, bytes: Uint8Array, name: string | null = null): Promise<LocalVersion | null> {
  const db = await openDb();
  const tx = db.transaction([META, HISTORY, HISTORY_DATA, CHUNK_REFS, CHUNKS], 'readwrite');
  const live = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (!live || live.encrypted) {
    await finished(tx);
    return null;
  }
  const list = ((await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined) ?? [];
  // A moment no other version has, nor the copy as it is (which is kept under its own when it is replaced).
  const taken = new Set([live.updatedAt, ...list.map((v) => v.version)]);
  let version = Date.now();
  while (taken.has(version)) version++;
  const entry: LocalVersion = { version, size: bytes.byteLength, name, chunked: false };
  await recordVersion(tx, id, entry, live.size, own(bytes));
  await finished(tx);
  return entry;
}

/** Names a kept version, or (null) lets it be thinned like the others. */
export async function nameVersion(id: string, version: number, given: string | null): Promise<void> {
  const db = await openDb();
  const { name, form } = await versionName(db, id, given);
  const tx = db.transaction([META, HISTORY], 'readwrite');
  if (name !== null && formOf((await done(tx.objectStore(META).get(id))) as SavedInfo | undefined) !== form) {
    await finished(tx);
    return nameVersion(id, version, given);
  }
  const list = (await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined;
  if (list) tx.objectStore(HISTORY).put(list.map((v) => (v.version === version ? { ...v, name } : v)), id);
  await finished(tx);
}

/**
 * Converts every version this browser keeps of a document (docs/encrypted-folders.md): `change` gets each one's bytes and name as stored and
 * gives them back the other way, sealed or opened. They are kept whole afterwards (a chunked one lets go of its chunks). One that it answers
 * null for stays as it is. One sealed with an earlier key (`LocalVersion.wrappedKey`) gets there opened; while that key isn't open here only its name is
 * converted, unless that is sealed with it too.
 */
export async function convertLocalVersions(id: string, change: (bytes: Uint8Array, name: string | null) => Promise<{ bytes: Uint8Array; name: string | null } | null>): Promise<void> {
  const db = await openDb();
  const list = ((await done(db.transaction(HISTORY).objectStore(HISTORY).get(id))) as LocalVersion[] | undefined) ?? [];
  const next: { entry: LocalVersion; bytes?: Uint8Array }[] = [];
  for (const v of list) {
    const stored = await getStoredVersion(id, v.version);
    if (!stored) continue;
    const { wrappedKey: old, ...rest } = v;
    let bytes: Uint8Array = new Uint8Array(stored);
    let name = v.name;
    if (old && sealedKeyId(bytes) === wrappedKeyId(old)) {
      knowVersionKey(old);
      const file = await openSealedFile(bytes).catch(() => null);
      if (!file) {
        // Given since its document has another key, or none, the name is in the document's form.
        if (name === null || sealedNameKeyId(name) === wrappedKeyId(old)) continue;
        const named = await change(new Uint8Array(0), name);
        if (named) next.push({ entry: { ...v, name: named.name } });
        continue;
      }
      [bytes, name] = [file, name === null ? null : await openSealedName(name)];
    }
    const turned = await change(bytes, name);
    if (!turned) continue;
    next.push({ entry: { ...rest, name: turned.name, size: turned.bytes.byteLength, chunked: false }, bytes: turned.bytes });
  }
  const tx = db.transaction([HISTORY, HISTORY_DATA, CHUNK_REFS, CHUNKS], 'readwrite');
  const now = ((await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined) ?? [];
  for (const { entry, bytes } of next) {
    const old = now.find((v) => v.version === entry.version);
    if (!old) continue; // let go of meanwhile
    if (!bytes) continue; // only its name
    await dropData(tx, id, old);
    tx.objectStore(HISTORY_DATA).put(own(bytes), dataKey(id, entry.version));
  }
  tx.objectStore(HISTORY).put(
    now.map((v) => next.find((n) => n.entry.version === v.version)?.entry ?? v),
    id,
  );
  await finished(tx);
}

/** A version's name as it is kept: sealed, for an encrypted document. And the form the document has, which the name is good for. */
async function versionName(db: IDBDatabase, id: string, name: string | null): Promise<{ name: string | null; form: Form }> {
  const info = (await done(db.transaction(META).objectStore(META).get(id))) as SavedInfo | undefined;
  return { name: name !== null && info?.encrypted && info.wrappedKey ? await sealNameWith(info.wrappedKey, name) : name, form: formOf(info) };
}

/** Removes a kept version. */
export async function deleteVersion(id: string, version: number): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([HISTORY, HISTORY_DATA, CHUNK_REFS, CHUNKS], 'readwrite');
  const list = (await done(tx.objectStore(HISTORY).get(id))) as LocalVersion[] | undefined;
  const gone = list?.find((v) => v.version === version);
  if (list && gone) {
    tx.objectStore(HISTORY).put(
      list.filter((v) => v !== gone),
      id,
    );
    await dropData(tx, id, gone);
  }
  await finished(tx);
}

// --- Trash -----------------------------------------------------------------------------------------------------------------
// A document deleted from this browser by the person (not one an account removes when it signs out, or one found to be deleted
// elsewhere) is not deleted: its catalogue record moves from META to TRASH, so every list of documents stops showing it, and
// everything else about it stays put. Restoring moves the record back; deleting for good (or 30 days, `TRASH_MS`) does what
// `deleteSaved` always did. A document that has a copy in an account is deleted from the account's own trash instead (see the server),
// and only this browser's copy of it is deleted here.

/** A deleted document, as kept in the trash. */
export interface TrashedSaved {
  info: SavedInfo;
  /** When it was deleted. */
  deletedAt: number;
}

async function trashedRecords(): Promise<TrashedSaved[]> {
  const db = await openDb();
  return done(db.transaction(TRASH).objectStore(TRASH).getAll() as IDBRequest<TrashedSaved[]>);
}

/** Moves a saved document to the trash. */
export async function trashSaved(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META, TRASH], 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (info) {
    tx.objectStore(TRASH).put({ info, deletedAt: Date.now() } satisfies TrashedSaved, id);
    tx.objectStore(META).delete(id);
  }
  await finished(tx);
}

/** What is in the trash, newest first; what has been there for 30 days is deleted for good first. */
export async function listTrashedSaved(now = Date.now()): Promise<TrashedSaved[]> {
  const all = await trashedRecords();
  const expired = all.filter((r) => now - r.deletedAt >= TRASH_MS);
  for (const r of expired) await deleteSaved(r.info.id);
  return all.filter((r) => !expired.includes(r)).sort((a, b) => b.deletedAt - a.deletedAt);
}

/**
 * Puts a trashed document back. A document made while signed out comes back as `owner`'s when someone is signed in (as adopting
 * the guest documents does at sign-in), which the caller then uploads. Null if it is not in the trash.
 */
export async function restoreTrashedSaved(id: string, owner?: string): Promise<SavedInfo | null> {
  const db = await openDb();
  const tx = db.transaction([META, TRASH], 'readwrite');
  const record = (await done(tx.objectStore(TRASH).get(id))) as TrashedSaved | undefined;
  if (!record) {
    await finished(tx);
    return null;
  }
  const { releasedFrom: _from, ...rest } = record.info;
  const info: SavedInfo = record.info.owner === undefined && owner !== undefined ? { ...rest, owner } : record.info;
  tx.objectStore(META).put(info);
  tx.objectStore(TRASH).delete(id);
  await finished(tx);
  return info;
}

/** Notes on a copy in this browser's trash that its document is encrypted now, with `key` (`SavedInfo.encryptedThere`), for `sealTrashed`. False when it isn't there. */
export async function noteTrashed(id: string, key: string): Promise<boolean> {
  const db = await openDb();
  const tx = db.transaction(TRASH, 'readwrite');
  const record = (await done(tx.objectStore(TRASH).get(id))) as TrashedSaved | undefined;
  if (record && !record.info.encrypted) tx.objectStore(TRASH).put({ ...record, info: { ...record.info, encryptedThere: key } } satisfies TrashedSaved, id);
  await finished(tx);
  return !!record;
}

/**
 * Seals a deleted copy whose document was encrypted on another device (`SavedInfo.encryptedThere`), or one left damaged (`isTorn`), where it is, with the key the document has:
 * its file, its name and (`versions`) what is kept of it. Its key is open. Nothing is done to one brought back or deleted for good meanwhile.
 */
export async function sealTrashed(id: string, versions: (id: string, key: string) => Promise<void>): Promise<void> {
  const stored = await getTrashedSaved(id, { sealed: true });
  const key = stored?.info.encrypted ? stored.info.wrappedKey : stored?.info.encryptedThere;
  if (!stored || !key) return;
  const db = await openDb();
  const file = new Uint8Array(stored.bytes);
  const readable = !isSealed(file);
  // Sealed after all, with another key than it says: left as it is.
  if (stored.info.encrypted && !readable && sealedKeyId(file) !== wrappedKeyId(key)) return;
  if (!stored.info.encrypted || readable || isTorn(stored.info)) {
    const bytes = await sealFileWith(key, file);
    const name = await sealNameWith(key, stored.info.name);
    const tx = db.transaction([TRASH, BYTES, MANIFESTS, CHUNKS, CHUNK_REFS, BASES, THUMBS, SEARCH, IMAGES, UNDO, UNDO_DATA], 'readwrite');
    const record = (await done(tx.objectStore(TRASH).get(id))) as TrashedSaved | undefined;
    if (!record || record.info.encrypted !== stored.info.encrypted || record.info.updatedAt !== stored.info.updatedAt || record.info.name !== stored.info.name) return finished(tx);
    const { conversation: _chat, ...info } = record.info;
    await release(tx, id);
    tx.objectStore(BYTES).put(own(bytes), id);
    tx.objectStore(TRASH).put({ ...record, info: { ...info, name, size: bytes.byteLength, encrypted: true, wrappedKey: key } } satisfies TrashedSaved, id);
    for (const store of [BASES, THUMBS, SEARCH, IMAGES]) tx.objectStore(store).delete(id);
    keepUndo(tx, id, undefined);
    await finished(tx);
  }
  await versions(id, key);
  const tx = db.transaction(TRASH, 'readwrite');
  const record = (await done(tx.objectStore(TRASH).get(id))) as TrashedSaved | undefined;
  if (record?.info.encrypted && record.info.encryptedThere) {
    const { encryptedThere: _was, ...info } = record.info;
    tx.objectStore(TRASH).put({ ...record, info } satisfies TrashedSaved, id);
  }
  await finished(tx);
}

/** Deletes trashed documents for good: one, or (without an id) all of them. */
export async function purgeTrashedSaved(id?: string): Promise<void> {
  const ids = id !== undefined ? [id] : (await trashedRecords()).map((r) => r.info.id);
  for (const one of ids) await deleteSaved(one);
}

// --- Synced base ----------------------------------------------------------------------------------------------------------
// The bytes of the last version a document and its cloud copy agreed on (downloaded, or uploaded), and that version's `updatedAt` in
// the cloud. When an upload finds the cloud copy changed elsewhere, a merge starts from these (see ../formats/merge.ts, ../library.ts):
// without them the two versions can only be kept apart. Kept only for documents not kept as chunks, so it costs at most one copy of
// each small document.

export interface SyncedBase {
  cloudUpdatedAt: number;
  bytes: ArrayBuffer;
}

/** Records (or, with no bytes, forgets) a document's synced base, in a transaction that has BASES. */
function keepBase(tx: IDBTransaction, id: string, bytes: Uint8Array | null, cloudUpdatedAt: number | undefined): void {
  const store = tx.objectStore(BASES);
  if (bytes && cloudUpdatedAt !== undefined && bytes.byteLength < CHUNK_MIN_FILE) store.put({ cloudUpdatedAt, bytes: own(bytes) } satisfies SyncedBase, id);
  else store.delete(id);
}

/**
 * The bytes of the account's version the copy here goes on from, where that version is known but they weren't (a room saved it): the next merge's
 * starting point. Only while it is that one (`cloudUpdatedAt`) of that document, and readable.
 */
export async function keepSyncedBase(id: string, cloudId: string, cloudUpdatedAt: number, bytes: Uint8Array): Promise<void> {
  const db = await openDb();
  const tx = db.transaction([META, BASES], 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  if (info && info.cloudId === cloudId && info.cloudUpdatedAt === cloudUpdatedAt && !info.encrypted && !info.encryptedThere) keepBase(tx, id, bytes, cloudUpdatedAt);
  await finished(tx);
}

export async function getSyncedBase(id: string): Promise<SyncedBase | null> {
  const db = await openDb();
  return ((await done(db.transaction(BASES).objectStore(BASES).get(id))) as SyncedBase | undefined) ?? null;
}

/**
 * Replaces a document's copy here with `bytes` (a merge of it and the cloud copy), now based on the cloud copy at `cloudUpdatedAt`
 * whose bytes are `base`: the next upload sends it on top of that version. Only if the copy is still the one the merge was made from
 * (`seenUpdatedAt`), and is readable (sealing keeps that date), and is small enough not to be kept as chunks; false, having changed nothing, otherwise. What it replaces is kept in
 * the document's history first, so a merge can always be undone.
 */
export async function rebaseSaved(id: string, change: { seenUpdatedAt: number; bytes: Uint8Array; base: Uint8Array; cloudUpdatedAt: number }): Promise<boolean> {
  if (change.bytes.byteLength >= CHUNK_MIN_FILE) return false;
  const db = await openDb();
  const before = await getSaved(id);
  if (!before || before.info.encrypted || before.info.updatedAt !== change.seenUpdatedAt) return false;
  if (!before.info.blank) await keepWhole(db, id, before.info, before.bytes);
  const tx = db.transaction([META, BYTES, MANIFESTS, BASES], 'readwrite');
  const info = (await done(tx.objectStore(META).get(id))) as SavedInfo | undefined;
  const chunked = (await done(tx.objectStore(MANIFESTS).get(id))) !== undefined;
  if (!info || info.encrypted || info.updatedAt !== change.seenUpdatedAt || chunked) {
    await finished(tx);
    return false;
  }
  const { blank: _was, ...rest } = info;
  tx.objectStore(META).put({ ...rest, size: change.bytes.byteLength, updatedAt: Math.max(Date.now(), info.updatedAt + 1), cloudUpdatedAt: change.cloudUpdatedAt, ...(!notedOwn(change.base) && { unsure: true }) } satisfies SavedInfo);
  tx.objectStore(BYTES).put(own(change.bytes), id);
  keepBase(tx, id, change.base, change.cloudUpdatedAt);
  await finished(tx);
  return true;
}
