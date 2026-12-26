// Another computer that shares the folder may have synced first: it has followed a rename made in the app, so a file here is at its document's
// new place already, and the old place may hold another document by now. This computer's links still say what was where before. Taken at
// their word, one document's text would go into another, and a document whose file is "gone" to the trash. So before the plan
// (vaultPlan.ts), each document that was renamed or moved in the account is linked to its file at its new place, if that is plainly its own.

import { KEEP_VERSION, pathKey, unchanged, type CloudFile, type LocalFile, type ManifestEntry } from './vaultPlan.ts';

/** How many documents new to this computer, or changed since its last sync, are read to find whose a file is. */
export const MOST_NEW = 200;

export interface FollowInput {
  entries: readonly ManifestEntry[];
  /** The documents in the vault, at their places. */
  cloud: readonly CloudFile[];
  local: readonly LocalFile[];
  /** The hash of the file at a path; null if it can't be read, and then it is nobody's. */
  hashAt(path: string): Promise<string | null>;
  /** The hash of the file the account would write for a document that changed there, or is new; null if that can't be told now. */
  accountHash(id: string): Promise<string | null>;
  /** The hash of a file as the account would write it back: Markdown that says the same with other bullets or line ends is the same document's. */
  writtenHash(path: string): Promise<string | null>;
}

export interface Followed {
  /** The links, with those of documents another computer has moved put right. A document that lost its link to another is new to the plan. */
  entries: ManifestEntry[];
  /**
   * Files to remove, and whose they were: what this computer had of a document whose file, as the account has it, another computer has written at its new place.
   * Nobody changed them since, so they are what a move would have taken away; left there, each would be taken for a new document.
   */
  stale: { path: string; id: string }[];
}

/**
 * The links, with what documents say now where another computer that shares the folder has saved their files' changes already: their files here
 * and their text in the account both changed since this one synced, and a file has just that text. Where it is their own, nothing is left to do
 * for them; where it is another, their file was renamed after that (the plan finds it by what it says). Gone by what they said before, files
 * that swapped names would be taken for renamed once more, by each computer in turn, without end.
 */
export async function followChanges({ entries, cloud, local, hashAt, accountHash, writtenHash }: FollowInput): Promise<ManifestEntry[]> {
  const files = new Map(local.map((f) => [f.path, f]));
  const docs = new Map(cloud.map((c) => [c.id, c]));
  const linked = new Map(entries.map((e) => [e.path, e]));
  const changed = local.filter((f) => !linked.has(f.path) || !unchanged(f, linked.get(f.path)!));
  const known = new Set(entries.map((e) => e.hash));
  const out: ManifestEntry[] = [];
  for (const entry of entries) {
    const doc = docs.get(entry.id);
    const file = files.get(entry.path);
    out.push(entry);
    if (!doc || !file || doc.path !== entry.path || unchanged(file, entry)) continue;
    const here = await hashAt(file.path);
    if (here === null || here === entry.hash) continue;
    // One that says what another's did may have changed places with it, but not if both say the same, only written differently.
    const saved = doc.updatedAt !== entry.cloudUpdatedAt;
    if (!saved && !known.has(here)) continue;
    const theirs = await accountHash(doc.id);
    if (theirs === null) continue;
    if (theirs === here || theirs === (await writtenHash(file.path))) {
      out[out.length - 1] = { ...entry, hash: here, size: file.size, mtimeMs: file.mtimeMs, cloudUpdatedAt: doc.updatedAt };
      continue;
    }
    if (saved) for (const other of changed) {
      const hash = await hashAt(other.path);
      if (hash === null || (hash !== theirs && (await writtenHash(other.path)) !== theirs)) continue;
      out[out.length - 1] = { ...entry, hash, size: -1, cloudUpdatedAt: KEEP_VERSION };
      break;
    }
  }
  return out;
}

