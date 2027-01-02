// The vault's other side when nobody is signed in: the documents saved in this browser (storage/local.ts, the ones made
// while signed out), with the folders kept here. It answers the same `VaultCloud` questions as the account does (vaultHost.ts),
// so the sync, the plan and the file codec are the same either way; only where the documents live differs.
//
// A document replaced by the folder first gets a version in this browser's history, and one deleted from the folder goes to
// this browser's trash (30 days), like the account's.

import { EncryptedFolders, folderNamed, openNames, refuseHidden, withoutEncrypted } from './vaultEncrypted.ts';
import { decryptedInVault, documentInVault, newKey, noteFolder, rememberInVault, sealNameWith } from '../encryption/session.ts';
import { encryptDocument } from '../encryption/convert.ts';
import type { Folder } from '../folders.ts';
import { deleteLocalFolder, getSaved, getSavedInfo, keepVersion, listLocalFolders, listSaved, openInfo, ownedBy, putLocalFolder, saveSaved, saveSavedOver, setSavedFolder, trashSaved, updateLocalFolder } from '../storage/local.ts';
import type { VaultCloud } from './vaultSync.ts';
import { conflictCopyName } from '../library.ts';

/** As the account answers a save made from a version it no longer has (409). */
const changedElsewhere = () => Object.assign(new Error('changed elsewhere'), { status: 409 });

