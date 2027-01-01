// Keeping links working when documents are renamed or moved, as Obsidian does: a note's `[[Plan]]` or
// `[[Notes/Plan]]` names the document by title or folder path (see formats/wikiLinks.ts), so renaming
// the document, renaming or moving a folder it is in, or moving the note that holds a relative link,
// can make it name nothing (or another document). This is the pure part: from where documents were and
// are, which links must be written differently. Built-in live blocks (`@list:Characters?columns=role`) name a folder rather than
// a document, so renaming or moving a folder rewrites them too (`folderRetargets`). Finding the documents that hold links (the search
// index lists them) and writing the new links into them is main.ts's, through formats/docLinks.ts.

import { folderRenameKey } from '@golemdocs/docx';
import { folderPath, resolveFolder, type Folder } from './folders.ts';
import { findByTitle, normalizeTitle, splitLink, titleLookup, titleOfName, type TitleLookup } from './formats/wikiLinks.ts';
import { parseBuiltin } from './live/builtinAddress.ts';

/** A document and the folders it is in, from the top level down. */
export interface PlacedDoc {
  key: string;
  name: string;
  folders: string[];
  /** It is encrypted; `sealed`: so is a folder it is in, whose name no readable document is to be given. */
  encrypted?: boolean;
  sealed?: boolean;
}

/** The documents as the library has them: each in a folder (null: the top level). */
export interface LibrarySnapshot {
  docs: { key: string; name: string; folderId: string | null; encrypted?: boolean }[];
  folders: Folder[];
}

/** What was done to the library. */
export type LibraryChange =
  | { kind: 'folders'; changes: { id: string; name?: string; parentId?: string | null }[] }
  | { kind: 'move'; keys: string[]; to: string | null }
  | { kind: 'rename'; key: string; name: string };

/** The snapshot as it is once `change` is made. */
export function afterChange(before: LibrarySnapshot, change: LibraryChange): LibrarySnapshot {
  if (change.kind === 'folders') {
    const by = new Map(change.changes.map((c) => [c.id, c]));
    return {
      docs: before.docs,
      folders: before.folders.map((f) => {
        const c = by.get(f.id);
        return c ? { ...f, ...(c.name !== undefined && { name: c.name }), ...(c.parentId !== undefined && { parentId: c.parentId }) } : f;
      }),
    };
  }
  if (change.kind === 'move') {
    const keys = new Set(change.keys);
    return { ...before, docs: before.docs.map((d) => (keys.has(d.key) ? { ...d, folderId: change.to } : d)) };
  }
  return { ...before, docs: before.docs.map((d) => (d.key === change.key ? { ...d, name: change.name } : d)) };
}

/** The documents of a snapshot with the names of the folders they are in. */
export function placedDocs(snapshot: LibrarySnapshot): PlacedDoc[] {
  return snapshot.docs.map((d) => {
    const path = folderPath(snapshot.folders, d.folderId);
    return { key: d.key, name: d.name, folders: path.map((f) => f.name), ...(d.encrypted && { encrypted: true }), ...(path.some((f) => f.encrypted) && { sealed: true }) };
  });
}

