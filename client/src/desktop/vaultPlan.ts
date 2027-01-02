// Deciding what a sync does, as pure functions: no disk, no network, nothing to mock.
//
// The vault (a folder on this computer) mirrors the account's documents. The rule is that the local file wins:
// whatever the person did to the folder is what the account becomes (but for text changed on both sides: the driver keeps both, see
// `keepBoth` in vaultSync.ts). Nothing is lost by that, because the account
// keeps every version (a replaced document's old bytes are kept as a version first, a deleted one goes to the
// trash for 30 days), so a mistake can be undone from the cloud side.
//
// A sync is two steps so the slow part (hashing files) is only done where it can change the answer:
//   1. `needsHash` names the files whose content has to be compared;
//   2. `planVault` takes their hashes and returns the actions.

/** A file in the vault, as the disk reports it. */
export interface LocalFile {
  /** Relative to the vault, `/` between names. */
  path: string;
  size: number;
  mtimeMs: number;
}

/** A changed file, as the last sync saw it, timed by this computer's clock and only over the time between syncs that followed each other. */
export interface Watched {
  hash: string;
  /** The file's size; missing from one an older page looked at. */
  size?: number;
  mtimeMs: number;
  /** When that sync looked. */
  at: number;
  /** For how long (ms) the file had been just so. */
  quiet: number;
  /** For how long (ms) it had been waited for; missing when it wasn't. */
  waited?: number;
  /** What the account's version of `updatedAt` is as a file, once that was found out: a file that waits is looked at often, its document read once. */
  theirs?: { updatedAt: number; hash: string };
}

/** What the last sync left behind about one document: the link between a file and its cloud document. */
export interface ManifestEntry {
  /** The cloud document's id. Files are followed by this, not by their path, so a rename is not a delete and a create. */
  id: string;
  path: string;
  /** SHA-256 (hex) of the file as the sync last wrote or read it. */
  hash: string;
  size: number;
  mtimeMs: number;
  /** The cloud document's `updatedAt` at the last sync. */
  cloudUpdatedAt: number;
  /** The file has been given the account's creation date (`VaultDisk.setTimes`). Missing for a file linked before files were dated, or by a shell that can't date them: the next sync does it. */
  dated?: boolean;
  /** The document's own name, when the vault doesn't know it and the file is called that plus ".txt" (vaultMapped.ts). */
  name?: string;
  /** What the last syncs saw of its file, when that and the document have both changed (`beingWritten` in vaultSync.ts). */
  watched?: Watched;
}

/** A document in the account, placed where it would be in the vault (see `cloudPaths`). */
export interface CloudFile {
  id: string;
  path: string;
  updatedAt: number;
  /** When the document was made in the account, which its file is dated with. */
  createdAt?: number;
}

export interface PlanInput {
  local: readonly LocalFile[];
  manifest: readonly ManifestEntry[];
  cloud: readonly CloudFile[];
  /** Hex SHA-256 of files, for the paths `needsHash` asked for. */
  hashes: ReadonlyMap<string, string>;
  /** The person confirmed that many deleted files are meant (see `VaultPlan.blocked`). */
  allowMassDelete?: boolean;
}