export async function followMoves({ entries, cloud, local, hashAt, accountHash, writtenHash }: FollowInput): Promise<Followed> {
  const files = new Map(local.map((f) => [f.path, f]));
  const place = new Map(cloud.map((c) => [c.id, c.path]));
  const before = new Map(entries.map((e) => [e.id, e]));
  const links = new Map(before);
  /** Which document is linked to each path. */
  const holders = new Map(entries.map((e) => [e.path, e.id]));
  /** The documents whose files are not here as this computer spells them, by `pathKey`. */
  const respelled = new Map(entries.filter((e) => !files.has(e.path)).map((e) => [pathKey(e.path), e.id]));
  /** Places given to their document here. */
  const claimed = new Set<string>();
  const stale = new Map<string, string>(); // by path, the document it was of

  const hashOf = async (path: string, entry?: ManifestEntry): Promise<string | null> => (entry?.path === path && unchanged(files.get(path)!, entry) ? entry.hash : hashAt(path));

  /** The file at a document's place, if it isn't linked to it: whose link it has, if any. */
  async function openPlace(doc: CloudFile): Promise<{ own?: ManifestEntry; holder?: ManifestEntry; hash: string } | null> {
    if (!files.has(doc.path) || claimed.has(doc.path) || links.get(doc.id)?.path === doc.path) return null;
    const own = before.get(doc.id);
    const holderId = holders.get(doc.path);
    const holder = holderId === undefined ? undefined : links.get(holderId);
    // With no link on either side, the plan compares the two. A file that is as its document left it is still that document's.
    if (!own && !holder) return null;
    const hash = await hashOf(doc.path, holder);
    if (hash === null) return null;
    if (holder && (holder.hash === hash || place.get(holder.id) === doc.path)) return null;
    return { own, holder, hash };
  }

  function claim(doc: CloudFile, holder: ManifestEntry | undefined, link: ManifestEntry): void {
    if (holder) links.delete(holder.id);
    if (holders.get(before.get(doc.id)?.path ?? '') === doc.id) holders.delete(before.get(doc.id)!.path);
    links.set(doc.id, link);
    holders.set(doc.path, doc.id);
    claimed.add(doc.path);
  }

  /** Whether the file at `path` is what the account has for a document. */
  async function isTheirs(doc: CloudFile, own: ManifestEntry | undefined, path: string, hash: string): Promise<boolean> {
    if (own?.cloudUpdatedAt === doc.updatedAt && own.hash === hash) return true;
    const theirs = await accountHash(doc.id);
    return theirs !== null && (theirs === hash || theirs === (await writtenHash(path)));
  }

  /** Whether the file a document is linked to is gone, or another's by now. */
  const leftBehind = (own: ManifestEntry): boolean => !files.has(own.path) || claimed.has(own.path);

  const untouched = async (own: ManifestEntry): Promise<boolean> => files.has(own.path) && (await hashOf(own.path, own)) === own.hash;

  /** Whether a file is nobody's: no document is linked to it, nor (but for `but`) to one that is gone and differs from it only in case, as that is this file. */
  function isFree(path: string, but?: string): boolean {
    if (holders.has(path)) return false;
    const id = respelled.get(pathKey(path));
    return id === undefined || id === but || links.get(id)?.path !== before.get(id)!.path;
  }

  /** Links the documents whose file is at their place, just as the account has it or as it was here (then what the account changed is still to come). */
  async function claimSame(): Promise<boolean> {
    let any = false;
    for (const doc of cloud) {
      const at = await openPlace(doc);
      if (!at) continue;
      const moved = at.own?.hash === at.hash;
      if (!moved && !(await isTheirs(doc, at.own, doc.path, at.hash))) continue;
      if (at.own && (await untouched(at.own)) && !leftBehind(at.own)) {
        // Its file is in both places.
        if (at.holder || pathKey(at.own.path) === pathKey(doc.path)) continue;
        stale.set(at.own.path, doc.id);
      }
      const { size, mtimeMs } = files.get(doc.path)!;
      claim(doc, at.holder, { ...at.own, id: doc.id, path: doc.path, hash: at.hash, size, mtimeMs, cloudUpdatedAt: moved ? at.own!.cloudUpdatedAt : doc.updatedAt });
      any = true;
    }
    return any;
  }

  /** Links one document whose file was moved to its place, and changed there since: its own is gone, and what is there is no other document's. */
  async function claimEdited(): Promise<boolean> {
    for (const doc of cloud) {
      const at = await openPlace(doc);
      if (!at?.own || !leftBehind(at.own)) continue;
      const holderPlace = at.holder && place.get(at.holder.id);
      if (at.holder && holderPlace !== undefined && !files.has(holderPlace)) continue; // that one may not have been moved: the change is its own
      let elsewhere = false; // renamed here, too: the plan follows that
      for (const f of local) elsewhere ||= !holders.has(f.path) && f.size === at.own.size && (await hashAt(f.path)) === at.own.hash;
      if (elsewhere) continue;
      claim(doc, at.holder, { ...at.own, path: doc.path, size: -1, cloudUpdatedAt: KEEP_VERSION });
      return true;
    }
    return false;
  }

  /**
   * Links the documents changed or renamed in the account whose file is gone to it, where another computer moved it: the plan moves it to its
   * place. (Renamed on disk and in the account at once looks the same, and has the account's name.)
   */
  async function claimMoved(): Promise<void> {
    for (const doc of cloud) {
      const own = links.get(doc.id);
      if (!own || files.has(own.path) || files.has(doc.path) || own.cloudUpdatedAt === KEEP_VERSION) continue;
      if (own.cloudUpdatedAt === doc.updatedAt && own.path === doc.path) continue; // renamed on disk only
      const free = local.filter((f) => isFree(f.path, doc.id));
      for (const file of free) {
        const hash = await hashAt(file.path);
        if (hash === null || !(await isTheirs(doc, own, file.path, hash))) continue;
        holders.delete(own.path);
        holders.set(file.path, doc.id);
        links.set(doc.id, { ...own, path: file.path, hash, size: file.size, mtimeMs: file.mtimeMs, cloudUpdatedAt: doc.updatedAt });
        break;
      }
    }
  }

  /**
   * Links documents this computer never had to the files another one wrote for them, before they were renamed or moved in the account: files no
   * document is linked to, with just what one new document says. Else each would be taken for a new document, and there would be two. An empty
   * file says nothing about whose it is, and nor does one that two documents or files are alike to.
   */
  async function claimNew(): Promise<void> {
    const strays = local.filter((f) => f.size > 0 && isFree(f.path) && !stale.has(f.path));
    if (!strays.length) return;
    const extension = (path: string) => path.slice(path.lastIndexOf('.')).toLowerCase();
    const kinds = new Set(strays.map((f) => extension(f.path)));
    // Each has to be read, so not without end.
    const fresh = cloud.filter((c) => !links.has(c.id) && !before.has(c.id) && kinds.has(extension(c.path))).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MOST_NEW);
    const byHash = new Map<string, CloudFile[]>();
    for (const doc of fresh) {
      const hash = await accountHash(doc.id);
      if (hash !== null) byHash.set(hash, [...(byHash.get(hash) ?? []), doc]);
    }
    if (!byHash.size) return;
    const found = new Map<string, LocalFile[]>();
    for (const file of strays) {
      let hash = await hashAt(file.path);
      if (hash === null) continue;
      if (!byHash.has(hash)) hash = await writtenHash(file.path);
      if (hash !== null && byHash.has(hash)) found.set(hash, [...(found.get(hash) ?? []), file]);
    }
    const claims = new Map<string, [LocalFile, CloudFile]>(); // by the file's path
    for (const [hash, [file, ...more]] of found) {
      const [doc, ...others] = byHash.get(hash)!;
      if (!more.length && !others.length && file!.path !== doc!.path) claims.set(file!.path, [file!, doc!]);
    }
    // Not when a file that stays is where the document goes: the plan compares it with that.
    const blocked = () => [...claims].find(([, [, doc]]) => files.has(doc.path) && !holders.has(doc.path) && !claims.has(doc.path));
    for (let stay = blocked(); stay; stay = blocked()) claims.delete(stay[0]);
    for (const [path, [{ size, mtimeMs }, doc]] of claims) {
      links.set(doc.id, { id: doc.id, path, hash: (await hashAt(path))!, size, mtimeMs, cloudUpdatedAt: doc.updatedAt });
      holders.set(path, doc.id);
    }
  }

  /**
   * Links documents with no file to one that nobody has at their place but for its case, if it says just what they do: the plan goes by exact
   * paths, and would make a second document of it. (It may well be empty: the place says whose it is.)
   */
  async function claimCase(): Promise<void> {
    const strays = new Map(local.filter((f) => !holders.has(f.path)).map((f) => [pathKey(f.path), f]));
    for (const doc of cloud) {
      const file = strays.get(pathKey(doc.path));
      const own = links.get(doc.id);
      if (!file || !isFree(file.path, doc.id) || files.has(doc.path) || (own && (files.has(own.path) || own.path === doc.path))) continue; // (at its place in the account: renamed on disk)
      const hash = await hashAt(file.path);
      if (hash === null || !(await isTheirs(doc, own, file.path, hash))) continue;
      if (own) holders.delete(own.path);
      holders.set(file.path, doc.id);
      links.set(doc.id, { ...own, id: doc.id, path: file.path, hash, size: file.size, mtimeMs: file.mtimeMs, cloudUpdatedAt: doc.updatedAt });
      strays.delete(pathKey(doc.path));
      stale.delete(file.path);
    }
  }

  while ((await claimSame()) || (await claimEdited()));
  await claimCase();
  await claimMoved();
  await claimNew();
  const linked = new Set([...links.values()].map((e) => e.path));
  // Nor is a file removed that is what another document has to have there: another computer may have linked it to that one. (One with a file of its own has no use for it.)
  const others = new Map(cloud.map((c) => [pathKey(c.path), c.id]));
  const out: Followed['stale'] = [];
  for (const [path, id] of stale) {
    if (linked.has(path)) continue;
    const other = others.get(pathKey(path));
    const hash = other === undefined || files.has(links.get(other)?.path ?? '') ? null : await hashAt(path);
    if (hash === null || (await accountHash(other!)) !== hash) out.push({ path, id });
  }
  return { entries: [...links.values()], stale: out };
}
