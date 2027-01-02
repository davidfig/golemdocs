// The real `VaultHost`: the folder through the native bridge, the account through cloud.ts, the converter that
// is handed in (convertClient.ts: another thread). Kept apart from vaultSync.ts so that file runs in tests with nothing but memory.

import { copyBytes } from '../pages/ownBytes.ts';
import { createDocument, createInSharedFolder, deleteDocuments, deleteSharedDocument, deleteSharedSubfolder, listDocuments, listFolders, listSharedFolders, moveDocuments, putFolders, putSharedSubfolder, removeFolders, renameCloudDocument, saveCloudVersion, saveDocument, setSharedFolderLabel, sharedFolderTree, throwIfFailed } from '../cloud.ts';
import type { Folder } from '../folders.ts';
import { conflictCopyName, downloadOnce, keepSyncedCopy, readableCopies } from '../library.ts';
import type { DesktopBridge } from './bridge.ts';
import { guestCloud } from './vaultGuest.ts';
import { EncryptedFolders, folderNamed, openNames, refuseHidden, withoutEncrypted } from './vaultEncrypted.ts';
import { decryptedInVault, documentInVault, newKey, noteFolder, openSealedFile, openSealedName, rememberInVault, sealFileWith, sealNameWith } from '../encryption/session.ts';
import { encryptAccountDocument } from '../encryption/convert.ts';
import type { CloudDocument } from '../cloud.ts';
import type { SharedApi } from './vaultShared.ts';
import { vaultMemory } from './vaultMemory.ts';
import { GUEST_ACCOUNT, type VaultCloud, type VaultCodec, type VaultHost } from './vaultSync.ts';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Keeps what the account stores for a document, as the sync just sent or fetched it, as this browser's copy (`keepSyncedCopy`),
 * so opening a file that changed in the vault needs no download. Never fails the sync: the copy is only a head start.
 */
export type KeepCopy = (cloud: { id: string; name: string; updatedAt: number }, bytes: Uint8Array) => Promise<void>;