export type VaultAction =
  /** Cloud to disk: a new document, or one changed in the account while the file was not. */
  | { kind: 'download'; id: string; path: string }
  /**
   * Disk to an existing cloud document. `keepCloudVersion`: the account changed it too, so its bytes are kept as a version first.
   * `unlinked`: the file was there before the vault was linked to the document (matched by path), so the driver first compares
   * it with the account's copy and only links them when they are the same.
   */
  | { kind: 'upload'; id: string; path: string; keepCloudVersion: boolean; unlinked?: boolean }
  /** A file with no cloud document: make one. */
  /** `of`: the document it was, deleted in the account: a page from elsewhere is one in the new one too (docs/html-pages.md §1). */
  | { kind: 'create'; path: string; of?: string }
  /** The file was moved or renamed in the vault: do the same to the cloud document. */
  | { kind: 'renameCloud'; id: string; from: string; to: string }
  /** The document was moved or renamed in the account and the file was not changed: follow it. */
  | { kind: 'moveLocal'; id: string; from: string; to: string }
  /** Deleted in the account, and the file was not changed: delete it here too. */
  | { kind: 'deleteLocal'; id: string; path: string }
  /** Deleted in the vault: move the cloud document to the account's trash. */
  | { kind: 'deleteCloud'; id: string; path: string }
  /** The file of a mapped document (`ManifestEntry.name`) is gone, which may be an older page's doing: the document stays, out of the folder (vaultMapped.ts). */
  | { kind: 'leave'; id: string; path: string }
  /** Gone from both: drop the link. */
  | { kind: 'forget'; id: string }
  /** The folder was removed from the vault and holds nothing in the account: remove it there too (see `vanishedFolders`). */
  | { kind: 'removeFolder'; id: string; path: string }
  /** A folder made in the vault that the account does not have, or one the account has that the vault does not: make it on that side (see `mirrorFolders`). */
  | { kind: 'makeFolder'; path: string; where: 'cloud' | 'local' }
  /** A folder removed from the account: remove it from the vault too, if nothing is left in it. */
  | { kind: 'removeLocalFolder'; path: string }
  /** A folder moved or renamed in the vault: do the same to the account's, whole, so it stays the same folder (see `folderMoves`). */
  | { kind: 'moveFolder'; from: string; to: string };

export interface VaultPlan {
  actions: VaultAction[];
  /**
   * Set when the plan would delete so much that it is more likely an accident than a decision. No deletes are in `actions`.
   * `mass-delete`: most files are missing from the folder (a drive that is not mounted, an emptied folder); `count` documents
   * would go to the trash. `mass-delete-here`: most documents are gone from the other side (storage that was cleared, a
   * memory that is not this side's); `count` files would be deleted from the folder.
   */
  blocked?: { reason: 'mass-delete' | 'mass-delete-here'; count: number };
}

/** This many deletes on one side, and at least half of all that are linked, is treated as an accident rather than a clean-up. */
export const MASS_DELETE_MIN = 10;

/** A link's `cloudUpdatedAt` that no document has: the plan takes the document for changed, and keeps its text as a version before a file replaces it. */
export const KEEP_VERSION = -1;

export const unchanged = (file: LocalFile, entry: ManifestEntry): boolean => file.size === entry.size && file.mtimeMs === entry.mtimeMs;

/**
 * The files whose bytes must be hashed before planning: linked files whose size or time moved (a touch is not an
 * edit), and unlinked files the same size as a vanished linked one (it may be that file, renamed).
 */
export function needsHash(local: readonly LocalFile[], manifest: readonly ManifestEntry[]): string[] {
  const byPath = new Map(local.map((f) => [f.path, f]));
  const linked = new Set(manifest.map((m) => m.path));
  const need: string[] = [];
  const goneSizes = new Set<number>();
  for (const entry of manifest) {
    const file = byPath.get(entry.path);
    if (!file) goneSizes.add(entry.size);
    else if (!unchanged(file, entry)) need.push(entry.path);
  }
  for (const file of local) if (!linked.has(file.path) && goneSizes.has(file.size)) need.push(file.path);
  return need;
}

/** More files to hash, if they can be read: those that may be a linked file which made way for another, or one renamed in case only and changed. */
export function mayBeRenamed(local: readonly LocalFile[], manifest: readonly ManifestEntry[]): string[] {
  const byPath = new Map(local.map((f) => [f.path, f]));
  const linked = new Set(manifest.map((m) => m.path));
  const displaced = manifest.filter((m) => !byPath.has(m.path) || !unchanged(byPath.get(m.path)!, m));
  const sizes = new Set(displaced.map((m) => m.size));
  const places = new Set(displaced.map((m) => pathKey(m.path)));
  return local.filter((f) => !linked.has(f.path) && (sizes.has(f.size) || places.has(pathKey(f.path)))).map((f) => f.path);
}

