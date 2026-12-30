// The one rule for taking a readable file of an encrypted folder off this computer (docs/encrypted-folders.md, "Decrypted into the vault
// folder"): only a file that a document holds goes, and only while it still says what that document was last given (`removeSaved`). Every
// other file may be the only copy there is, so it stays where it is, readable, and the person is told which those are (`leftIn`).

import type { LocalFile, ManifestEntry } from './vaultPlan.ts';

/** Files still in the vault folder, readable, once an encrypted folder is no longer decrypted into it. */
export interface Left {
  /** The encrypted folders that were (their vault paths): one renamed since has both, as what the vault doesn't sync stays under the old name. And the paths of `unsaved` files in none of them (of a document encrypted on its own, say). The person is told of these once (`VaultService.toldLeft`). */
  folders: string[];
  /** Of documents, or to become ones, that couldn't be saved yet, or not removed: another sync with the folder's keys may put them away. */
  unsaved: string[];
  /** That the vault doesn't sync, so no sync ever puts them away: a kind the app doesn't open, or audio and video too big for the account. One that ends in `/` is a folder that isn't empty, though the shell lists no file in it: it may hold hidden ones. */
  unsynced: string[];
}

interface Folder {
  disk: { read(path: string): Promise<Uint8Array>; remove(path: string): Promise<void> };
  hash(bytes: Uint8Array): Promise<string>;
}

/**
 * Removes a document's file, if it is still what the document holds. `link` is what the sync remembers of the two: its `hash` is only ever that
 * of a file the account has been given, or gave. Throws, leaving the file, if it says anything else by now or can't be read.
 */
export async function removeSaved({ disk, hash }: Folder, link: Pick<ManifestEntry, 'path' | 'hash'>): Promise<void> {
  if ((await hash(await disk.read(link.path))) !== link.hash) throw new Error(`${link.path} changed meanwhile`);
  await disk.remove(link.path);
}

export const isUnder = (path: string, folders: readonly string[]): boolean => folders.some((folder) => path.startsWith(`${folder}/`));

/**
 * What stays in these folders. `files`: those there now, but for the app's own notes. `syncs`: whether the vault syncs such a file.
 * `notEmpty`: folders that could not be removed as something is in them; one with no file or folder to show for it may hold what the
 * shell doesn't list, such as names that start with a dot.
 */
export function leftIn(folders: readonly string[], files: readonly LocalFile[], syncs: (file: LocalFile) => boolean, notEmpty: readonly string[] = []): Omit<Left, 'folders'> {
  const there = files.filter((f) => isUnder(f.path, folders));
  const hidden = notEmpty.filter((dir) => (folders.includes(dir) || isUnder(dir, folders)) && ![...there.map((f) => f.path), ...notEmpty].some((p) => isUnder(p, [dir])));
  return { unsaved: there.filter(syncs).map((f) => f.path).sort(), unsynced: [...there.filter((f) => !syncs(f)).map((f) => f.path), ...hidden.map((dir) => `${dir}/`)].sort() };
}
