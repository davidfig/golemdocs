// What this computer remembers of a vault between syncs (the manifest that `syncVault` keeps), in this browser's own storage
// rather than in the folder. A vault folder may be shared with other computers by iCloud Drive, Dropbox, OneDrive and the like,
// and each of them links the files to its own documents: a manifest kept in the folder would reach the others and tell them
// their files were deleted. One record per vault folder, by its path.

import { t } from '../i18n/index.ts';
import type { VaultMemory } from './vaultSync.ts';

const DB_NAME = 'golemdocs-vault';
const STORE = 'state';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error(t('app.storageOpenFailed')));
  }).catch((error) => {
    dbPromise = null; // storage can be blocked; try again next time
    throw error;
  });
  return dbPromise;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Beside each vault's record (its key is the folder's path), the files as last synced: `[path, 'base', hash]`. */
const BASE = 'base';
const bases = (root: string) => IDBKeyRange.bound([root, BASE], [root, BASE, []]);

/**
 * Deletes the files kept to merge from, which can be read by whoever uses this browser: those of the vault at `root` and of the shared copies in
 * it, once the folder is no longer kept, or (with none) of every vault, when the person clears this browser's data. The memory itself stays: it says only which
 * file is which document's, and a folder used again without it would have its files taken for new ones.
 */
export async function forgetTexts(root?: string): Promise<void> {
  const db = await openDb();
  const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
  for (const key of await done(store.getAllKeys())) {
    if (!Array.isArray(key) || key[1] !== BASE) continue;
    const of = String(key[0]);
    if (root === undefined || of === root || of.startsWith(`${root}\n`)) store.delete(key);
  }
  await done(store.count()); // (answered once the deletes before it are)
}

/** The memory of the vault at `root`. Reading fails (rather than answering "nothing") when storage can't be opened, so a sync never mistakes a blocked store for a vault it has never seen. */
export function vaultMemory(root: string): VaultMemory {
  return {
    async load() {
      const db = await openDb();
      return (await done(db.transaction(STORE).objectStore(STORE).get(root) as IDBRequest<string | undefined>)) ?? null;
    },
    async save(text) {
      const db = await openDb();
      const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
      if (!text) store.delete(bases(root)); // forgotten (a shared folder's copy that is gone): so is what its files said
      await done(store.put(text, root));
    },
    async baseKeys() {
      const db = await openDb();
      return (await done(db.transaction(STORE).objectStore(STORE).getAllKeys(bases(root)))).map((key) => (key as string[])[2]!);
    },
    async base(hash) {
      const db = await openDb();
      return (await done(db.transaction(STORE).objectStore(STORE).get([root, BASE, hash]) as IDBRequest<Uint8Array | undefined>)) ?? null;
    },
    async keepBase(hash, bytes) {
      const db = await openDb();
      // A copy with a buffer of its own: a view of a bigger one would take all of it into the database.
      await done(db.transaction(STORE, 'readwrite').objectStore(STORE).put(bytes.slice(), [root, BASE, hash]));
    },
    async dropBases(hashes) {
      const db = await openDb();
      const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
      await Promise.all(hashes.map((hash) => done(store.delete([root, BASE, hash]))));
    },
  };
}