/**
 * Where linked files are now that were renamed on disk, by document: a file with the same bytes that no document is linked to, or one at the
 * place of another document whose own file was renamed too (`notes.txt` to `old notes.txt`, then `plan.txt` to `notes.txt`; or two that swapped
 * names). A file that only took another's place, whose own is nowhere, is a change to that one: that is how many programs save.
 */
function findRenamed(local: readonly LocalFile[], manifest: readonly ManifestEntry[], hashes: ReadonlyMap<string, string>): Map<string, string> {
  const byPath = new Map(local.map((f) => [f.path, f]));
  const isAt = (entry: ManifestEntry) => {
    const file = byPath.get(entry.path);
    return !!file && (unchanged(file, entry) || hashes.get(entry.path) === entry.hash);
  };
  const holders = new Map<string, ManifestEntry[]>();
  for (const entry of manifest) holders.set(entry.path, [...(holders.get(entry.path) ?? []), entry]);
  const away = manifest.filter((e) => !isAt(e));
  const intact = new Set(manifest.filter(isAt).map((e) => e.path));
  const byHash = new Map<string, LocalFile[]>();
  for (const file of local) {
    const hash = hashes.get(file.path);
    // (An empty file at another document's place says nothing about whose it is.)
    if (hash !== undefined && !intact.has(file.path) && (file.size > 0 || !holders.has(file.path))) byHash.set(hash, [...(byHash.get(hash) ?? []), file]);
  }
  const found = new Map<string, string>();
  const taken = new Set<string>();
  const give = (entry: ManifestEntry, file: LocalFile | undefined) => {
    if (!file || taken.has(file.path)) return;
    taken.add(file.path);
    found.set(entry.id, file.path);
  };
  const matches = (entry: ManifestEntry) => (byHash.get(entry.hash) ?? []).filter((f) => !taken.has(f.path) && f.path !== entry.path);
  for (const entry of away) give(entry, matches(entry).find((f) => pathKey(f.path) === pathKey(entry.path)));
  for (const entry of away) {
    if (found.has(entry.id)) continue;
    // Several files with the same bytes (a font copied into each of several folders, all moved at once): the one whose path ends
    // the most like the old one's (the same name, in a folder of the same name...) is that file, if only one does.
    const all = matches(entry);
    give(entry, all.length > 1 ? closest(entry.path, all) : all[0]);
  }
  // A place is given up only by a document found elsewhere, and only to a file found to be another's.
  for (let again = true; again; ) {
    again = false;
    for (const [id, path] of found) {
      const own = away.find((e) => e.id === id)!;
      const givenUp = (holders.get(path) ?? []).every((e) => found.has(e.id));
      const madeWay = !byPath.has(own.path) || intact.has(own.path) || taken.has(own.path);
      if (givenUp && madeWay) continue;
      found.delete(id);
      taken.delete(path);
      again = true;
    }
  }
  return found;
}

/** How many names, from the end, two paths share: `a/x/f.md` and `b/x/f.md` share 2. */
function sharedTail(a: string, b: string): number {
  const x = a.split('/');
  const y = b.split('/');
  let n = 0;
  while (n < x.length && n < y.length && x[x.length - 1 - n] === y[y.length - 1 - n]) n++;
  return n;
}

/** The one file whose path ends most like `path`'s, by at least its name; none when two tie. */
function closest(path: string, files: readonly LocalFile[]): LocalFile | undefined {
  const scored = files.map((f) => ({ f, n: sharedTail(path, f.path) })).sort((a, b) => b.n - a.n);
  return scored[0].n > 0 && scored[0].n !== scored[1]?.n ? scored[0].f : undefined;
}