/** Whether any document is under another name or in other folders (`retargets` has nothing to do when none is). */
export function anyMoved(before: readonly PlacedDoc[], after: readonly PlacedDoc[]): boolean {
  const byKey = new Map(after.map((d) => [d.key, d]));
  return before.some((d) => movedOrRenamed(d, byKey.get(d.key)));
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The folders and name of a document as they are in the snapshot's other state, to see whether it moved. */
const movedOrRenamed = (a: PlacedDoc, b: PlacedDoc | undefined) => !!b && (a.name !== b.name || !same(a.folders, b.folders));

/** How to write a link to `doc` from a document in `from`, in the style (name, `/path` or `./relative`) of the link it replaces. */
function titleFor(old: string, was: PlacedDoc, doc: PlacedDoc, documents: TitleLookup<PlacedDoc>, from: readonly string[]): string {
  const { name: oldName, folders: oldFolders, exact } = splitLink(old, from);
  // `Plan.md` stays `Plan.md`, and `Plan` stays `Plan`.
  const whole = normalizeTitle(titleOfName(was.name)) !== normalizeTitle(oldName) && normalizeTitle(was.name) === normalizeTitle(oldName);
  const name = whole ? doc.name : titleOfName(doc.name);
  if (exact) {
    if (old.startsWith('/')) return `/${[...doc.folders, name].join('/')}`;
    let common = 0;
    while (common < from.length && common < doc.folders.length && from[common] === doc.folders[common]) common++;
    const up = from.length - common;
    return [...(up ? Array<string>(up).fill('..') : ['.']), ...doc.folders.slice(common), name].join('/');
  }
  return shortestTitle(doc, documents, from, oldFolders.length, name);
}

/**
 * How to write a link to `doc` from a document in `from` so that it means this document: its name when that is enough, else with as few
 * folders before it as will do (at least `folders`). `name` is the document's name as the link shows it (default: without its extension).
 */
export function shortestTitle(
  doc: PlacedDoc,
  documents: readonly PlacedDoc[] | TitleLookup<PlacedDoc>,
  from: readonly string[],
  folders = 0,
  name = titleOfName(doc.name),
): string {
  const places = { folderNames: (d: PlacedDoc) => d.folders, from };
  for (let k = Math.min(folders, doc.folders.length); k <= doc.folders.length; k++) {
    const candidate = [...doc.folders.slice(doc.folders.length - k), name].join('/');
    if (findByTitle(candidate, documents, places)?.key === doc.key) return candidate;
  }
  return `/${[...doc.folders, name].join('/')}`;
}

/**
 * The links to write differently, for each document that has links: its link titles, as written, to what each becomes. `links` is the
 * titles each document links to; `before` and `after` are where the documents were and are. A link is left alone while it still means
 * the document it meant.
 */
export function retargets(before: readonly PlacedDoc[], after: readonly PlacedDoc[], links: ReadonlyMap<string, readonly string[]>): Map<string, Map<string, string>> {
  const afterByKey = new Map(after.map((d) => [d.key, d]));
  const beforeByKey = new Map(before.map((d) => [d.key, d]));
  if (!anyMoved(before, after)) return new Map();
  // Looked up by title once, rather than reading every document's name for each link: a vault's links are thousands (this runs on the page).
  const beforeTitles = titleLookup(before);
  const afterTitles = titleLookup(after);
  const out = new Map<string, Map<string, string>>();
  for (const [key, titles] of links) {
    const linkerBefore = beforeByKey.get(key);
    const linkerAfter = afterByKey.get(key);
    if (!linkerBefore || !linkerAfter) continue;
    const fromBefore = { folderNames: (d: PlacedDoc) => d.folders, from: linkerBefore.folders };
    const fromAfter = { folderNames: (d: PlacedDoc) => d.folders, from: linkerAfter.folders };
    for (const title of titles) {
      const was = findByTitle(title, beforeTitles, fromBefore);
      const now = was && afterByKey.get(was.key);
      if (!was || !now || findByTitle(title, afterTitles, fromAfter)?.key === now.key) continue;
      // An encrypted document's new name isn't written in a document that can be read: the link stays as it was.
      if ((now.encrypted || now.sealed) && now.name !== was.name && !linkerAfter.encrypted && !linkerAfter.sealed) continue;
      let next = titleFor(title, was, now, afterTitles, linkerAfter.folders);
      if (now.sealed && !linkerAfter.encrypted && !linkerAfter.sealed) {
        // Its name alone, if that finds it: an encrypted folder's name isn't written in a document that can be read.
        next = shortestTitle(now, afterTitles, linkerAfter.folders, 0, next.slice(next.lastIndexOf('/') + 1));
        if (next.includes('/')) continue;
      }
      if (next === title) continue;
      if (!out.has(key)) out.set(key, new Map());
      out.get(key)!.set(title, next);
    }
  }
  return out;
}

/** The names of a folder's path, from the top level down. */
const namesOf = (folders: readonly Folder[], id: string): string[] => folderPath(folders, id).map((f) => f.name);

/** Whether any folder is under another name or in another folder (built-in blocks naming it, or a folder in it, must change). */
export function anyFolderMoved(before: LibrarySnapshot, after: LibrarySnapshot): boolean {
  return before.folders.some((f) => after.folders.some((g) => g.id === f.id) && !same(namesOf(before.folders, f.id), namesOf(after.folders, f.id)));
}

/** How to write a path to the folder `id` from a document in `from` so that it names that folder: as few of its last names as will do (at least `least`). */
function folderPathFor(folders: readonly Folder[], id: string, from: readonly string[], least: number, absolute: boolean): string {
  const names = namesOf(folders, id);
  if (!absolute) {
    for (let k = Math.min(Math.max(least, 1), names.length); k <= names.length; k++) {
      const candidate = names.slice(names.length - k).join('/');
      if (resolveFolder(folders, candidate, from) === id) return candidate;
    }
  }
  return `${absolute ? '/' : ''}${names.join('/')}`;
}

/**
 * The folder paths to write differently in built-in blocks (`@list:`, `@timeline:`, `@count:` of a folder), for each document that has
 * links: `folderRenameKey(path as written)` to the new path, in the shape `retargets` gives (renamedSource reads both). `links` is the
 * titles each document links to, as the search index lists them: a built-in block's whole address, but a count's target alone (see
 * docx's linkTitle). A path is read as live/builtins.ts reads it (folders.ts's resolveFolder, from the linking document's folder), and
 * left alone while it still names the folder it named; one inside a renamed folder (`Vault/Characters/Sub`) changes with it.
 */
export function folderRetargets(before: LibrarySnapshot, after: LibrarySnapshot, links: ReadonlyMap<string, readonly string[]>): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  if (!anyFolderMoved(before, after)) return out;
  const beforeDocs = placedDocs(before);
  const afterDocs = placedDocs(after);
  const beforeByKey = new Map(beforeDocs.map((d) => [d.key, d]));
  const afterByKey = new Map(afterDocs.map((d) => [d.key, d]));
  const beforeTitles = titleLookup(beforeDocs);
  const kept = new Set(after.folders.map((f) => f.id));
  for (const [key, titles] of links) {
    const linkerBefore = beforeByKey.get(key);
    const linkerAfter = afterByKey.get(key);
    if (!linkerBefore || !linkerAfter) continue;
    for (const title of titles) {
      const builtin = parseBuiltin(title);
      // A count's target is listed alone: a folder only when it names no document (a count reads the document first).
      const target = builtin ? builtin.target : findByTitle(title, beforeTitles, { folderNames: (d) => d.folders, from: linkerBefore.folders }) ? '' : title.trim();
      if (!target) continue;
      const id = resolveFolder(before.folders, target, linkerBefore.folders);
      if (!id || !kept.has(id) || resolveFolder(after.folders, target, linkerAfter.folders) === id) continue;
      if (!linkerAfter.encrypted && !linkerAfter.sealed && folderPath(after.folders, id).some((f) => f.encrypted)) continue; // (as in `retargets`)
      const least = target.split('/').filter((s) => s.trim()).length;
      const next = folderPathFor(after.folders, id, linkerAfter.folders, least, target.startsWith('/'));
      if (next === target) continue;
      if (!out.has(key)) out.set(key, new Map());
      out.get(key)!.set(folderRenameKey(target), next);
    }
  }
  return out;
}

/** Two plans (`retargets`, `folderRetargets`) as one: each document's renames together. */
export function mergeRetargets(...plans: ReadonlyMap<string, ReadonlyMap<string, string>>[]): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const plan of plans) for (const [key, renames] of plan) out.set(key, new Map([...(out.get(key) ?? []), ...renames]));
  return out;
}
