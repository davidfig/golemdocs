// The links given with each document, for the person to open it with (docs/mcp-server.md, Links).

import { folderPaths, makeWebLink, pathKey, safeName, sourceFromFile, type PlacedFolder } from './appFormats.js';

/** Whether a document and a folder of these names, in the same place, would be one path in the vault, which most disks can't hold. */
export const samePath = (a: string, b: string): boolean => pathKey(safeName(a)) === pathKey(safeName(b));

/** Whether the desktop app keeps a document of this name in the vault as a file of that name: `vaultKeeps` in the client, without the converters it brings along. */
export function inVault(name: string): boolean {
  const kind = sourceFromFile(name, new ArrayBuffer(0))?.kind;
  return kind !== undefined && kind !== 'wdoc';
}

export interface Placed {
  id: string;
  name: string;
  folderId: string | null;
  createdAt: number;
}

/** A document newer than this has no app link: until the Mac has synced, the file at its place may be another document's. */
const NEW_MS = 10 * 60_000;

/** The names a file could have been numbered from, as the vault does it for two of one name (`cloudPaths`): "Plan (2) (3).md" from "Plan (2).md" and "Plan.md". */
function* numberedFrom(name: string): Generator<string> {
  const dot = name.lastIndexOf('.');
  let stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  for (let at; (at = / \(\d+\)$/.exec(stem)); ) yield (stem = stem.slice(0, at.index)) + extension;
}

/**
 * The file each document is in the vault, by its id, for those that a path names for certain. `docs` and `folders` are everything the vault
 * could hold (all but what is encrypted). Left out are new documents, those not in the vault under their own name, and those whose place
 * another has a claim to: which of them has it changes when one is deleted or renamed, and a link would then open the other.
 */
export function vaultFiles(docs: readonly Placed[], folders: readonly PlacedFolder[], now = Date.now()): Map<string, string> {
  const dirs = folderPaths(folders);
  const places = docs.map((doc) => {
    const dir = dirs.get(doc.folderId ?? '');
    const at = (name: string) => (dir ? `${dir}/${name}` : name);
    const name = safeName(doc.name);
    return { doc, at, name, kept: inVault(doc.name) };
  });
  const claims = new Map<string, number>();
  const claim = (path: string) => claims.set(pathKey(path), (claims.get(pathKey(path)) ?? 0) + 1);
  for (const { at, name, kept } of places) {
    claim(at(name));
    // One whose name the vault doesn't know is there with ".txt" after it, if it is text (vaultMapped.ts in the client).
    if (!kept) claim(at(`${name}.txt`));
  }
  const shared = (path: string) => (claims.get(pathKey(path)) ?? 0) > 1;
  const files = new Map<string, string>();
  for (const { doc, at, name, kept } of places) {
    const path = at(name);
    if (!kept || now - doc.createdAt < NEW_MS || shared(path) || [...numberedFrom(name)].some((from) => shared(at(from)))) continue;
    // A link can't hold half of a character, should a name have one; `~/` would be read as the home folder.
    if (!/\p{Cs}/u.test(path) && !path.startsWith('~/')) files.set(doc.id, path);
  }
  return files;
}

/** The web app's own address for a document, by its id: always that document, in any browser. */
export const browserLink = (origin: string, id: string): string => `any browser: ${origin}/?doc=cloud:${id}`;

/**
 * The lines with a document's links: the browser's, and the Open page's, which hands it to the Mac app, when `file` gives its place in the
 * vault. No vault is named: the server doesn't know what the person's is called, and the app takes that for its own. Failing to work out the
 * second only leaves it out.
 */
export function links(origin: string, id: string, file: () => string | undefined): string {
  let app = '';
  try {
    const path = file();
    if (path !== undefined) app = `\n  Mac app: ${makeWebLink(origin, { file: path })}`;
  } catch (error) {
    console.error('making a link failed:', error instanceof Error ? error.name : 'unknown error');
  }
  return `  ${browserLink(origin, id)}${app}`;
}