export function planVault(input: PlanInput): VaultPlan {
  const { local, manifest, cloud, hashes, allowMassDelete } = input;
  const localByPath = new Map(local.map((f) => [f.path, f]));
  const cloudById = new Map(cloud.map((c) => [c.id, c]));
  const linkedPaths = new Set(manifest.map((m) => m.path));

  const actions: VaultAction[] = [];
  const deletes: VaultAction[] = [];

  // Files with no link: candidates for a rename of a vanished linked file (same bytes), else new documents.
  const untracked = local.filter((f) => !linkedPaths.has(f.path));
  const renamedTo = findRenamed(local, manifest, hashes); // manifest id -> new path
  const taken = new Set(renamedTo.values());
  // Renamed in case only, and changed as well; or deleted and another made there, so what it said is kept. Not a file at another document's place: that is that one's.
  const places = new Set(cloud.map((c) => c.path));
  const changedToo = new Set<string>();
  for (const entry of manifest) {
    if (localByPath.has(entry.path) || renamedTo.has(entry.id)) continue;
    const same = untracked.find((f) => !taken.has(f.path) && pathKey(f.path) === pathKey(entry.path));
    if (!same || (places.has(same.path) && cloudById.get(entry.id)?.path !== same.path)) continue;
    taken.add(same.path);
    renamedTo.set(entry.id, same.path);
    changedToo.add(entry.id);
  }
  const linkedHashes = new Set(manifest.map((m) => m.hash));

  for (const entry of manifest) {
    const file = renamedTo.has(entry.id) ? undefined : localByPath.get(entry.path);
    const remote = cloudById.get(entry.id);
    const cloudChanged = remote !== undefined && remote.updatedAt !== entry.cloudUpdatedAt;

    if (file) {
      const edited = !unchanged(file, entry) && hashes.get(entry.path) !== entry.hash;
      if (edited) {
        if (remote) {
          // Renamed or moved in the account, and the file at its old place changed: another computer that shares the folder may have followed
          // the rename, and written another document there. So what this document had is kept then too, and when the file is just what another
          // document's was.
          actions.push({ kind: 'upload', id: entry.id, path: entry.path, keepCloudVersion: cloudChanged || remote.path !== entry.path || linkedHashes.has(hashes.get(entry.path) ?? '') });
          if (remote.path !== entry.path) actions.push({ kind: 'moveLocal', id: entry.id, from: entry.path, to: remote.path });
        } else {
          // Deleted in the account but edited here: the edit is kept, as a new document.
          actions.push({ kind: 'create', path: entry.path, of: entry.id }, { kind: 'forget', id: entry.id });
        }
      } else if (!remote) {
        deletes.push({ kind: 'deleteLocal', id: entry.id, path: entry.path });
      } else if (remote.path !== entry.path) {
        actions.push({ kind: 'moveLocal', id: entry.id, from: entry.path, to: remote.path });
        if (cloudChanged) actions.push({ kind: 'download', id: entry.id, path: remote.path });
      } else if (cloudChanged) {
        actions.push({ kind: 'download', id: entry.id, path: entry.path });
      }
      continue;
    }

    // The file is gone from where it was.
    const moved = renamedTo.get(entry.id);
    if (moved !== undefined) {
      if (remote && remote.path !== entry.path && localByPath.has(entry.path)) {
        // Another file has its old place, and it was renamed in the account too: it goes where the account has it.
        if (remote.path !== moved) actions.push({ kind: 'moveLocal', id: entry.id, from: moved, to: remote.path });
        else actions.push({ kind: 'renameCloud', id: entry.id, from: entry.path, to: moved });
        if (cloudChanged) actions.push({ kind: 'download', id: entry.id, path: remote.path });
      } else if (remote) {
        actions.push({ kind: 'renameCloud', id: entry.id, from: entry.path, to: moved });
        if (changedToo.has(entry.id)) actions.push({ kind: 'upload', id: entry.id, path: moved, keepCloudVersion: true });
      }
      else actions.push({ kind: 'create', path: moved, of: entry.id }, { kind: 'forget', id: entry.id });
    } else if (remote && (remote.path !== entry.path || (cloudChanged && entry.name === undefined))) {
      // Renamed, moved or changed in the account since: another computer that shares the folder may have moved the file, and moved it again,
      // and a document is not deleted with text in it that was never here. So it is written at its place.
      actions.push({ kind: 'download', id: entry.id, path: remote.path });
    } else if (remote && entry.name !== undefined) actions.push({ kind: 'leave', id: entry.id, path: entry.path });
    else if (remote) deletes.push({ kind: 'deleteCloud', id: entry.id, path: entry.path });
    else actions.push({ kind: 'forget', id: entry.id });
  }

  // Documents in the account that the vault has never seen.
  const linkedIds = new Set(manifest.map((m) => m.id));
  for (const remote of cloud) {
    if (linkedIds.has(remote.id)) continue;
    // Another document's file was renamed to this name here, as this one was made: it is placed once the account has both, beside that one.
    if (taken.has(remote.path)) continue;
    if (localByPath.has(remote.path) && !linkedPaths.has(remote.path)) {
      // A file is already there (a vault that was filled before it was linked): the local file wins.
      actions.push({ kind: 'upload', id: remote.id, path: remote.path, keepCloudVersion: true, unlinked: true });
      taken.add(remote.path);
    } else {
      actions.push({ kind: 'download', id: remote.id, path: remote.path });
    }
  }

  for (const file of untracked) if (!taken.has(file.path)) actions.push({ kind: 'create', path: file.path });

  const missing = deletes.filter((a) => a.kind === 'deleteCloud').length;
  const here = deletes.length - missing;
  const many = (count: number) => count >= MASS_DELETE_MIN && count * 2 >= manifest.length;
  // Probably a drive that is not mounted, a folder emptied by accident or a memory that is not this side's. The deletes
  // still happen, but only once the person confirms (the driver asks, then plans again with `allowMassDelete`).
  if (!allowMassDelete && many(missing)) return { actions, blocked: { reason: 'mass-delete', count: missing } };
  if (!allowMassDelete && many(here)) return { actions, blocked: { reason: 'mass-delete-here', count: here } };
  return { actions: [...actions, ...deletes] };
}