/** The account's documents as the vault sees them, with folders found (or made) by the names they have on disk. */
export function accountCloud(keep: KeepCopy = async () => {}, owner = ''): VaultCloud {
  let folders: Folder[] = [];
  /** The account's documents as listed (sealed), for encrypting one the vault moves into an encrypted folder. */
  const accountDocs = new Map<string, CloudDocument>();
  /** Each document's name and time in the account, from the last listing, for keeping a copy of what is downloaded. */
  const listed = new Map<string, { name: string; updatedAt: number }>();
  /**
   * The encrypted documents' keys, from the last listing: what the vault writes of one (decrypted into it for this session) is opened, and
   * what it sends back is sealed, as is a file it still had for one.
   */
  const sealedKeys = new Map<string, string>();
  /** The encrypted folders, from the last listing: a document or folder the vault makes in one is encrypted (docs/encrypted-folders.md). */
  const sealedFolders = new EncryptedFolders();
  /** Where the encrypted folders are that the last listing left out. */
  let hidden: string[] = [];
  // A copy of the bytes: the converter takes the ones it is given to its own thread.
  const kept = (cloud: { id: string; name: string; updatedAt: number }, bytes: Uint8Array) => keep(cloud, copyBytes(bytes)).catch(() => {});

  async function folderFor(directory: string[]): Promise<string | undefined> {
    let parent: string | null = null;
    for (const [i, part] of directory.entries()) {
      const parentId: string | null = parent;
      let found: Folder | undefined = folderNamed(folders, parentId, part, (id) => sealedFolders.has(id));
      if (!found) {
        refuseHidden(directory.slice(0, i + 1), hidden);
        const made: Folder = { id: crypto.randomUUID(), name: part, parentId, createdAt: Date.now(), updatedAt: Date.now() };
        // Inside an encrypted folder (decrypted into the vault), a folder is encrypted too, with its own key, its name sealed (here: cloud.ts
        // seals it only in a folder the session knows, which one just made is not until the library lists it).
        if (sealedFolders.has(parentId)) {
          const wrappedKey = await newKey();
          throwIfFailed(await putFolders([{ id: made.id, name: await sealNameWith(wrappedKey, part), parentId, encrypted: true, wrappedKey }]));
          noteFolder({ id: made.id, parentId, encrypted: true, wrappedKey });
          sealedFolders.add(made.id);
          found = { ...made, encrypted: true, wrappedKey };
        } else {
          throwIfFailed(await putFolders([{ id: made.id, name: part, parentId }]));
          found = made;
        }
        folders = [...folders, found];
      }
      parent = found.id;
    }
    return parent ?? undefined;
  }

  /** The folder at a vault path, without making any. */
  function folderAt(directory: string[]): Folder | undefined {
    let found: Folder | undefined;
    for (const part of directory) {
      const parentId = found?.id ?? null;
      found = folderNamed(folders, parentId, part, (id) => sealedFolders.has(id));
      if (!found) return undefined;
    }
    return found;
  }

  /** Makes a document: in an encrypted folder, or for a copy of an encrypted document, encrypted from the start, with its own key (the name is sealed by `createDocument`). */
  async function make(folderId: string | undefined, name: string, bytes: Uint8Array, sealed: boolean, of?: string, outside = false): Promise<{ id: string; updatedAt: number }> {
    if (sealed) {
      const key = await newKey();
      const doc = await createDocument(name, await sealFileWith(key, bytes), folderId, key, of, outside);
      sealedKeys.set(doc.id, key);
      return { id: doc.id, updatedAt: doc.updatedAt };
    }
    // (Made of what the account had, it may hold what a note showed of a document encrypted since.)
    bytes = (await readableCopies.toSend({ name, folderId }, async () => bytes, true)) ?? bytes;
    const doc = await createDocument(name, bytes, folderId, undefined, of, outside);
    listed.set(doc.id, { name: doc.name, updatedAt: doc.updatedAt });
    await kept({ id: doc.id, name: doc.name, updatedAt: doc.updatedAt }, bytes);
    return { id: doc.id, updatedAt: doc.updatedAt };
  }

  return {
    async list() {
      const foldersListed = sealedFolders.listing();
      const [all, every] = await Promise.all([listDocuments(), listFolders()]);
      // Encrypted documents and folders are never in the vault: their files would be decrypted on disk, outliving the session
      // (vaultEncrypted.ts, docs/encrypted-folders.md).
      // An encrypted folder decrypted into the vault for this session stays in, with its names opened.
      const shown = withoutEncrypted(all, every, decryptedInVault, documentInVault);
      rememberInVault(shown.decryptedDocs);
      const docs = await openNames(shown.docs);
      folders = await openNames(shown.folders);
      listed.clear();
      sealedKeys.clear();
      hidden = shown.encryptedPaths;
      for (const doc of docs) listed.set(doc.id, { name: doc.name, updatedAt: doc.updatedAt });
      for (const doc of all) if (doc.encrypted && doc.wrappedKey) sealedKeys.set(doc.id, doc.wrappedKey);
      foldersListed(every);
      accountDocs.clear();
      for (const doc of all) accountDocs.set(doc.id, doc);
      return { docs, folders, encrypted: shown.encrypted, notes: shown.notes, encryptedPaths: shown.encryptedPaths, decryptedPaths: shown.decryptedPaths, tops: shown.tops };
    },
    async download(id) {
      const stored = new Uint8Array(await downloadOnce({ id, updatedAt: listed.get(id)?.updatedAt })); // (an open of it meanwhile waits for the same download)
      // An encrypted document's file is opened for the vault; no copy of it is kept here from the vault's side (it would be readable).
      if (sealedKeys.has(id)) return openSealedFile(stored);
      const bytes = stored;
      const doc = listed.get(id);
      if (doc) await kept({ id, ...doc }, bytes);
      return bytes;
    },
    // `expected` is the version the bytes were made from: refused (409) if the account has moved on, so the next sync has both sides.
    async replace(id, given, expected, outside) {
      // An encrypted document's file goes sealed (the server refuses anything else); while it is locked, this fails and is tried later.
      const key = sealedKeys.get(id);
      const bytes = key ? await sealFileWith(key, given) : ((await readableCopies.toSend({ cloudId: id, name: listed.get(id)?.name ?? '' }, async () => given, true)) ?? given);
      const { updatedAt } = await saveDocument(id, bytes, undefined, expected, false, false, outside);
      if (key) return { updatedAt };
      const name = listed.get(id)?.name;
      if (name !== undefined) {
        listed.set(id, { name, updatedAt });
        await kept({ id, name, updatedAt }, bytes);
      }
      return { updatedAt };
    },
    async create(directory, name, given, of, outside) {
      const folderId = await folderFor(directory);
      return make(folderId, name, given, sealedFolders.has(folderId), of, outside);
    },
    createIn: (folderId, name, given, outside) => make(folderId, name, given, true, undefined, outside),
    async createCopy(id, given, outside) {
      const doc = accountDocs.get(id);
      const name = conflictCopyName(listed.get(id)?.name ?? (await openSealedName(doc?.name ?? '')));
      const { id: made, updatedAt } = await make(doc?.folderId ?? undefined, name, given, sealedKeys.has(id), id, outside);
      return { id: made, name, updatedAt };
    },
    copyName: conflictCopyName,
    sealed: (id) => sealedKeys.has(id),
    version: (id) => accountDocs.get(id)?.updatedAt,
    async place(id, directory, name) {
      const to = (await folderFor(directory)) ?? null;
      // An ordinary document moved into an encrypted folder (decrypted into the vault) is encrypted first, file, name and versions, as
      // Encrypt… does: an encrypted folder takes only encrypted documents. One moved out stays encrypted (encryption/session.ts).
      let key = sealedKeys.get(id);
      const converted = !key && sealedFolders.has(to);
      const doc = accountDocs.get(id);
      if (!key && sealedFolders.has(to) && doc) {
        key = await encryptAccountDocument(doc, owner);
        sealedKeys.set(id, key);
      }
      await renameCloudDocument(id, key ? await sealNameWith(key, name) : name);
      const listedDoc = listed.get(id);
      if (listedDoc) listed.set(id, { ...listedDoc, name });
      throwIfFailed(await moveDocuments([id], to));
      if (doc) accountDocs.set(id, { ...doc, folderId: to });
      // (A name and a folder leave the document's time as it was; encrypting it is a save, of what this browser had of it.)
      return converted ? null : undefined;
    },
    keepVersion: async (id) => void (await saveCloudVersion(id)),
    async trash(id) {
      throwIfFailed(await deleteDocuments([id]));
    },
    makeFolder: async (directory) => void (await folderFor(directory)),
    async removeFolder(id) {
      throwIfFailed(await removeFolders([id]));
      folders = folders.filter((f) => f.id !== id);
    },
    async moveFolder(from, to) {
      const folder = folderAt(from);
      // An encrypted folder (decrypted into the vault), or a move into one, goes document by document: those are sealed on the way.
      if (!folder || !to.length || folderAt(to) || sealedFolders.has(folder.id)) return false;
      const parentId = (await folderFor(to.slice(0, -1))) ?? null;
      if (sealedFolders.has(parentId)) return false;
      const name = to[to.length - 1];
      // The same folder, renamed and/or under a new parent: its id, and so its shares and links, stay (server/src/folders.ts).
      throwIfFailed(await putFolders([{ id: folder.id, name, parentId }]));
      folders = folders.map((f) => (f.id === folder.id ? { ...f, name, parentId } : f));
      return true;
    },
  };
}

