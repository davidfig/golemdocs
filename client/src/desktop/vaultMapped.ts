// Text documents whose name the vault doesn't know ("config.env", "Makefile"). The vault works by name and never touches a file whose
// name it doesn't know (it may be the person's keys or a program), so such a document is on disk under its name plus ".txt"
// ("config.env.txt") and keeps its own name in the app: a mapped document. This runs before the plan (vaultPlan.ts), which then sees
// a mapped document as any other, at its place on disk.
//
// Another computer that shares the folder may still run a page from before this, which takes config.env.txt for a document of that name,
// or for one deleted. So a mapped document gives way, and loses nothing:
// - its place on disk belongs to any document really called that, and to any file there that isn't its own ("(2)" is never added, nothing
//   is written over), and its file vanishing never deletes it;
// - either way it stays out of the folder until it changes, or is renamed or moved, in the account (`away`).

import { fromOutside, type VaultCodec, type VaultHost } from './vaultSync.ts';
import { KEEP_VERSION, pathKey, safeName, unchanged, type CloudFile, type LocalFile, type ManifestEntry } from './vaultPlan.ts';

/** What this computer remembers about mapped documents between syncs (kept in the vault's state; an older page leaves it alone). */
export interface MappedMemory {
  /** Whether a document under a name the vault doesn't know is text, as found when it was at `at` (its `updatedAt`): it is read again only once it changes. */
  kinds: Record<string, { at: number; text: boolean }>;
  /**
   * Mapped documents that stay out of the folder, as their file vanished or their place is another's, until they change or go elsewhere: their
   * `updatedAt` and place then, and the link each had. They don't return as soon as the place is free: another computer that shares the folder
   * may still have its link to the file that was there, and would take this one's text for a change to that document.
   */
  away: Record<string, { at: number; place: string; entry?: ManifestEntry }>;
}

export interface MappedInput {
  host: VaultHost;
  /** Every document in the account, placed by its own name (`cloudPaths`), oldest first. */
  all: readonly CloudFile[];
  nameOf: ReadonlyMap<string, string>;
  /** Those the vault knows by name. */
  known: readonly CloudFile[];
  entries: readonly ManifestEntry[];
  /** The files the plan would look at. */
  local: readonly LocalFile[];
  /** Every file in the folder. */
  scanned: readonly LocalFile[];
  memory: MappedMemory;
  /** Called before each document or file that has to be read, with its place: a long first look is not a sync that is stuck. */
  step?(path: string): void;
  /** Called now and then with what is known so far, so a sync that is let go of is not begun again from nothing. */
  keep?(memory: MappedMemory): Promise<void>;
}

export interface MappedResult {
  /** The mapped documents for the plan, at their places on disk. */
  placed: CloudFile[];
  /** Their own names, by id. */
  names: Map<string, string>;
  entries: ManifestEntry[];
  local: LocalFile[];
  /** Left out of the plan with their files and links, as nothing can be said about them now (offline, say). */
  held: Set<string>;
  heldPaths: Set<string>;
  /** Files of documents that gave their place to another document, which will be written there: the link each had, kept if that fails. */
  givenUp: ManifestEntry[];
  /** What the documents downloaded here are on disk, so the plan's download needs no second one. */
  files: Map<string, Uint8Array>;
  memory: MappedMemory;
  linked: number;
  created: number;
  /** As `SyncReport.conflicts`. */
  conflicts: { name: string; copy: string }[];
  uploaded: string[];
  removed: string[];
  errors: { id: string; path: string; message: string }[];
}

/** How much of the documents looked at is kept in memory, so writing them needs no second download. */
export const CACHE_BYTES = 32 * 1024 * 1024;
/** What is known is saved after this many documents were read. */
const KEEP_EVERY = 10;

const inFolderOf = (path: string, name: string) => path.slice(0, path.lastIndexOf('/') + 1) + name;

/** The name on disk of a document called `name` that the vault doesn't know. */
export const mappedName = (name: string): string => `${safeName(name)}.txt`;

/**
 * The name of a mapped document whose file is now called `file`: its own if that is still where it goes; without the ".txt" if what is left
 * is a name of the same sort ("settings.env.txt" is settings.env); else the file's ("notes.txt" is notes.txt, "config.md" config.md).
 */