type Move = Extract<VaultAction, { kind: 'moveLocal' }>;

/**
 * The actions in an order that has each place free by the time a file is to go there: a file moves out before another moves in, and what is
 * downloaded comes after the moves; what was deleted goes first of all. Moves in a ring (two documents that swapped names) can't be ordered: they are in `rings`, to be done as one.
 * `key` is what makes two paths one place.
 */
export function orderMoves(actions: readonly VaultAction[], key: (path: string) => string): { first: VaultAction[]; rings: Move[][]; then: VaultAction[] } {
  let moves = actions.filter((a): a is Move => a.kind === 'moveLocal');
  const ordered: Move[] = [];
  const rings: Move[][] = [];
  while (moves.length) {
    const from = new Map(moves.map((m) => [key(m.from), m]));
    const next = (m: Move) => (from.get(key(m.to)) === m ? undefined : from.get(key(m.to))); // (one that changes only its case is in nobody's way)
    const free = moves.filter((m) => !next(m));
    if (free.length) {
      ordered.push(...free);
      moves = moves.filter((m) => !free.includes(m));
      continue;
    }
    // Every one waits for another: following them from any leads into a ring.
    const seen: Move[] = [];
    let at = moves[0]!;
    while (!seen.includes(at)) {
      seen.push(at);
      at = next(at)!;
    }
    const ring = seen.slice(seen.indexOf(at));
    rings.push(ring);
    moves = moves.filter((m) => !ring.includes(m));
  }
  // A move that waited for one in a ring only has the ring before it.
  const late = (a: VaultAction) => a.kind === 'download' || a.kind === 'deleteCloud';
  const gone = actions.filter((a) => a.kind === 'deleteLocal');
  return { first: [...gone, ...actions.filter((a) => a.kind !== 'moveLocal' && a.kind !== 'deleteLocal' && !late(a))], rings, then: [...ordered, ...actions.filter(late)] };
}