/** `cameIn` hears of a document made or changed from a file that came from outside: there is no account to tell. */
export function guestCloud(cameIn?: (localId: string) => void): VaultCloud {
  let folders: Folder[] = [];
  /** The encrypted documents, from the last listing and since. */
  const sealed = new Set<string>();
  /** The encrypted folders: a document or folder the vault makes in one is encrypted. */
  const sealedFolders = new EncryptedFolders();
  /** When each document was last saved, as of the last listing. */
  const listed = new Map<string, number>();
  /** Where the encrypted folders are that the last listing left out. */
  let hidden: string[] = [];

  async function folderFor(directory: string[]): Promise<string | null> {
    let parent: string | null = null;
    for (const [i, part] of directory.entries()) {
      const parentId: string | null = parent;
      let found: Folder | undefined = folderNamed(folders, parentId, part, (id) => sealedFolders.has(id));
      if (!found) {
        refuseHidden(directory.slice(0, i + 1), hidden);
        const now = Date.now();
        found = { id: crypto.randomUUID(), name: part, parentId, createdAt: now, updatedAt: now };
        // Inside an encrypted folder (decrypted into the vault), a folder is encrypted too: its own key, its name kept sealed.
        if (sealedFolders.has(parentId)) {
          const wrappedKey = await newKey();
          found = { ...found, encrypted: true, wrappedKey };
          await putLocalFolder({ ...found, name: await sealNameWith(wrappedKey, part) });
          noteFolder({ id: found.id, parentId, encrypted: true, wrappedKey });
          sealedFolders.add(found.id);
        } else await putLocalFolder(found);
        folders = [...folders, found];
      }
      parent = found.id;
    }
    return parent;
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

  async function stored(id: string) {
    const found = await getSaved(id);
    if (!found) throw new Error('that document is no longer in this browser');
    return found;
  }

  return {
    async list() {
      // Encrypted documents and folders are not in the vault (vaultEncrypted.ts, docs/encrypted-folders.md), unless decrypted into it
      // for this session: then they are, with their names opened (storage seals what comes back, and opens what goes out).
      const all = ownedBy(await listSaved(), null);
      sealed.clear();
      for (const doc of all) if (doc.encrypted) sealed.add(doc.id);
      listed.clear();
      for (const doc of all) listed.set(doc.id, doc.updatedAt);
      const foldersListed = sealedFolders.listing();
      const every = await listLocalFolders();
      foldersListed(every);
      const shown = withoutEncrypted(all, every, decryptedInVault, documentInVault);
      rememberInVault(shown.decryptedDocs);
      folders = await openNames(shown.folders);
      hidden = shown.encryptedPaths;
      // This browser keeps no creation time; with all equal, documents are ordered by id, which never changes.
      const docs = (await openNames(shown.docs)).map((d) => ({ id: d.id, name: d.name, folderId: d.folderId ?? null, createdAt: 0, updatedAt: d.updatedAt }));
      return { docs, folders, encrypted: shown.encrypted, notes: shown.notes, encryptedPaths: shown.encryptedPaths, decryptedPaths: shown.decryptedPaths, tops: shown.tops };
    },
    download: async (id) => new Uint8Array((await stored(id)).bytes),
    async replace(id, bytes, expected, outside) {
      const info = await getSavedInfo(id);
      if (!info) throw new Error('that document is no longer in this browser');
      const over = { updatedAt: expected ?? info.updatedAt, name: info.name };
      const saved = await saveSavedOver({ id, name: (await openInfo(info)).name, bytes }, over);
      if (!saved) throw changedElsewhere();
      if (outside) cameIn?.(id);
      return { updatedAt: saved.updatedAt };
    },
    async create(directory, name, bytes, of, outside) {
      const folderId = await folderFor(directory);
      const was = of && (await getSavedInfo(of));
      const info = await saveSaved({ name, bytes, ...(folderId !== null && { folderId }), ...(of && { copyOf: (was && (was.cloudId ?? was.copyOf)) || of }) });
      if (outside) cameIn?.(info.id);
      return { id: info.id, updatedAt: info.updatedAt };
    },
    async createIn(folderId, name, bytes, outside) {
      const info = await saveSaved({ name, bytes, folderId, wrappedKey: await newKey() });
      sealed.add(info.id);
      if (outside) cameIn?.(info.id);
      return { id: info.id, updatedAt: info.updatedAt };
    },
    async createCopy(id, bytes, outside) {
      const { info: of } = await stored(id);
      const name = conflictCopyName(of.name);
      const info = await saveSaved({ name, bytes, ...(of.folderId != null && { folderId: of.folderId }), ...((of.cloudId ?? of.copyOf) && { copyOf: of.cloudId ?? of.copyOf }), ...(of.encrypted && { wrappedKey: await newKey() }) });
      if (of.encrypted) sealed.add(info.id);
      if (outside) cameIn?.(info.id);
      return { id: info.id, name, updatedAt: info.updatedAt };
    },
    copyName: conflictCopyName,
    sealed: (id) => sealed.has(id),
    version: (id) => listed.get(id),
    async place(id, directory, name) {
      const to = await folderFor(directory);
      // An ordinary document moved into an encrypted folder (decrypted into the vault) is encrypted first, as Encrypt… does.
      const before = await stored(id);
      if (!before.info.encrypted && sealedFolders.has(to)) {
        const { info } = before;
        await encryptDocument({ key: info.id, name: info.name, size: info.size, updatedAt: info.updatedAt, local: info, cloud: null, state: 'local-only', folderId: info.folderId ?? null }, { owner: undefined, cloud: false });
        sealed.add(id);
      }
      const { info, bytes } = await stored(id);
      let { updatedAt } = info;
      if (info.name !== name) {
        // (Its name as stored: an encrypted one's is sealed.)
        const saved = await saveSavedOver({ id, name, bytes }, { updatedAt, name: (await getSavedInfo(id))?.name ?? '' });
        if (!saved) throw changedElsewhere();
        updatedAt = saved.updatedAt;
      }
      await setSavedFolder(id, to);
      // One changed in the app since it was listed, or just encrypted, has more than the vault knows of.
      return info.updatedAt === listed.get(id) ? { updatedAt } : null;
    },
    keepVersion: async (id) => void (await keepVersion(id)),
    trash: trashSaved,
    makeFolder: async (directory) => void (await folderFor(directory)),
    async removeFolder(id) {
      await deleteLocalFolder(id, folders.find((f) => f.id === id)?.parentId ?? null);
      folders = folders.filter((f) => f.id !== id);
    },
    async moveFolder(from, to) {
      const folder = folderAt(from);
      // Encrypted folders (decrypted into the vault) are moved document by document, as the account's are.
      if (!folder || !to.length || folderAt(to) || sealedFolders.has(folder.id)) return false;
      const parentId = await folderFor(to.slice(0, -1));
      if (sealedFolders.has(parentId)) return false;
      const name = to[to.length - 1];
      if (!(await updateLocalFolder(folder.id, { name, parentId }, Date.now()))) return false;
      folders = folders.map((f) => (f.id === folder.id ? { ...f, name, parentId } : f));
      return true;
    },
  };
}
