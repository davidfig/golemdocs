// How encrypted documents and folders show in the library (docs/encrypted-folders.md): the library is listed sealed, as stored, and this is
// the last step before anything shows it. While their keys are open they show with their names opened; while locked, they stay where they
// are, as "Encrypted document" or "Encrypted folder" with a padlock, and opening one asks for the key.

import { isSealedName } from '@golemdocs/ops';
import type { CloudDocument } from '../cloud.ts';
import type { Folder } from '../folders.ts';
import { t } from '../i18n/index.ts';
import type { SavedInfo } from '../storage/local.ts';
import type { LibraryEntry } from '../sync.ts';
import { hasEncrypted, isEncryptedFolder, isUnlocked, knowDocuments, knowFolders, knowKey, openedName, opens, openSealedName } from './session.ts';

interface Listing {
  entries: LibraryEntry[];
  local: SavedInfo[];
  cloud: CloudDocument[] | null;
  folders: Folder[] | null;
}

/** A name opened, or null if it cannot be (its key is locked, or it is damaged). */
const opened = (name: string): Promise<string | null> => openSealedName(name).catch(() => null);

type Known = Pick<LibraryEntry, 'local' | 'cloud' | 'folderId'>;
/** Whether a document is encrypted, by any of what is known of it (its copy here may be from before it was, on another device). */
const isEncrypted = (entry: Known): boolean => !!entry.local?.encrypted || !!entry.cloud?.encrypted || !!entry.local?.encryptedThere;
const keyOf = (entry: Known): string | undefined => entry.local?.wrappedKey ?? entry.cloud?.wrappedKey ?? entry.local?.encryptedThere;
/** Left readable in an encrypted folder, whose encryption was cut short: hidden like the rest while locked, and encrypted once unlocked (`finishEncrypting`, convert.ts). */
const isLeftReadable = (entry: Known): boolean => !isEncrypted(entry) && !isUnlocked() && isEncryptedFolder(entry.folderId);
const placeholder = (entry: LibraryEntry): LibraryEntry => ({ ...entry, name: t('encryption.lockedDocument'), locked: true, encrypted: true });

/**
 * How far the account's list is known: `known` as it last was (now, or kept from before), or not at all, `asking` for it, or having found it
 * `unreachable`. With no list, a copy here of the account's document may be one encrypted on another device since, with nothing here to say so.
 */
export type AccountList = 'known' | 'asking' | 'unreachable';

/**
 * An entry nothing here can tell to be an ordinary document, with a name that doesn't give the real one away, or null for one that shows as it is.
 * While the account is asked, that is every copy of its documents, for that moment. Out of reach, only for someone who encrypts anything, as far
 * as is known here: anyone else would find their own documents hidden, offline, for nothing.
 */
function untold(entry: LibraryEntry, list: AccountList): LibraryEntry | null {
  if (list === 'known' || isUnlocked() || !entry.local?.cloudId || isEncrypted(entry)) return null;
  if (list === 'asking') return { ...entry, name: t('app.cloudDocumentName'), unsure: true };
  return hasEncrypted() ? placeholder(entry) : null;
}

/**
 * The listing as it should show: encrypted names opened, or placeholders with a padlock while locked. Its `local` and `cloud` stay whole and as
 * stored (names sealed): the library merges them again when something changed while it was listing, and a locked document missing from them
 * would lose its folder, or its copy here.
 */
export async function presentSealed<T extends Listing>(listing: T, list: AccountList = 'known'): Promise<T> {
  if (listing.folders) knowFolders(listing.folders);
  if (listing.cloud) knowDocuments(listing.cloud);
  for (const l of listing.local) knowKey(l.wrappedKey ?? l.encryptedThere);
  if (list === 'known' && !hasEncrypted() && !listing.entries.some(isEncrypted)) return listing;

  const folders = listing.folders && (await Promise.all(listing.folders.map(presentFolder)));
  const entries: LibraryEntry[] = [];
  for (const entry of listing.entries) {
    if (!isEncrypted(entry)) {
      entries.push(isLeftReadable(entry) ? placeholder(entry) : (untold(entry, list) ?? entry));
      continue;
    }
    const name = isUnlocked() && (await opens(keyOf(entry))) ? await opened(entry.name) : null;
    if (name === null) {
      entries.push(placeholder(entry));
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
export function presentNow(entries: LibraryEntry[], shown: readonly LibraryEntry[], list: AccountList = 'known'): { entries: LibraryEntry[]; unopened: string[] } {
  if (list === 'known' && !entries.some((e) => isEncrypted(e) || isLeftReadable(e))) return { entries, unopened: [] };
  const before = new Map(shown.map((e) => [e.key, e]));
  const unopened: string[] = [];
  const now = entries.map((entry): LibraryEntry => {
    if (!isEncrypted(entry)) return isLeftReadable(entry) ? placeholder(entry) : (untold(entry, list) ?? entry);
    const known = isUnlocked() ? openedName(entry.name) : null;
    if (known === null && isUnlocked()) {
      knowKey(keyOf(entry));
      unopened.push(entry.name);
    }
    const was = known === null && isUnlocked() ? before.get(entry.key) : undefined;
    const name = known ?? (was && !was.locked ? was.name : null);
    if (name === null) return placeholder(entry);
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

/** A folder as it should show, from one as stored or as shown before (`Folder.sealedName`). */
export async function presentFolder(folder: Folder): Promise<Folder> {
  const now = lockedFolder(folder);
  if (!isUnlocked()) return now;
  // Not encrypted yet, in a folder whose encryption was cut short: it has its name while unlocked, which is when it is finished.
  if (!folder.encrypted) return now.sealedName ? { ...folder, name: now.sealedName, locked: false } : folder;
  if (!(await opens(folder.wrappedKey))) return now;
  if (!now.sealedName) return { ...now, locked: false };
  const name = await opened(now.sealedName);
  return name === null ? now : { ...now, name, locked: false };
}

/** A folder as it shows while locked, at once. */
export function lockedFolder(folder: Folder): Folder {
  // Only the folder that was encrypted has a readable name; inside it, a folder's is sealed (or will be, if its encryption was cut short).
  const inside = isEncryptedFolder(folder.parentId);
  if (!folder.encrypted && !inside) return folder;
  const sealedName = folder.sealedName ?? (inside || isSealedName(folder.name) ? folder.name : undefined);
  return sealedName ? { ...folder, name: t('encryption.lockedFolder'), sealedName, locked: true } : { ...folder, locked: true };
}