// ---- Where documents go in the vault ----

export interface CloudDoc {
  id: string;
  name: string;
  folderId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CloudFolder {
  id: string;
  name: string;
  parentId?: string | null;
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** One name that every file system accepts: no separators or reserved characters, no leading dot, no trailing dot or space. */
export function safeName(name: string): string {
  let clean = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').replace(/^\.+/, '_');
  if (!clean || RESERVED.test(clean)) clean = `_${clean}`;
  if (clean.length <= 200) return clean;
  const extension = /\.[^. ]{1,20}$/.exec(clean)?.[0] ?? ''; // (without it, the file would be none of the vault's, and its document taken for deleted)
  return cutName(clean, 200 - extension.length) + extension;
}

/** The start of a name, at most `length` long: never half of a character written in two parts, nor ending in a space or a dot. */
export const cutName = (name: string, length: number): string => name.slice(0, Math.max(length, 1)).replace(/[\ud800-\udbff]$/, '').replace(/[. ]+$/, '');

/** Turns a folder id into the names of the folders it is in and its own, as the vault spells them (outermost first). */
function folderNames(folders: readonly CloudFolder[]): (id: string | null | undefined) => string[] {
  const folderById = new Map(folders.map((f) => [f.id, f]));
  return (id) => {
    const names: string[] = [];
    const seen = new Set<string>();
    for (let at = id ? folderById.get(id) : undefined; at && !seen.has(at.id); at = at.parentId ? folderById.get(at.parentId) : undefined) {
      seen.add(at.id);
      names.unshift(safeName(at.name));
    }
    return names;
  };
}

/** Each of the account's folders by its path in the vault. */
export function folderPaths(folders: readonly CloudFolder[]): Map<string, string> {
  const names = folderNames(folders);
  return new Map(folders.map((f) => [f.id, names(f.id).join('/')]));
}

/** What makes two paths one place: most disks ignore case, and which way an accent is written. */
export const pathKey = (path: string): string => path.normalize('NFC').toLowerCase();

/**
 * Where each document lives in the vault: its folders' names, then its own. Two that would share a path (the
 * account allows it; most disks, case-insensitive ones included, do not) keep the older one's name and the
 * other gets " (2)", " (3)"... before its extension, so a document keeps the same path from one sync to the next.
 */
export function cloudPaths(docs: readonly CloudDoc[], folders: readonly CloudFolder[]): CloudFile[] {
  const folderPath = folderNames(folders);

  const used = new Set<string>();
  const out: CloudFile[] = [];
  for (const doc of [...docs].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
    const dir = folderPath(doc.folderId);
    const name = safeName(doc.name);
    const dot = name.lastIndexOf('.');
    const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let candidate = [...dir, name].join('/');
    for (let n = 2; used.has(pathKey(candidate)); n++) candidate = [...dir, `${stem} (${n})${extension}`].join('/');
    used.add(pathKey(candidate));
    // No creation time is 0 (documents saved in this browser keep none): the file is not dated from it.
    out.push({ id: doc.id, path: candidate, updatedAt: doc.updatedAt, ...(doc.createdAt > 0 ? { createdAt: doc.createdAt } : {}) });
  }
  return out;
}

// ---- Folders removed from the vault ----

/** Every folder that holds one of these files, at any depth: `a/b/c.md` is in `a` and `a/b`. */
export function foldersOf(paths: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const path of paths) for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) out.add(path.slice(0, at));
  return out;
}

/**
 * The account's folders to remove because they were removed from the vault (deleted, or renamed: the files went to a
 * folder of the new name). A folder goes when it held files in the vault at the last sync (`before`), holds none now
 * (`now`), and, once this sync's moves are done, holds no document and no folder that stays: so nothing in the account is
 * lost with it, a document the vault does not keep included. Returned with their vault paths, the deepest first.
 *
 * The scan sees files, not folders, so a folder left on disk with nothing in it is taken for removed too. A folder made in
 * the account, or emptied there, is never in `before`: the vault only writes folders that hold a file.
 */