/**
 * The host of the vault at `root` for the signed-in account, or (null) for the documents saved in this browser. Signed in, what the
 * sync sends or fetches is kept as this browser's copy too, except for the documents open in an editor (`open`, their ids in this
 * browser): the page puts the new content into that one itself, once the sync is done (see `VaultHooks.changed`).
 */
export function realHost(root: string, disk: DesktopBridge, codec: VaultCodec, account: string | null, open: () => string[] = () => [], origin: { outside?: VaultHost['outside']; cameIn?(localId: string): void } = {}): VaultHost {
  const keep: KeepCopy = async (cloud, bytes) => {
    if (account) await keepSyncedCopy(cloud, bytes, account, open());
  };
  return { disk, memory: vaultMemory(root), cloud: account ? accountCloud(keep, account) : guestCloud(origin.cameIn), codec, hash: sha256Hex, account: account ?? GUEST_ACCOUNT, ...(origin.outside && { outside: origin.outside }) };
}

/** The folders shared with the signed-in account, for their copies in the vault (vaultShared.ts), through cloud.ts. */
export function sharedApi(): SharedApi {
  return {
    shares: listSharedFolders,
    tree: sharedFolderTree,
    download: async (id) => new Uint8Array(await downloadOnce({ id })),
    save: (id, bytes, expected) => saveDocument(id, bytes, undefined, expected),
    keepVersion: async (id) => void (await saveCloudVersion(id)),
    create: (share, folderId, name, bytes) => createInSharedFolder(share.ownerId, folderId, name, bytes),
    rename: async (id, name) => void (await renameCloudDocument(id, name)),
    trash: deleteSharedDocument,
    putFolder: async (share, id, name, parentId) => void (await putSharedSubfolder(share, id, name, parentId)),
    deleteFolder: deleteSharedSubfolder,
    setLabel: setSharedFolderLabel,
    topFolders: async () => (await listFolders()).filter((f) => !f.parentId).map((f) => f.name),
  };
}