export function nameFromFile(file: string, own: readonly string[], codec: Pick<VaultCodec, 'mapped'>): string {
  const same = own.find((name) => mappedName(name) === file);
  if (same !== undefined) return same;
  const rest = /^(.+)\.txt$/i.exec(file)?.[1];
  const hasExtension = (name: string) => /.\.[^.\s]+$/.test(name);
  return rest && codec.mapped?.(rest) && (hasExtension(rest) || !own.some(hasExtension)) ? rest : file;
}

/** The mapped documents already known to be text, at their places on disk, but for those whose place is another document's too. */
export function knownMapped(all: readonly CloudFile[], nameOf: ReadonlyMap<string, string>, known: readonly CloudFile[], entries: readonly ManifestEntry[], memory: MappedMemory | undefined, codec: Pick<VaultCodec, 'kept' | 'mapped'>): CloudFile[] {
  const linked = new Set(entries.filter((e) => e.name !== undefined).map((e) => e.id));
  const placed = all.flatMap((doc) => {
    const name = nameOf.get(doc.id) ?? '';
    if (codec.kept(name) || !codec.mapped?.(name) || !(linked.has(doc.id) || memory?.kinds[doc.id]?.text)) return [];
    return [{ ...doc, path: inFolderOf(doc.path, mappedName(name)) }];
  });
  const count = new Map<string, number>();
  for (const { path } of [...known, ...placed]) count.set(pathKey(path), (count.get(pathKey(path)) ?? 0) + 1);
  return placed.filter((doc) => count.get(pathKey(doc.path)) === 1);
}

