// Files that may be readable ones of an encrypted folder, left in the vault folder by a quit, a crash or an earlier session: they are held
// (docs/encrypted-folders.md, "Held files"), not made ordinary documents, until the person says what they are. Nothing here touches the disk
// or the account; vaultSync.ts asks it which files to hold, and what to remember.

import { foldersOf } from './vaultPlan.ts';
import { isUnder } from './vaultRemoval.ts';

/** A place on disk that an encrypted folder has, or had: no file there is made an ordinary document while anything is left at it. */
export interface Guard {
  path: string;
  /** The encrypted folder; none for one that isn't known (its name was changed on disk, or the state is from 0.71.2). */
  id?: string;
}

export interface HeldFile {
  path: string;
  /** So it is known again if it is moved (null: it couldn't be read). */
  hash: string | null;
  size: number;
  mtimeMs: number;
  /** The page load in which the person put it off: it is asked about again at the next start. */
  later?: string;
  /** In a copy of a shared folder: what it said (its hash) when it was encrypted into the person's own folder. While it still says so, it only has to go. */
  made?: string;
}

/** What the vault's state keeps about this; an older page leaves all of it alone. */
export interface Watch {
  /** The page load that the folders in `State.decrypted` were decrypted by: another one means the app ended with them still in the vault. */
  run?: string;
  /** The ids of the encrypted folders in `State.decrypted`: one that is not in the account any more was deleted, not locked. */
  openIds?: string[];
  /** A folder was decrypted into the vault while a copy of a shared folder was synced (vaultShared.ts), whose own state this is. */
  open?: boolean;
  /** The last sync was the one before the folders end (vaultEnding.ts): if the next one ends them, they ended as they should. */
  settled?: boolean;
  guarded?: Guard[];
  held?: HeldFile[];
  /** Ordinary documents whose files went missing as files came to be held, one of which may be such a file, renamed and changed: they are not trashed while any is held. */
  keptBack?: string[];
}

/** What the person said a held file is: an ordinary document, or one of the encrypted folder with this id. */
export type HeldAnswer = 'upload' | { folder: string };

/** What a sync held, by vault path. */
export interface Held {
  /** Waiting for the person to say what they are. */
  files: string[];
  /** Those of them to be asked about now. */
  ask: string[];
  /** In an encrypted folder's own place while it is locked: they go in, encrypted, when it is next decrypted into the vault. */
  locked: string[];
}

/** The places to guard: those remembered and those the encrypted folders have now, as long as there is something at them and the folder isn't an ordinary one by now. */
export function guards(remembered: readonly Guard[], tops: readonly { id: string; path: string }[], onDisk: ReadonlySet<string>, ordinary: ReadonlyMap<string, string>, key: (path: string) => string): Guard[] {
  const here = new Map([...onDisk].map((path) => [key(path), path]));
  const names = new Set([...ordinary.values()].map(key));
  const out = new Map<string, Guard>();
  for (const guard of [...tops, ...remembered]) {
    const at = key(guard.path);
    if (!here.has(at) || (out.has(at) && !(guard.id && !out.get(at)!.id))) continue;
    if (names.has(at) || (guard.id && ordinary.has(guard.id))) continue;
    out.set(at, { path: here.get(at)!, ...(guard.id && { id: guard.id }) });
  }
  return [...out.values()];
}

/** The folder new on this disk that a file is in, the topmost: `Taxes old` for a folder that was renamed there. */
export const newFolderOf = (path: string, known: ReadonlySet<string>): string | undefined => [...foldersOf([path])].sort((a, b) => a.length - b.length).find((dir) => !known.has(dir));

/**
 * Finds the held file that a file is, by its place (going by `key`), or is a copy of, by what it says. `own` have places in this vault;
 * `elsewhere` were held in another part of it, so only what they say counts.
 */
export function heldLookup(own: readonly HeldFile[], elsewhere: readonly HeldFile[], key: (path: string) => string): (file: { path: string; hash: string | null; size: number }) => HeldFile | undefined {
  const byPath = new Map(own.map((h) => [key(h.path), h]));
  const byHash = new Map([...elsewhere, ...own].filter((h) => h.hash !== null && h.size > 0).map((h) => [h.hash, h]));
  return (file) => byPath.get(key(file.path)) ?? (file.size > 0 && file.hash !== null ? byHash.get(file.hash) : undefined);
}

/**
 * Whether every held file that is gone from its place is found, saying the same, at a new one (`found`: how many new files say this). If not,
 * it may have been changed too, and any new file may be it. So it may when another says the same, or one still at its place (`still`): which is
 * which can't be told.
 */
export function allFound(gone: readonly HeldFile[], found: ReadonlyMap<string, number>, still: ReadonlySet<string | null>): boolean {
  const alone = new Set(gone.map((h) => h.hash)).size === gone.length;
  return alone && gone.every(({ hash, size }) => hash !== null && size > 0 && !still.has(hash) && found.get(hash) === 1);
}

/** Whether a file is in one of these folders, going by `key`. */
export const within = (path: string, folders: readonly string[], key: (path: string) => string): boolean => isUnder(key(path), folders.map(key));