export function vanishedFolders(before: Iterable<string>, now: ReadonlySet<string>, docs: readonly CloudDoc[], folders: readonly CloudFolder[]): { id: string; path: string }[] {
  const gone = new Set([...before].filter((path) => !now.has(path)));
  if (!gone.size) return [];
  const pathOf = folderPaths(folders);
  const holdsDocs = new Set(docs.map((d) => d.folderId).filter((id): id is string => !!id));
  const children = new Map<string, CloudFolder[]>();
  for (const f of folders) if (f.parentId) children.set(f.parentId, [...(children.get(f.parentId) ?? []), f]);

  const removable = new Map<string, boolean>();
  const canRemove = (folder: CloudFolder): boolean => {
    let answer = removable.get(folder.id);
    if (answer === undefined) {
      removable.set(folder.id, false); // a loop of parents keeps its folders
      answer = gone.has(pathOf.get(folder.id)!) && !holdsDocs.has(folder.id) && (children.get(folder.id) ?? []).every(canRemove);
      removable.set(folder.id, answer);
    }
    return answer;
  };
  return folders
    .filter(canRemove)
    .map((f) => ({ id: f.id, path: pathOf.get(f.id)! }))
    .sort((a, b) => b.path.split('/').length - a.path.split('/').length);
}

// ---- Folders moved in the vault ----

/**
 * The account's folders to move or rename, whole, because the vault's were: a folder that is gone from the vault (`onDisk`),
 * whose files all turned up again under one new folder at the same places inside it (`renames`, the plan's `renameCloud`s).
 * Moving the folder itself keeps it the same folder in the account (its id, and so its shares and links) and moves what is in it
 * at once, where moving each document would make a new folder and remove the old one once emptied.
 *
 * Only a folder the account has, to a place it has no folder at yet, spelled the same on both sides (`safeName`). One whose files
 * went to several places, or were renamed on the way, is not moved: its documents are, one by one. The topmost of nested moves
 * only, since its folders go with it.
 */
export function folderMoves(renames: readonly { from: string; to: string }[], accountFolders: ReadonlySet<string>, onDisk: ReadonlySet<string>): { from: string; to: string }[] {
  // Old folder -> new folder, from each rename. The names the two paths end with (the file's at least) are inside the folder that
  // moved, or end with its own name if it kept it (`a/F/x.md` to `a/new/F/x.md`): each of those levels is a candidate, and only one
  // that is gone from the vault and new to it is taken below.
  const candidates = new Map<string, [string, string]>();
  for (const { from, to } of renames) {
    const x = from.split('/');
    const y = to.split('/');
    const tail = Math.min(sharedTail(from, to), x.length - 1, y.length - 1);
    for (let k = 1; k <= tail; k++) {
      const pair: [string, string] = [x.slice(0, x.length - k).join('/'), y.slice(0, y.length - k).join('/')];
      candidates.set(pair.join('\n'), pair);
    }
  }
  const inside = (path: string, dir: string) => path.startsWith(`${dir}/`);
  const spelledAlike = (path: string) => path.split('/').every((name) => safeName(name) === name);
  const claimed = new Set<string>();
  const moves: { from: string; to: string }[] = [];
  for (const [from, to] of [...candidates.values()].sort(([a], [b]) => a.split('/').length - b.split('/').length || a.localeCompare(b))) {
    if (moves.some((m) => from === m.from || inside(from, m.from))) continue;
    if (!accountFolders.has(from) || onDisk.has(from) || !onDisk.has(to) || accountFolders.has(to) || claimed.has(to) || inside(to, from) || !spelledAlike(to)) continue;
    // Everything that left it went to the same place inside the new one.
    if (!renames.every((r) => !inside(r.from, from) || r.to === to + r.from.slice(from.length))) continue;
    claimed.add(to);
    moves.push({ from, to });
  }
  return moves;
}