export async function placeMapped(input: MappedInput): Promise<MappedResult> {
  const { host, nameOf, known, scanned } = input;
  const { codec, disk, cloud } = host;
  const names = new Map<string, string>();
  const files = new Map<string, Uint8Array>();
  const kinds: MappedMemory['kinds'] = {};
  const away: MappedMemory['away'] = {};
  const entries = new Map(input.entries.map((e) => [e.id, e]));
  const local = new Map(input.local.map((f) => [f.path, f]));
  const out: Omit<MappedResult, 'entries' | 'local'> = { placed: [], names, held: new Set(), heldPaths: new Set(), givenUp: [], files, memory: { kinds, away }, linked: 0, created: 0, conflicts: [], uploaded: [], removed: [], errors: [] };
  const linkedPaths = new Set(input.entries.map((e) => e.path));
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

  let cached = 0;
  const placeOf = new Map(input.all.map((doc) => [doc.id, inFolderOf(doc.path, mappedName(nameOf.get(doc.id) ?? ''))]));
  /** What a document is on disk (null: nothing the vault keeps), downloaded once. */
  async function fileOf(id: string): Promise<Uint8Array | null> {
    const had = files.get(id);
    if (had) return had;
    input.step?.(placeOf.get(id)!);
    const file = await codec.toFile(await cloud.download(id), nameOf.get(id)!);
    // Kept for the plan's download; not without end, when there are very many.
    if (file && (cached += file.byteLength) <= CACHE_BYTES) files.set(id, file);
    return file;
  }
  const localHashes = new Map<string, string>();
  async function hashAt(path: string): Promise<string> {
    if (!localHashes.has(path)) {
      input.step?.(path);
      localHashes.set(path, await host.hash(await disk.read(path)));
    }
    return localHashes.get(path)!;
  }
  /** Leaves a document, and any file that is or may be its own, exactly as they are. */
  function hold(id: string, path: string): void {
    out.held.add(id);
    const own = entries.get(id)?.path;
    for (const file of [...local.values()]) {
      if (file.path !== own && (linkedPaths.has(file.path) || pathKey(file.path) !== pathKey(path))) continue;
      out.heldPaths.add(file.path);
      local.delete(file.path);
    }
  }

  // Which of them are text. A name says nothing, and nor does the account's list, so each is read once, and again when it changed.
  const candidates: CloudFile[] = [];
  let looked = 0;
  for (const doc of input.all) {
    const name = nameOf.get(doc.id) ?? '';
    if (codec.kept(name) || !codec.mapped?.(name)) continue;
    const place = { ...doc, path: inFolderOf(doc.path, mappedName(name)) };
    const entry = entries.get(doc.id);
    const before = input.memory.kinds[doc.id];
    let text = before?.at === doc.updatedAt ? before.text : entry?.name !== undefined && entry.cloudUpdatedAt === doc.updatedAt ? true : null;
    if (text === null) {
      looked++;
      try {
        text = (await fileOf(doc.id)) !== null;
      } catch (error) {
        hold(doc.id, place.path);
        if (input.memory.away[doc.id]) away[doc.id] = input.memory.away[doc.id];
        // One the account has no file for yet is only waited for.
        if ((error as { status?: number }).status !== 404) out.errors.push({ id: doc.id, path: place.path, message: message(error) });
        continue;
      }
    }
    kinds[doc.id] = { at: doc.updatedAt, text };
    if (looked >= KEEP_EVERY) {
      looked = 0;
      await input.keep?.({ kinds: { ...input.memory.kinds, ...kinds }, away: input.memory.away });
    }
    if (!text) continue; // stays out of the folder
    candidates.push(place);
    names.set(doc.id, name);
    // From here on its link says it is mapped, so its file vanishing is never taken for a delete.
    if (entry) entries.set(doc.id, { ...entry, name });
    else if (input.memory.away[doc.id]) away[doc.id] = input.memory.away[doc.id];
  }

  const owner = new Map(known.map((c) => [pathKey(c.path), c]));
  const scannedAt = new Map<string, LocalFile[]>();
  for (const f of scanned) scannedAt.set(pathKey(f.path), [...(scannedAt.get(pathKey(f.path)) ?? []), f]);
  /** A file at a document's place that no document is linked to. */
  const strangerAt = (path: string): LocalFile | undefined => {
    const there = (scannedAt.get(pathKey(path)) ?? []).filter((f) => !linkedPaths.has(f.path));
    return there.find((f) => f.path === path) ?? there[0];
  };

  const keepOut = (doc: CloudFile, entry = away[doc.id]?.entry): void => {
    away[doc.id] = { at: doc.updatedAt, place: doc.path, ...(entry && { entry }) };
    entries.delete(doc.id);
  };
  const staysOut = (doc: CloudFile): boolean => {
    const left = away[doc.id];
    return !!left && !entries.has(doc.id) && left.at === doc.updatedAt && pathKey(left.place) === pathKey(doc.path);
  };
  // Those whose file is at their place already come first, then the oldest: a document never loses its place to one that has no file there.
  const settled = (doc: CloudFile): boolean => {
    const entry = entries.get(doc.id);
    return !!entry && local.has(entry.path) && pathKey(entry.path) === pathKey(doc.path);
  };
  for (const doc of [...candidates.filter(settled), ...candidates.filter((c) => !settled(c))]) {
    const entry = entries.get(doc.id);
    // Only the case of its name changed: on most disks that is the same file, so it stays as it is.
    const path = entry && pathKey(entry.path) === pathKey(doc.path) ? entry.path : doc.path;
    const place = { ...doc, path };
    const file = entry && local.get(entry.path);
    const claimer = owner.get(pathKey(path));
    /** Whose the place its file is at now is, when it is another's: the file may hold that document's text, written by another computer. */
    let there = entry && owner.get(pathKey(entry.path));
    try {
      if (claimer) await doubt(claimer, path);
      if (entry && file) {
        const now = unchanged(file, entry) ? entry.hash : await hashAt(file.path);
        if (now !== entry.hash && !codec.mapped!(names.get(doc.id)!, await disk.read(file.path))) {
          // Not text any more: not this document's to keep, nor the app's to write over. Both stay as they are until it is text again.
          if (!claimer) owner.set(pathKey(path), place);
          hold(doc.id, path);
          if (there) hold(there.id, there.path);
          continue;
        }
        // One that stays out writes nothing there, so the file is this document's still, unless another computer wrote that one's text in it.
        if (there && staysOut(there) && !strangerAt(path) && (now === entry.hash || !(await isFile(there.id, now)))) there = undefined;
        if (!claimer && !strangerAt(path) && (!there || now === entry.hash)) {
          owner.set(pathKey(path), place);
          out.placed.push(place);
        } else if (there && !entries.has(there.id) && !(await readable(there, now !== entry.hash))) {
          // The other document can't be put here (it has no file yet, or can't be written as text): this one keeps its place meanwhile, and what is changed in the file is its own.
          out.held.add(there.id);
          if (now !== entry.hash) entries.set(doc.id, { ...entry, cloudUpdatedAt: KEEP_VERSION }); // that one may have been written here before
          out.placed.push({ ...place, path: entry.path });
        } else {
          await giveWay(doc, entry, file, now, there);
          // Out for now, unless its new place is free, or has its file already (written by another computer).
          if (claimer) keepOut(doc, entry);
          else await placeAt(doc, place, entry);
        }
        continue;
      }
      if (claimer) {
        // Its file is gone from a place that another document has: that document's, renamed on disk since, if both are the same. This one
        // stays out while the place is taken.
        if (entry) {
          if ((await movedTo(entry)) && !entries.has(claimer.id) && (await isFile(claimer.id, entry.hash))) handOver(entry, claimer, entry.hash);
        }
        keepOut(doc, entry);
        continue;
      }
      await placeAt(doc, place, entry ?? away[doc.id]?.entry);
    } catch (error) {
      hold(doc.id, path);
      const other = there ?? claimer;
      if (other) hold(other.id, other.path);
      out.errors.push({ id: doc.id, path, message: message(error) });
    }
  }
  return { ...out, entries: [...entries.values()], local: [...local.values()] };

  /** Places a document whose file is not at its last place (`link`: what it was) where no other document is. */
  async function placeAt(doc: CloudFile, place: CloudFile, link: ManifestEntry | undefined): Promise<void> {
    const { path } = place;
    const entry = entries.get(doc.id);
    const stranger = strangerAt(path);
    if (stranger) {
      // The file itself, written by another computer that shares the folder, or put back; else a file of the person's.
      const hash = local.has(stranger.path) ? await hashAt(stranger.path) : null;
      const back = hash !== null && link?.hash === hash;
      if (back || (hash !== null && (await isFile(doc.id, hash)))) {
        entries.set(doc.id, { ...link, id: doc.id, path: stranger.path, hash: hash!, size: stranger.size, mtimeMs: stranger.mtimeMs, cloudUpdatedAt: back ? link!.cloudUpdatedAt : doc.updatedAt, name: names.get(doc.id)! });
        linkedPaths.add(stranger.path);
        delete away[doc.id];
        out.linked++;
        const at = { ...place, path: stranger.path };
        owner.set(pathKey(path), at);
        out.placed.push(at);
      } else if (entry && (await movedTo(entry))) out.placed.push(place); // renamed on disk: the plan follows it, and writes nothing at `path`
      else keepOut(doc, link);
      return;
    }
    // One staying out keeps its place from others without a file there: another computer may still have its link to that file.
    owner.set(pathKey(path), place);
    if (!staysOut(doc)) out.placed.push(place);
  }

  /**
   * Another document has the place of a mapped one. If its file there was changed, that may be the mapped one's text, written by another
   * computer while the place was free (this document renamed, then renamed back): what the document had is kept as a version.
   */
  async function doubt(owned: CloudFile, path: string): Promise<void> {
    const link = entries.get(owned.id);
    const file = link && local.get(link.path);
    if (!file || pathKey(link.path) !== pathKey(path) || unchanged(file, link) || (await hashAt(file.path)) === link.hash) return;
    entries.set(owned.id, { ...link, cloudUpdatedAt: KEEP_VERSION });
  }

  async function isFile(id: string, hash: string): Promise<boolean> {
    const file = await fileOf(id);
    return !!file && (await host.hash(file)) === hash;
  }

  /**
   * Whether a document the vault knows can be written to the folder now. One with no file in the account is only waited for, and one that can't
   * be written is read again only once it changes. With `sure`, one that could not be read this time (offline, say) is an error: another
   * computer may have written it.
   */
  async function readable({ id, path, updatedAt }: CloudFile, sure: boolean): Promise<boolean> {
    const before = input.memory.kinds[id];
    try {
      const can = before?.at === updatedAt ? before.text : (await fileOf(id)) !== null;
      if (!can) kinds[id] = { at: updatedAt, text: false };
      return can;
    } catch (error) {
      if ((error as { status?: number }).status === 404) return false;
      if (sure) throw error;
      out.errors.push({ id, path, message: message(error) });
      return false;
    }
  }

  /** A file no document is linked to that is this link's vanished one under another name. */
  async function movedTo(entry: ManifestEntry): Promise<LocalFile | undefined> {
    for (const file of local.values()) if (file.size === entry.size && !linkedPaths.has(file.path) && (await hashAt(file.path)) === entry.hash) return file;
    return undefined;
  }

  /** The file is the other document's from now on. One changed since is taken for changed on both sides, so that document's text is kept as a version. */
  function handOver(entry: ManifestEntry, to: CloudFile, hash: string, edited = false): void {
    const { name: _, ...rest } = entry;
    const file = local.get(entry.path);
    if (staysOut(to)) out.placed.push({ ...to, path: entry.path }); // it has its file again
    entries.set(to.id, { ...rest, id: to.id, hash, ...(file && hash !== entry.hash ? { size: file.size, mtimeMs: file.mtimeMs } : {}), cloudUpdatedAt: edited ? KEEP_VERSION : to.updatedAt, ...(names.has(to.id) ? { name: names.get(to.id)! } : {}) });
    out.linked++;
  }

  /**
   * A linked document leaves the folder, as its place is another's. Its file (`now`: the hash of what it holds) goes to the document whose
   * place it is at (`there`), if it holds that document's text. Text that is neither's is saved first: into this document, with a version
   * of what that had, when the file can only be its own; else (another computer may have written the other document here, and someone
   * changed that) as a document of its own, so neither document's text is replaced by the other's.
   */
  async function giveWay(doc: CloudFile, entry: ManifestEntry, file: LocalFile, now: string, there: CloudFile | undefined): Promise<void> {
    if ([...entries.values()].some((e) => e.id !== doc.id && e.path === entry.path)) return void entries.delete(doc.id); // linked to another document already
    const same = there?.path === entry.path;
    const theirs = there && entries.get(there.id);
    if (there && same && !theirs) {
      const text = await fileOf(there.id);
      const hash = text && (await host.hash(text));
      if (hash !== null && (hash === now || hash === entry.hash)) {
        entries.delete(doc.id);
        return handOver(entry, there, hash, hash !== now);
      }
    }
    if (theirs && same && theirs.hash === now && !local.has(theirs.path)) {
      // The other document's file, moved here: the plan finds it by what it holds.
      entries.delete(doc.id);
      linkedPaths.delete(entry.path);
      return;
    }
    const left = { ...entry, hash: now, size: file.size, mtimeMs: file.mtimeMs };
    if (now !== entry.hash && theirs?.hash !== now) {
      input.step?.(entry.path);
      const bytes = await disk.read(entry.path);
      if (there && cloud.viewOnly) {
        // Nothing changed here is sent: the file is put back as the account has it, as any other.
      } else if (there) {
        const name = freeName(entry.path);
        await cloud.create(entry.path.split('/').slice(0, -1), name, await codec.fromFile(bytes, name), doc.id, await fromOutside(host, entry.path, doc.id));
        out.created++;
      } else if (!cloud.viewOnly && doc.updatedAt !== entry.cloudUpdatedAt && !(await isFile(doc.id, entry.hash))) {
        // Changed in the account too, which keeps its text: the file's is a conflicted copy (as in `syncVault`).
        const name = names.get(doc.id)!;
        const copy = await cloud.createCopy(doc.id, await codec.fromFile(bytes, name), await fromOutside(host, entry.path, doc.id));
        out.conflicts.push({ name, copy: copy.name });
        out.created++;
      } else {
        await cloud.keepVersion(doc.id);
        left.cloudUpdatedAt = (await cloud.replace(doc.id, await codec.fromFile(bytes, names.get(doc.id)!), doc.updatedAt, await fromOutside(host, entry.path, doc.id))).updatedAt;
        kinds[doc.id] = { at: left.cloudUpdatedAt, text: true };
        out.uploaded.push(doc.id);
        files.delete(doc.id);
      }
    }
    entries.set(doc.id, left); // saved: if the next step fails, it is not saved again
    if (same && !staysOut(there)) out.givenUp.push(left); // written over by the other document, so no computer sees the file gone in between
    else {
      if ((await host.hash(await disk.read(entry.path))) !== now) throw new Error(`${entry.path} changed meanwhile`);
      await disk.remove(entry.path);
      out.removed.push(entry.path);
    }
    local.delete(entry.path);
    entries.delete(doc.id);
  }

  /** A name beside `path` that no document or file has: "config.env (2).txt". */
  function freeName(path: string): string {
    const file = path.slice(path.lastIndexOf('/') + 1);
    const dot = file.lastIndexOf('.');
    const used = new Set([...input.all, ...candidates, ...scanned].map((f) => pathKey(f.path)));
    for (let n = 2; ; n++) {
      const name = `${file.slice(0, dot)} (${n})${file.slice(dot)}`;
      if (!used.has(pathKey(inFolderOf(path, name)))) return name;
    }
  }
}
