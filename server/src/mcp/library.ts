// The documents the connector for AI apps may read: the person's own, minus everything encrypted and what others
// put in the folders they share. Reading, searching and changing all start
// from this list, so what it leaves out can't be reached any other way.

import type { Env } from '../cf.ts';
import { listDocuments } from '../documents.ts';
import { listFolders } from '../folderShares.ts';
import { encryptedInside, type FolderLike } from '../sealed.ts';
import { isSealedName } from '@golemdocs/ops';
import { existingUserDb } from '../userDb.ts';
import { vaultFiles } from './links.ts';

export interface LibraryDocument {
  id: string;
  name: string;
  /** The folder it is in, as names joined by `/`; empty at the top level. */
  folder: string;
  folderId: string | null;
  key: string;
  size: number;
  updatedAt: number;
}

export interface Library {
  documents: LibraryDocument[];
  /** Every folder's path, except encrypted ones and those other people made in a folder this person shares. */
  folders: string[];
  /** The same folders with their ids. */
  places: { id: string; path: string; name: string; parentId: string | null }[];
  /** How many documents were left out because they are encrypted. */
  encrypted: number;
  /** How many were left out because someone else added them to a folder this person shares: their words aren't this person's to be read as such. */
  byOthers: number;
  /** The file a document is in the vault, for a link to it; undefined when a path can't name it for certain. Worked out for all of them when first asked. */
  file(id: string): string | undefined;
}

interface Folder extends FolderLike {
  name: string;
  created_by?: string | null;
}

export async function readLibrary(env: Env, userId: string): Promise<Library> {
  const db = await existingUserDb(env, userId);
  if (!db) return { documents: [], folders: [], places: [], encrypted: 0, byOthers: 0, file: () => undefined };
  const [rows, folders] = await Promise.all([listDocuments(env, userId, db), listFolders<Folder>(db)]);
  const sealedFolders = encryptedInside(folders);
  const byId = new Map(folders.map((f) => [f.id, f]));
  const paths = new Map<string, string>();
  const pathOf = (id: string, depth = 0): string => {
    const known = paths.get(id);
    if (known !== undefined) return known;
    const folder = byId.get(id);
    if (!folder) return '';
    const parent = folder.parent_id !== null && depth < 64 ? pathOf(folder.parent_id, depth + 1) : '';
    const path = parent ? `${parent}/${folder.name}` : folder.name;
    paths.set(id, path);
    return path;
  };
  const sealed = (row: (typeof rows)[number]) => !!row.encrypted || isSealedName(row.name) || (row.folder_id !== null && !!sealedFolders.get(row.folder_id));
  let files: Map<string, string> | undefined;
  const placed = () => vaultFiles(
    rows.filter((row) => !sealed(row)).map((row) => ({ id: row.id, name: row.name, folderId: row.folder_id, createdAt: row.created_at })),
    folders.filter((f) => !sealedFolders.get(f.id)).map((f) => ({ id: f.id, name: f.name, parentId: f.parent_id })),
  );
  const documents: LibraryDocument[] = [];
  let encrypted = 0;
  let byOthers = 0;
  for (const row of rows) {
    // A document not converted yet in a folder being encrypted counts as encrypted: the person has said so.
    if (sealed(row)) {
      encrypted++;
      continue;
    }
    if (row.created_by && row.created_by !== userId) {
      byOthers++;
      continue;
    }
    documents.push({ id: row.id, name: row.name, folder: row.folder_id === null ? '' : pathOf(row.folder_id), folderId: row.folder_id ?? null, key: row.r2_key, size: row.size, updatedAt: row.updated_at });
  }
  // A folder someone else made is shown only when it leads to a document of this person's.
  const holding = new Set<string>();
  const own = new Set(documents.map((d) => d.id));
  for (const row of rows) if (own.has(row.id)) for (let id = row.folder_id ?? null; id !== null && !holding.has(id); id = byId.get(id)?.parent_id ?? null) holding.add(id);
  const places = folders.filter((f) => !sealedFolders.get(f.id) && (!f.created_by || f.created_by === userId || holding.has(f.id))).map((f) => ({ id: f.id, path: pathOf(f.id), name: f.name, parentId: f.parent_id })).sort((a, b) => a.path.localeCompare(b.path));
  return { documents, folders: places.map((f) => f.path), places, encrypted, byOthers, file: (id) => (files ??= placed()).get(id) };
}

export const pathOf = (doc: LibraryDocument): string => (doc.folder ? `${doc.folder}/${doc.name}` : doc.name);

/** The documents in a folder, and in the folders inside it; all of them with no folder. Letter case doesn't matter. Null when there is no such folder. */
export function within(library: Library, folder: string | undefined): LibraryDocument[] | null {
  const wanted = folder?.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!wanted) return library.documents;
  if (!library.folders.some((f) => f.toLowerCase() === wanted)) return null;
  return library.documents.filter((d) => `${d.folder}/`.toLowerCase().startsWith(`${wanted}/`));
}
