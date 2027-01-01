// The names of the encrypted documents an ordinary one may not show, in a form that can be handed to the live worker and kept while they
// are locked without being read: a short hash of each (docs/encrypted-folders.md, *Live blocks*). Enough to tell whether a title, or a
// line a folder's list holds, is one of them.

import { parseBuiltin } from './builtinAddress.ts';
import { normalizeTitle, splitLink, titleOfName } from '../formats/wikiLinks.ts';

export interface HiddenTitles {
  salt: string;
  hashes: readonly string[];
}

/** A short hash (FNV-1a) of some text. */
export function shortHash(text: string, salt = ''): string {
  let hash = 0x811c9dc5;
  for (const char of salt + text) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The hash of the name a title gives, wherever it says the document is. */
export const titleHash = (title: string, salt: string): string => shortHash(normalizeTitle(splitLink(title).name), salt);

/** The hashes a document's name answers to: with its extension and without, as titles do (`findByTitle`). */
export const nameHashes = (name: string, salt: string): string[] => [...new Set([titleOfName(name), name])].map((n) => shortHash(normalizeTitle(n), salt));

/**
 * The hash of where a title says its document is, folder and name: null for one that names no folder. `from`: the folders of the document it is
 * written in.
 */
export function placeHash(title: string, salt: string, from: readonly string[] = []): string | null {
  const { name, folders, exact } = splitLink(title, from);
  return folders.length || exact ? shortHash([...(exact ? [''] : []), ...folders, name].map(normalizeTitle).join('/'), salt) : null;
}

/** The hashes a document at this vault path answers to when a title names its folder too, as `findByTitle` finds it: by its whole path, or the end of it. */
export function placeHashes(path: string, salt: string): string[] {
  const folders = path.split('/').map(normalizeTitle);
  const name = path.split('/').pop()!;
  folders.pop();
  const places = [['', ...folders], ...folders.map((_, i) => folders.slice(i))];
  return [...new Set([titleOfName(name), name])].flatMap((n) => places.map((place) => shortHash([...place, normalizeTitle(n)].join('/'), salt)));
}

/** Whether any of these lines is the name of a hidden document. Cells drawn as one line of text are looked at one by one. */
export function namesHidden(lines: readonly string[], { salt, hashes }: HiddenTitles): boolean {
  const wanted = new Set(hashes);
  return wanted.size > 0 && lines.some((line) => line.split(/[\n\t]| {3,}/).some((cell) => !!cell.trim() && wanted.has(shortHash(normalizeTitle(cell), salt))));
}

/**
 * Whether a block of a document that is only being sent stays as it is, before its source is read: a folder's list does unless a line it
 * holds is the name of an encrypted document (it may merely be out of date), and a count unless it is of one.
 */
export function staysWhenSent(source: string, held: () => readonly string[], sending: HiddenTitles | undefined): boolean {
  const block = sending && parseBuiltin(source);
  if (!block) return false;
  return block.kind === 'count' ? !sending.hashes.includes(titleHash(block.target, sending.salt)) : !namesHidden(held(), sending);
}
