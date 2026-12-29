// How encrypted documents and folders show in the library (docs/encrypted-folders.md): the library is listed sealed, as stored, and this is
// the last step before anything shows it. While their keys are open they show with their names opened; while locked, they stay where they
// are, as "Encrypted document" or "Encrypted folder" with a padlock, and opening one asks for the key.

import { isSealedName } from '@golemdocs/ops';
import type { CloudDocument } from '../cloud.ts';
import type { Folder } from '../folders.ts';
import { t } from '../i18n/index.ts';
import type { SavedInfo } from '../storage/local.ts';
import type { LibraryEntry } from '../sync.ts';
import { hasEncrypted, isUnlocked, knowDocuments, knowFolders, knowKey, openedName, opens, openSealedName } from './session.ts';

interface Listing {
  entries: LibraryEntry[];
  local: SavedInfo[];
  cloud: CloudDocument[] | null;
  folders: Folder[] | null;
}

/** A name opened, or null if it cannot be (its key is locked, or it is damaged). */
const opened = (name: string): Promise<string | null> => openSealedName(name).catch(() => null);

/** Whether a document is encrypted, by any of what is known of it. */
const isEncrypted = (entry: { local: SavedInfo | null; cloud: CloudDocument | null }): boolean => !!entry.local?.encrypted || !!entry.cloud?.encrypted;
const keyOf = (entry: { local: SavedInfo | null; cloud: CloudDocument | null }): string | undefined => entry.local?.wrappedKey ?? entry.cloud?.wrappedKey;

/**
 * The listing as it should show: encrypted names opened, or placeholders with a padlock while locked. Its `local` and `cloud` stay whole and as
 * stored (names sealed): the library merges them again when something changed while it was listing, and a locked document missing from them
 * would lose its folder, or its copy here.
 */
export async function presentSealed<T extends Listing>(listing: T): Promise<T> {
  if (listing.folders) knowFolders(listing.folders);
  if (listing.cloud) knowDocuments(listing.cloud);
  for (const l of listing.local) knowKey(l.wrappedKey);
  if (!hasEncrypted() && !listing.entries.some(isEncrypted)) return listing;

  const folders = listing.folders && (await Promise.all(listing.folders.map(presentFolder)));
  const entries: LibraryEntry[] = [];
  for (const entry of listing.entries) {
    if (!isEncrypted(entry)) {
      entries.push(entry);
      continue;
    }
    const name = isUnlocked() && (await opens(keyOf(entry))) ? await opened(entry.name) : null;
    if (name === null) {
      entries.push({ ...entry, name: t('encryption.lockedDocument'), locked: true, encrypted: true });
      continue;
    }
    entries.push({
      ...entry,
      name,
      encrypted: true,
      local: entry.local && { ...entry.local, name: (await opened(entry.local.name)) ?? name },
      cloud: entry.cloud && { ...entry.cloud, name: (await opened(entry.cloud.name)) ?? name },
    });
  }
  return { ...listing, entries, folders };
}

/**
 * Entries put together from copies as they are stored, as they should show, at once: a change to the list (a save, an upload that
 * answered) can't wait for names to be opened, or it would show them sealed until then. A name sealed here, or shown before, is known
 * already. One that is not (renamed on another device) keeps showing as in `shown`, and is in `unopened`, to be opened with `openNames`.
 */
export function presentNow(entries: LibraryEntry[], shown: readonly LibraryEntry[]): { entries: LibraryEntry[]; unopened: string[] } {
  if (!entries.some(isEncrypted)) return { entries, unopened: [] };
  const before = new Map(shown.map((e) => [e.key, e]));
  const unopened: string[] = [];
  const now = entries.map((entry): LibraryEntry => {
    if (!isEncrypted(entry)) return entry;
    const known = isUnlocked() ? openedName(entry.name) : null;
    if (known === null && isUnlocked()) {
      knowKey(keyOf(entry));
      unopened.push(entry.name);
    }
    const was = known === null && isUnlocked() ? before.get(entry.key) : undefined;
    const name = known ?? (was && !was.locked ? was.name : null);
    if (name === null) return { ...entry, name: t('encryption.lockedDocument'), locked: true, encrypted: true };
    return {
      ...entry,
      name,
      encrypted: true,
      // A name not opened yet stays sealed in the copies, to be opened from there.
      local: entry.local && { ...entry.local, name: openedName(entry.local.name) ?? entry.local.name },
      cloud: entry.cloud && { ...entry.cloud, name: openedName(entry.cloud.name) ?? entry.cloud.name },
    };
  });
  return { entries: now, unopened };
}

/** Opens names `presentNow` did not know, for it to know them; whether any could be. */
export async function openNames(sealed: readonly string[]): Promise<boolean> {
  return (await Promise.all(sealed.map(opened))).some((name) => name !== null);
}

async function presentFolder(folder: Folder): Promise<Folder> {
  if (!folder.encrypted) return folder;
  const open = isUnlocked() && (await opens(folder.wrappedKey));
  // Only the folder that was encrypted has a readable name; inside it, a folder's is sealed.
  if (!isSealedName(folder.name)) return { ...folder, locked: !open };
  const name = open ? await opened(folder.name) : null;
  return name === null ? { ...folder, name: t('encryption.lockedFolder'), locked: true } : { ...folder, name, locked: false };
}
