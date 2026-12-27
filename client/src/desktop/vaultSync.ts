// Runs one sync of the vault: reads the folder and the account, asks `planVault` what to do, does it, and records
// what it did in this computer's memory of the vault (`VaultMemory`) so the next sync can tell an edit from a file that
// was only touched. The folder itself keeps only whose it is (`.golemdocs/state.json`), because it may be shared with other
// computers (iCloud Drive, Dropbox...) that link its files to documents of their own.
//
// Everything outside (the disk, the account, the converter, hashing) comes in through `VaultHost`, so the whole
// sync runs in tests against in-memory stand-ins. One action failing is reported and the rest carry on; what failed
// is still different from the manifest, so the next sync tries it again.

import { playsInPlace } from '../media/mediaFiles.ts';
import { asOnDisk, diskIgnoresCase } from './vaultFolderCase.ts';
import { CACHE_BYTES, knownMapped, nameFromFile, placeMapped, type MappedMemory } from './vaultMapped.ts';
import { followChanges, followMoves, MOST_NEW } from './vaultFollow.ts';
import { cloudPaths, folderMoves, folderPaths, foldersOf, mayBeRenamed, needsHash, orderMoves, pathKey, planVault, safeName, vanishedFolders, type CloudDoc, type CloudFile, type CloudFolder, type LocalFile, type ManifestEntry, type VaultAction, type VaultPlan } from './vaultPlan.ts';

/** Files that are taken out and written again under one save of the memory (`letGo`). */
const REWRITE_AT_ONCE = 100;

/** Failures in a row after which a sync stops: a bad file is skipped, but every file failing is a problem to show now. */
const GIVE_UP_AFTER = 5;

/** In the folder: which account the vault belongs to, with no entries. Before the memory moved to `VaultMemory` it held the
 * whole manifest, which a computer with no memory of its own still takes in once (see `adoptable`). */
export const STATE_PATH = '.golemdocs/state.json';

/** The `account` of a vault kept while nobody is signed in (its documents are the ones saved in this browser). */
export const GUEST_ACCOUNT = '@guest';

export interface VaultDisk {
  scan(): Promise<LocalFile[]>;
  read(path: string): Promise<Uint8Array>;
  /** Returns the new modification time. */
  write(path: string, bytes: Uint8Array): Promise<number>;
  remove(path: string): Promise<void>;
  /**
   * Every folder, empty ones included; null when they can't be listed (a shell older than the page). With these three the
   * vault and the account have the same folders, empty ones too; without them a folder is seen only through its files.
   */
  folders?(): Promise<string[] | null>;
  /** Makes a folder (and the ones it is in). */
  makeFolder?(path: string): Promise<void>;
  /** Removes a folder that holds nothing; false when something is in it, which is left. */
  removeFolder?(path: string): Promise<boolean>;
  /**
   * Gives a file dates (milliseconds), so it shows when its document was made, and last changed, rather than when this computer
   * wrote it. A creation date only moves earlier. Returns the modification time after, or null when files can't be dated here.
   */
  setTimes?(path: string, times: { created?: number; modified?: number }): Promise<number | null>;
}

export interface VaultCloud {
  /**
   * The documents and folders the vault keeps. Encrypted ones are left out (vaultEncrypted.ts): `encrypted` names the documents, so a file
   * the vault still has for one is taken out; `notes` are written in place of encrypted folders; `encryptedPaths` are where those folders
   * would be, so a folder of that name on disk is not made in the account.
   */
  list(): Promise<{ docs: CloudDoc[]; folders: CloudFolder[]; encrypted?: string[]; notes?: { path: string; text: string }[]; encryptedPaths?: string[]; decryptedPaths?: string[] }>;
  download(id: string): Promise<Uint8Array>;
  /** Replaces a document's bytes, whatever the account has now. */
  replace(id: string, bytes: Uint8Array): Promise<{ updatedAt: number }>;
  /** Makes a document in the folder named by `directory` (made if missing). */
  create(directory: string[], name: string, bytes: Uint8Array): Promise<{ id: string; updatedAt: number }>;
  /** Renames and/or moves a document. */
  place(id: string, directory: string[], name: string): Promise<void>;
  /** Keeps the document as it is now, so a replacement can be undone. */
  keepVersion(id: string): Promise<void>;
  /** Moves a document to the account's trash. */
  trash(id: string): Promise<void>;
  /** Removes an empty folder (see `vanishedFolders`). */
  removeFolder(id: string): Promise<void>;
  /** Makes the folder named by `directory` and the ones it is in, unless they are there already. */
  makeFolder(directory: string[]): Promise<void>;
  /**
   * Moves and/or renames the folder at `from`, with everything in it, to `to` (the folders it goes in are made if missing), keeping it
   * the same folder: its id, and so its shares and links. False when it can't be done here (no folder at `from`, one at `to` already,
   * an encrypted folder): then the sync moves its documents one by one. Missing where folders are never moved (another's shared folder).
   */
  moveFolder?(from: string[], to: string[]): Promise<boolean>;
  /** Set when nothing of this person's is sent (a folder shared with them to view only): what they change on disk is put back. */
  viewOnly?: boolean;
}

export interface VaultCodec {
  /** The vault file for stored bytes, or null if the vault does not keep this one. */
  toFile(stored: Uint8Array, name: string): Promise<Uint8Array | null>;
  /** `previous`: what the account stores now, given only when `keepsLayout` says it holds something to keep. */
  fromFile(file: Uint8Array, name: string, previous?: Uint8Array): Promise<Uint8Array>;
  /** Whether what the account stores for this file holds something the file doesn't (a CSV's column widths, a Markdown note's colours) to keep when it changes on disk. */
  keepsLayout?(name: string): boolean;
  /** Whether the vault keeps files with this name. */
  kept(name: string): boolean;
  /** Whether a name says nothing about what a document is, so that one that is text (with `bytes`: that these are) is in the vault as that name plus ".txt" (vaultMapped.ts). Missing: no such document is. */
  mapped?(name: string, bytes?: Uint8Array): boolean;
}

/** Where this computer keeps its memory of the vault between syncs, as text (vaultMemory.ts). */
export interface VaultMemory {
  /** Null when there is none yet; throws when the memory can't be read, which stops the sync before it changes anything. */
  load(): Promise<string | null>;
  save(text: string): Promise<void>;
}

export interface VaultHost {
  disk: VaultDisk;
  memory: VaultMemory;
  cloud: VaultCloud;
  codec: VaultCodec;
  /** Hex SHA-256. */
  hash(bytes: Uint8Array): Promise<string>;
  /** The signed-in account, or `GUEST_ACCOUNT`. A vault belongs to one account; another's files are never mixed in. */
  account: string;
}

interface State {
  version: 1;
  account: string;
  entries: ManifestEntry[];
  /**
   * The folders in the vault after the last sync, so one removed from the vault can be told from one never in it (and, with
   * `mirrored`, one removed from the account from one new in the vault). Before `mirrored`, only those that held files.
   */
  folders?: string[];
  /** The vault has had all of the account's folders, empty ones too, since the last sync (see `mirrorFolders`). */
  mirrored?: boolean;
  /** The notes written in place of encrypted folders (see `VaultCloud.list`), so one no longer wanted is removed. */
  notes?: string[];
  /**
   * The encrypted folders decrypted into the vault at the last sync (their vault paths): when one no longer is, whatever is left under it
   * (files the vault doesn't sync) is removed, here or at the first sync after a quit or a crash.
   */
  decrypted?: string[];
  /** What is remembered about documents whose names the vault doesn't know (vaultMapped.ts). */
  mapped?: MappedMemory;
}

/** Where a running sync is, for the dialog: the step, and for the last one how many of the changes are done and which file is being worked on. */
export interface SyncProgress {
  phase: 'access' | 'uploads' | 'account' | 'folder' | 'compare' | 'apply';
  /** Documents the account listed (once `account` is done) and files found in the folder (once `folder` is done). */
  accountDocs?: number;
  folderFiles?: number;
  done?: number;
  total?: number;
  /** Actions that have failed so far, and the latest reason. */
  failed?: number;
  lastError?: string;
  /** The vault path being worked on. */
  path?: string;
}

export interface SyncReport {
  /** Documents the account has, and files the folder has, when the sync looked (before it changed anything). */
  accountDocs: number;
  folderFiles: number;
  downloaded: number;
  uploaded: number;
  created: number;
  renamed: number;
  movedHere: number;
  deletedHere: number;
  trashed: number;
  /** Files that were already the same as their document, found by path when the vault had no memory of them: linked, not uploaded. */
  linked: number;
  /** Folders removed from the account because they were removed from the vault. */
  foldersRemoved: number;
  /** Folders made in the account because they were made in the vault (empty ones: a file's folder comes with it). */
  foldersMade: number;
  /** Folders moved or renamed in the account, whole, because they were in the vault (`folderMoves`); their documents are in `renamed`. */
  foldersMoved: number;
  /** Documents the vault does not keep (a name with no file format the app opens) and so left alone, plus any that had no file to write. */
  skipped: number;
  errors: { action: VaultAction; message: string }[];
  /** The documents (by the other side's id) whose content, name or place the sync changed there or deleted: one open in an editor is out of date. */
  touched: string[];
  /** The plan was not run because it would delete most of the vault; confirm and sync again with `allowMassDelete`. */
  blocked?: VaultPlan['blocked'];
  /** Documents the account lists but has no file for (paths they would have): not copied. */
  missing: string[];
  /** The sync gave up after this many failures in a row (something is wrong for every file, so going on would only repeat it); the rest was not tried. */
  gaveUp?: number;
  /**
   * A file that was deleted in the account and made again under a new id in the same sync, with the same bytes: a move the plan could
   * not tell from a delete and a new file (two files alike, say). The new document is as read as the old one was (docs/unread.md).
   */
  replaced?: { from: string; fromVersion: number; to: string; toVersion: number }[];
  /** The vault belongs to another account (or, signed out, to an account at all); nothing was done. */
  wrongAccount?: boolean;
  /**
   * Audio and video too big for the account (media/mediaFiles.ts): left alone in the vault, never read, uploaded or taken for
   * deleted. The app lists them as on this computer only and plays them from the folder.
   */
  inPlace?: LocalFile[];
}

type MoveLocal = Extract<VaultAction, { kind: 'moveLocal' }>;


const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const directoryOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')).split('/') : []);

function parseState(text: string | null): State | null {
  try {
    const parsed = text === null ? null : (JSON.parse(text) as State);
    return parsed?.version === 1 && typeof parsed.account === 'string' && Array.isArray(parsed.entries) ? parsed : null;
  } catch {
    return null; // unreadable: a vault with no memory, which the plan treats as filled before it was linked
  }
}

async function readFolderState(host: VaultHost): Promise<State | null> {
  try {
    return parseState(new TextDecoder().decode(await host.disk.read(STATE_PATH)));
  } catch {
    return null; // none yet
  }
}

/**
 * Whether remembered entries are this side's. Signed out, the ids are documents saved in this browser: entries none of whose
 * documents are here were written by another computer (a folder state from before `VaultMemory`, brought by iCloud or Dropbox)
 * or outlived this browser's storage, and planning with them would delete every file as "deleted on the other side". They are
 * dropped, so the files are taken in as new documents. An account's ids are the same on every computer, so its entries are kept.
 */
function adoptable(entries: ManifestEntry[], account: string, listed: ReadonlySet<string>): ManifestEntry[] {
  if (account !== GUEST_ACCOUNT || entries.some((e) => listed.has(e.id))) return entries;
  return [];
}

export async function syncVault(host: VaultHost, options: { allowMassDelete?: boolean; progress?: (progress: SyncProgress) => void } = {}): Promise<SyncReport> {
  const report: SyncReport = { accountDocs: 0, folderFiles: 0, downloaded: 0, uploaded: 0, linked: 0, created: 0, renamed: 0, movedHere: 0, deletedHere: 0, trashed: 0, foldersRemoved: 0, foldersMade: 0, foldersMoved: 0, skipped: 0, errors: [], touched: [], missing: [] };
  const { disk, codec } = host;

  const remembered = parseState(await host.memory.load());
  const folderState = await readFolderState(host);
  // A vault kept while signed out is taken over by the account that signs in: with no memory, the plan matches files to
  // documents by path and the file wins, so nothing is lost. A vault linked to an account is never given to another
  // account, nor to a signed-out browser (that would copy its files into documents the account would then duplicate). The
  // folder says whose it is to every computer that shares it; this computer's memory says it here.
  const refuses = (owner: State | null) => !!owner && owner.account !== host.account && (owner.account !== GUEST_ACCOUNT || host.account === GUEST_ACCOUNT);
  if (refuses(remembered) || refuses(folderState)) return { ...report, wrongAccount: true };
  // This computer's memory, or (once, with none) the manifest an older version kept in the folder.
  const saved = remembered ?? folderState;
  const state: State = saved && saved.account === host.account ? { ...saved } : { version: 1, account: host.account, entries: [] };

  const before: State = { ...state };

  let at: SyncProgress = { phase: 'account' };
  const tell = (progress: SyncProgress): void => options.progress?.((at = progress));
  /** Says which file or document is being read, in the step the sync is at: a long run of them must not look like a sync that is stuck (`STUCK_MS`). */
  const reading = (path: string): void => {
    if (at.path !== path) tell({ ...at, path });
  };
  tell({ phase: 'account' });
  let scanned: LocalFile[] = [];
  let diskFolders: string[] | null = null;
  const cloud = asOnDisk(host.cloud, async () => {
    tell({ phase: 'folder', accountDocs: report.accountDocs });
    scanned = await disk.scan();
    // Taken with the files, before the sync changes anything: a folder missing from this was removed by the person, not by this sync.
    diskFolders = disk.folders && disk.makeFolder && disk.removeFolder ? await disk.folders() : null;
    return { had: [...foldersOf(state.entries.map((e) => e.path)), ...(state.folders ?? [])], here: [...foldersOf(scanned.map((f) => f.path)), ...(diskFolders ?? [])], ignoresCase: () => diskIgnoresCase((path) => disk.read(path), scanned, STATE_PATH) };
  });
  const listing = await cloud.list();
  report.accountDocs = listing.docs.length;
  // Encrypted documents count as listed: their entries are this side's, and are taken out below rather than dropped here.
  state.entries = adoptable(state.entries, host.account, new Set([...listing.docs.map((d) => d.id), ...(listing.encrypted ?? [])]));
  const all = cloudPaths(listing.docs, listing.folders);
  const nameOf = new Map(listing.docs.map((d) => [d.id, d.name]));
  const kept: CloudFile[] = all.filter((c) => codec.kept(nameOf.get(c.id) ?? ''));
  report.folderFiles = scanned.length;
  // Audio and video too big for the account stay in the vault only: never read, uploaded, or taken for deleted (`report.inPlace`).
  const inPlace = scanned.filter((f) => playsInPlace(baseName(f.path), f.size));
  const inPlacePaths = new Set(inPlace.map((f) => f.path));
  let local = scanned.filter((f) => !inPlacePaths.has(f.path) && codec.kept(baseName(f.path)));
  // One that was kept before it grew past the limit keeps its link, and its document in the account is left as it was.
  const heldBack = new Set(state.entries.filter((e) => inPlacePaths.has(e.path)).map((e) => e.id));

  // Encrypted documents (docs/encrypted-folders.md) are never in the vault. A file it still has for one (encrypted since) is taken out here,
  // before the plan, which would otherwise take its document for deleted and, had the file been edited, make it a readable document again:
  // an edit made to the file since the last sync is saved into the document first, sealed. While that can't be done (it is locked), the
  // file and the memory of it stay, out of the plan, until it can.
  const sealedIds = new Set(listing.encrypted ?? []);
  const held: ManifestEntry[] = [];
  const outOfPlan = new Set<string>();
  for (const entry of state.entries.filter((e) => sealedIds.has(e.id))) {
    reading(entry.path);
    try {
      if (local.some((f) => f.path === entry.path)) {
        const bytes = await disk.read(entry.path);
        if ((await host.hash(bytes)) !== entry.hash) {
          // One whose file is no longer text (vaultMapped.ts) becomes that file, as nothing readable may stay here; its text is kept as a version.
          const other = entry.name !== undefined && !!codec.mapped && !codec.mapped(entry.name, bytes);
          if (other) await cloud.keepVersion(entry.id);
          await cloud.replace(entry.id, other ? bytes : await codec.fromFile(bytes, entry.name ?? baseName(entry.path)));
          report.uploaded++;
        }
        await disk.remove(entry.path);
        report.deletedHere++;
      }
    } catch (error) {
      held.push(entry);
      outOfPlan.add(entry.path);
      report.errors.push({ action: { kind: 'deleteLocal', id: entry.id, path: entry.path }, message: error instanceof Error ? error.message : String(error) });
      continue;
    }
    outOfPlan.add(entry.path);
  }
  state.entries = state.entries.filter((e) => !sealedIds.has(e.id));
  // A note in place of each encrypted folder, rewritten only when its text changed; one the person made at that path is left alone.
  const notes = new Map((listing.notes ?? []).map((n) => [n.path, n.text]));
  const notesBefore = new Set(state.notes ?? []);
  const written: string[] = [];
  for (const [path, text] of notes) {
    if (local.some((f) => f.path === path) && !notesBefore.has(path)) continue;
    const bytes = new TextEncoder().encode(text);
    const had = await disk.read(path).catch(() => null);
    if (!had || had.length !== bytes.length || !had.every((b, i) => b === bytes[i])) await disk.write(path, bytes).catch(() => undefined);
    written.push(path);
    outOfPlan.add(path);
  }
  for (const path of notesBefore) {
    if (notes.has(path)) continue;
    await disk.remove(path).catch(() => undefined);
    outOfPlan.add(path);
  }
  state.notes = written.length ? written : undefined;
  const encryptedPaths = listing.encryptedPaths ?? [];
  const under = (path: string, dirs: readonly string[]) => dirs.some((dir) => path.startsWith(`${dir}/`));
  // A file under an encrypted folder that isn't decrypted into the vault is never made a readable document: it is left out of the plan
  // (one made there just before a quit is taken in, encrypted, the next time the folder is decrypted into the vault).
  for (const file of local) if (under(file.path, encryptedPaths)) outOfPlan.add(file.path);
  // A folder no longer decrypted into the vault: the files left under it that the vault doesn't sync (no document holds them) are
  // readable too, and go. Documents' files went above, or are held until their changes can be saved.
  // Audio and video too big for the account stay: the vault has the only copy, so taking one out would lose it.
  const decryptedNow = listing.decryptedPaths ?? [];
  const ended = (state.decrypted ?? []).filter((dir) => !decryptedNow.includes(dir));
  for (const file of scanned) {
    if (!under(file.path, ended) || notes.has(file.path) || codec.kept(baseName(file.path))) continue;
    await disk.remove(file.path).catch(() => undefined);
    report.deletedHere++;
  }
  state.decrypted = decryptedNow.length ? decryptedNow : undefined;
  local = local.filter((f) => !outOfPlan.has(f.path));
  // Not listed from inside an encrypted folder that isn't decrypted into the vault: what it holds is not shown while it is locked.
  report.inPlace = inPlace.filter((f) => !under(f.path, encryptedPaths));

  const hashes = new Map<string, string>();
  const hashAt = async (path: string): Promise<string> => {
    if (!hashes.has(path)) {
      reading(path);
      hashes.set(path, await host.hash(await disk.read(path)));
    }
    return hashes.get(path)!;
  };
  /** What documents looked at are on disk, so writing them needs no second download; not without end. */
  const accountFiles = new Map<string, Uint8Array>();
  let accountBytes = 0;
  const accountHashes = new Map<string, string | null>();
  const placeOf = new Map(all.map((c) => [c.id, c.path]));
  const accountHash = async (id: string): Promise<string | null> => {
    if (!accountHashes.has(id)) {
      reading(placeOf.get(id)!);
      try {
        const file = await codec.toFile(await cloud.download(id), nameOf.get(id)!);
        accountHashes.set(id, file && (await host.hash(file)));
        if (file && (accountBytes += file.byteLength) <= CACHE_BYTES) accountFiles.set(id, file);
      } catch (error) {
        if (error instanceof Error && error.name === 'SyncAbandoned') throw error;
        accountHashes.set(id, null); // the plan goes by what is known
      }
    }
    return accountHashes.get(id)!;
  };
  const writtenHashes = new Map<string, string | null>();
  const writtenHash = async (path: string): Promise<string | null> => {
    if (!writtenHashes.has(path)) {
      reading(path);
      const name = baseName(path);
      const written = await disk
        .read(path)
        .then((bytes) => codec.fromFile(bytes, name))
        .then((stored) => codec.toFile(stored, name))
        .catch(() => null); // not one the app can read
      writtenHashes.set(path, written && (await host.hash(written)));
    }
    return writtenHashes.get(path)!;
  };
  /** Files that stay as they are, out of the plan: nothing may be written over them. */
  const leftAlone = new Set([...inPlacePaths, ...held.map((e) => e.path).filter((path) => scanned.some((f) => f.path === path))]);
  const removedHere = new Set<string>(); // files this sync deleted or moved away
  /** Links the documents that another computer has moved already to their files where they are now (vaultFollow.ts). */
  const readable = (path: string) => hashAt(path).catch(() => null); // (reported by the plan's own work on it, if it has any)
  const relink = async (docs: readonly CloudFile[]): Promise<void> => {
    const inPlan = (id: string) => !heldBack.has(id);
    const had = state.entries;
    const followed = await followMoves({ entries: had.filter((e) => inPlan(e.id)), cloud: docs.filter((c) => inPlan(c.id)), local, hashAt: readable, accountHash, writtenHash });
    state.entries = [...had.filter((e) => !inPlan(e.id)), ...followed.entries];
    const gone = new Set<string>();
    for (const { path, id } of followed.stale) {
      gone.add(path);
      try {
        await disk.remove(path);
        removedHere.add(path);
        report.deletedHere++;
      } catch (error) {
        // It can't go now (locked, say): both of its files stay as they are, and the link with them, until the next sync.
        report.errors.push({ action: { kind: 'deleteLocal', id, path }, message: error instanceof Error ? error.message : String(error) });
        const now = state.entries.find((e) => e.id === id)!;
        state.entries = state.entries.map((e) => (e.id === id ? had.find((h) => h.id === id)! : e));
        heldBack.add(id);
        for (const p of [path, now.path]) gone.add(p), leftAlone.add(p);
      }
    }
    if (gone.size) local = local.filter((f) => !gone.has(f.path));
  };

  // Text documents whose names the vault doesn't know, at their places on disk. Those known to be text are looked for there first, as the
  // rest goes by which file is whose; then all are, with the ones just found.
  if (codec.mapped) await relink([...kept, ...knownMapped(all, nameOf, kept, state.entries, state.mapped, codec)]);
  const mapped = codec.mapped
    ? await placeMapped({
        host: { ...host, cloud },
        all,
        nameOf,
        known: kept,
        entries: state.entries,
        local,
        scanned,
        memory: state.mapped ?? { kinds: {}, away: {} },
        step: (path) => tell({ phase: 'compare', accountDocs: report.accountDocs, folderFiles: report.folderFiles, path }),
        // With the rest of the memory as it was: this sync has not got to it.
        keep: (memory) => host.memory.save(JSON.stringify({ ...before, mapped: memory } satisfies State)),
      })
    : null;
  if (mapped) {
    kept.push(...mapped.placed);
    state.entries = mapped.entries;
    local = mapped.local;
    for (const id of mapped.held) heldBack.add(id);
    report.linked += mapped.linked;
    report.created += mapped.created;
    report.uploaded += mapped.uploaded.length;
    report.touched.push(...mapped.uploaded);
    report.deletedHere += mapped.removed.length;
    for (const { id, path, message } of mapped.errors) report.errors.push({ action: { kind: 'download', id, path }, message });
  }
  /** The name in the account of the document at `path`. */
  const nameAt = (id: string, path: string): string => mapped?.names.get(id) ?? baseName(path);
  report.skipped = all.length - kept.length;
  const localByPath = new Map(local.map((f) => [f.path, f]));

  tell({ phase: 'compare', accountDocs: report.accountDocs, folderFiles: report.folderFiles });
  state.entries = await followChanges({ entries: state.entries, cloud: kept.filter((c) => !heldBack.has(c.id)), local, hashAt: readable, accountHash, writtenHash });
  await relink(kept);
  const planned = () => state.entries.filter((e) => !heldBack.has(e.id));
  const sizes = new Map(local.map((f) => [f.path, f.size]));
  for (const path of new Set([...needsHash(local, planned()), ...mayBeRenamed(local, planned())])) {
    try {
      await hashAt(path);
    } catch {
      // It can't be read now, so whose it is can't be told: a document whose file is gone may be this one, renamed, and is not taken for deleted.
      // (The file itself is reported when its turn comes.)
      if (!state.entries.some((e) => e.path === path)) for (const e of planned()) if (!sizes.has(e.path) && e.size === sizes.get(path)) heldBack.add(e.id);
    }
  }

  const plan = planVault({ local, manifest: planned(), cloud: kept.filter((c) => !heldBack.has(c.id)), hashes, allowMassDelete: options.allowMassDelete });
  if (plan.blocked) report.blocked = plan.blocked;

  const entries = new Map(state.entries.map((e) => [e.id, e]));
  const remoteById = new Map(kept.map((c) => [c.id, c]));
  /**
   * Whether a changed file may hold another document's text by now, not an edit of its own: another computer that shares the folder may have put
   * that document's file there. So it is if what the file said is in a file nobody has, or a document new here or changed in the account
   * says what it does. Then what the account has is kept as a version before the file is saved over it.
   */
  const mayBeAnothers = async (id: string, path: string, hash: string): Promise<boolean> => {
    const was = state.entries.find((e) => e.id === id);
    const linked = new Map(state.entries.map((e) => [e.path, e.id]));
    for (const f of local) if (was && f.path !== path && f.size === was.size && !linked.has(f.path) && (await readable(f.path)) === was.hash) return true;
    const seen = new Map(state.entries.map((e) => [e.id, e.cloudUpdatedAt]));
    const extension = (p: string) => p.slice(p.lastIndexOf('.')).toLowerCase();
    const fresh = kept.filter((c) => c.id !== id && seen.get(c.id) !== c.updatedAt && extension(c.path) === extension(path));
    if (fresh.length > MOST_NEW) return true; // (too many to read)
    const says = fresh.length ? [hash, await writtenHash(path)] : [];
    for (const doc of fresh) {
      const theirs = await accountHash(doc.id); // (null, one that can't be read, is no reason: it would be one at every sync)
      if (theirs !== null && says.includes(theirs)) return true;
    }
    return false;
  };
  // A file found elsewhere than where it was left is its document's there, and what is at its old place now is not.
  for (const action of plan.actions) {
    if (action.kind !== 'moveLocal') continue;
    const entry = entries.get(action.id)!;
    if (entry.path !== action.from) entries.set(entry.id, { ...entry, path: action.from, mtimeMs: localByPath.get(action.from)!.mtimeMs });
  }
  const touched = new Set<string>(); // documents whose metadata changed in the account without their bytes
  // Paths in use, so a move or download never writes over a different file. Two that differ only in case are one place on most disks.
  const taken = new Map<string, Set<string>>();
  const take = (path: string) => void taken.set(pathKey(path), (taken.get(pathKey(path)) ?? new Set()).add(path));
  for (const path of [...local.map((f) => f.path), ...(mapped?.heldPaths ?? []), ...leftAlone]) take(path);
  /** Whether a different file than its own is where a document would be written. */
  const occupied = (path: string, own?: string) => [...(taken.get(pathKey(path)) ?? [])].some((p) => p !== own);
  for (const path of mapped?.removed ?? []) removedHere.add(path);
  const madeThere: { id: string; hash: string; version: number }[] = []; // documents this sync made in the account, and deleted there
  const trashedThere: { id: string; hash: string; version: number }[] = [];

  const record = (id: string, path: string, bytes: Uint8Array, mtimeMs: number, cloudUpdatedAt: number, hash: string, dated = entries.get(id)?.dated) =>
    entries.set(id, { id, path, hash, size: bytes.byteLength, mtimeMs, cloudUpdatedAt, ...(dated ? { dated } : {}) });
  /** Who had each place at the last sync, or was moved there by another computer (`pathKey`: two names for one place are one). */
  const former = new Map<string, Set<string>>();
  for (const [path, id] of [...before.entries, ...state.entries].map((e) => [e.path, e.id] as const)) former.set(pathKey(path), (former.get(pathKey(path)) ?? new Set()).add(id));
  /**
   * A document gets a place that another one had: another computer sharing the folder may still take what is written there for a change to that
   * one, so its text is kept as a version first. That computer can't tell, once the document is renamed back; one changed since, it can. If it
   * can't be kept now (the account has no room for versions), that is no reason to hold up the rest.
   */
  async function keepFormer(id: string, path: string): Promise<void> {
    for (const other of former.get(pathKey(path)) ?? []) {
      if (other === id || !nameOf.has(other)) continue;
      try {
        await cloud.keepVersion(other);
      } catch (error) {
        if (error instanceof Error && error.name === 'SyncAbandoned') throw error;
        if ((error as { status?: number }).status !== 404) continue; // (one with no file in the account has no text to keep)
      }
      former.get(pathKey(path))!.delete(other);
    }
  }
  /** Dates a file the sync just wrote. Null when it can't be: the file keeps the date the disk gave it, and is not `dated`. */
  const date = async (path: string, times: { created?: number; modified?: number }): Promise<number | null> => (disk.setTimes ? disk.setTimes(path, times).catch(() => null) : null);

  async function run(action: VaultAction): Promise<void> {
    switch (action.kind) {
      case 'download': {
        const name = nameAt(action.id, action.path);
        const existing = entries.get(action.id);
        if (occupied(action.path, existing?.path)) throw new Error(`a different file is already at ${action.path}`);
        let file = mapped?.files.get(action.id) ?? accountFiles.get(action.id) ?? null;
        try {
          file ??= await codec.toFile(await cloud.download(action.id), name);
        } catch (error) {
          // The account lists the document but has no file for it: nothing to copy, and no reason to stop the others.
          if ((error as { status?: number }).status === 404) {
            report.missing.push(action.path);
            return;
          }
          throw error;
        }
        if (!file) {
          report.skipped++;
          return;
        }
        // The same file (only what the account keeps beside it changed, such as a CSV's column widths): it is left as it is, so nothing watching the folder sees a change.
        const hash = await host.hash(file);
        const same = existing?.path === action.path && existing.hash === hash && localByPath.has(action.path);
        const remote = remoteById.get(action.id);
        if (!same) await keepFormer(action.id, action.path);
        let mtime = same ? existing.mtimeMs : await disk.write(action.path, file);
        let dated = same ? existing.dated : undefined;
        if (!same) {
          // Made when the account made it. Changed when the account changed it, unless the bytes are the ones it had (a document
          // moved or renamed in the account, whose time there moves too): then it keeps the time it had.
          const after = await date(action.path, { created: remote?.createdAt, modified: existing?.hash === hash ? existing.mtimeMs : remote?.updatedAt });
          if (after !== null) [mtime, dated] = [after, remote?.createdAt !== undefined];
        }
        take(action.path);
        record(action.id, action.path, file, mtime, remote?.updatedAt ?? 0, hash, dated);
        report.downloaded++;
        return;
      }
      case 'upload': {
        const file = await disk.read(action.path);
        if (action.unlinked) {
          // A file that was there before the vault knew this document (a folder used signed out, or new to this computer). When it is
          // what the account would write, the two are only linked: no upload, and no version of an unchanged document. Any doubt (no
          // copy, a format the vault doesn't write) uploads as before; the file still wins.
          const remote = remoteById.get(action.id);
          const ours = await cloud
            .download(action.id)
            .then((stored) => codec.toFile(stored, baseName(action.path)))
            .catch(() => null);
          const hash = await host.hash(file);
          if (ours && remote && (await host.hash(ours)) === hash) {
            record(action.id, action.path, file, localByPath.get(action.path)?.mtimeMs ?? 0, remote.updatedAt, hash);
            report.linked++;
            return;
          }
        }
        const name = nameAt(action.id, action.path);
        const previous = codec.keepsLayout?.(name) ? await cloud.download(action.id).catch(() => undefined) : undefined;
        const stored = await codec.fromFile(file, name, previous);
        if (action.keepCloudVersion || (await mayBeAnothers(action.id, action.path, await host.hash(file)))) await cloud.keepVersion(action.id);
        const { updatedAt } = await cloud.replace(action.id, stored);
        record(action.id, action.path, file, localByPath.get(action.path)?.mtimeMs ?? 0, updatedAt, await host.hash(file));
        touched.delete(action.id); // (its time is known: the one it was saved at)
        report.uploaded++;
        report.touched.push(action.id);
        return;
      }
      case 'create': {
        const file = await disk.read(action.path);
        // The file of a mapped document deleted in the account, but changed here, is made again under that document's own name.
        const name = state.entries.find((e) => e.path === action.path)?.name ?? baseName(action.path);
        const made = await cloud.create(directoryOf(action.path), name, await codec.fromFile(file, name));
        const hash = await host.hash(file);
        record(made.id, action.path, file, localByPath.get(action.path)?.mtimeMs ?? 0, made.updatedAt, hash);
        madeThere.push({ id: made.id, hash, version: made.updatedAt });
        report.created++;
        return;
      }
      case 'renameCloud': {
        // Already there if its folder was moved whole (`folderMoves`): only the memory of it follows.
        const entry = entries.get(action.id)!;
        const own = mapped?.names.get(action.id);
        const name = entry.name === undefined ? baseName(action.to) : nameFromFile(baseName(action.to), own === undefined ? [entry.name] : [own, entry.name], codec);
        // (A mapped document that another computer sharing the folder has renamed already is where it goes.)
        if (follow(action.from) !== action.to && !(own === name && remoteById.get(action.id)?.path === action.to)) await cloud.place(action.id, directoryOf(action.to), name);
        if (codec.mapped?.(name)) mapped?.names.set(action.id, name);
        else mapped?.names.delete(action.id);
        // Changed as well, it is still to be saved: should that fail, the next sync has to see it.
        entries.set(action.id, { ...entry, path: action.to, mtimeMs: hashes.get(action.to) === entry.hash ? (localByPath.get(action.to)?.mtimeMs ?? entry.mtimeMs) : -1 });
        // (Edited in the account too: that is still to come here.)
        if (remoteById.get(action.id)?.updatedAt === entry.cloudUpdatedAt) touched.add(action.id);
        report.renamed++;
        report.touched.push(action.id);
        // A new extension is a new format: the account's copy has to be written in it, or it would keep the old one's extras.
        const extension = (n: string) => n.slice(n.lastIndexOf('.'));
        if (codec.kept(name) && extension(name) !== extension(entry.name ?? baseName(action.from))) {
          await run({ kind: 'upload', id: action.id, path: action.to, keepCloudVersion: true });
        }
        return;
      }
      case 'moveLocal': {
        if (occupied(action.to, action.from)) throw new Error(`a different file is already at ${action.to}`);
        await keepFormer(action.id, action.to);
        // Only its case (or how an accent is written) changes: where that is one file, the old name goes first, or removing it would remove what was just written.
        if (await sameFile(action)) return rewrite([action]);
        const mtime = await disk.write(action.to, await disk.read(action.from));
        await disk.remove(action.from);
        await movedTo(action, mtime);
        return;
      }
      case 'deleteLocal':
        await disk.remove(action.path);
        taken.get(pathKey(action.path))?.delete(action.path);
        removedHere.add(action.path);
        entries.delete(action.id);
        report.deletedHere++;
        return;
      case 'deleteCloud': {
        await cloud.trash(action.id);
        const gone = entries.get(action.id);
        if (gone) trashedThere.push({ id: action.id, hash: gone.hash, version: gone.cloudUpdatedAt });
        entries.delete(action.id);
        report.trashed++;
        report.touched.push(action.id);
        return;
      }
      case 'leave': {
        const entry = entries.get(action.id)!;
        entries.delete(action.id);
        // One the vault knows by now (renamed in the app since) has no reason to stay out: the next sync writes it again.
        if (mapped?.names.has(action.id)) mapped.memory.away[action.id] = { at: remoteById.get(action.id)!.updatedAt, place: remoteById.get(action.id)!.path, entry };
        return;
      }
      case 'forget':
        entries.delete(action.id);
        return;
      case 'removeFolder':
        await cloud.removeFolder(action.id);
        report.foldersRemoved++;
        return;
      case 'makeFolder':
        if (action.where === 'local') return void (await disk.makeFolder!(action.path));
        await cloud.makeFolder(action.path.split('/'));
        report.foldersMade++;
        return;
      case 'removeLocalFolder':
        if (!(await disk.removeFolder!(action.path))) leftHere.add(action.path);
        return;
      case 'moveFolder':
        // Not done here (see `VaultCloud.moveFolder`): its documents are moved one by one instead.
        if (!(await cloud.moveFolder!(action.from.split('/'), action.to.split('/')))) return;
        movedFolders.push({ from: action.from, to: action.to });
        report.foldersMoved++;
        return;
    }
  }
  /** A document's file is where it goes now: its link follows, and it keeps its dates (moving a file changes neither when it was made nor when it was last changed). */
  async function movedTo({ id, from, to }: MoveLocal, written: number): Promise<void> {
    const entry = entries.get(id)!;
    const remote = remoteById.get(id);
    const after = await date(to, { created: remote?.createdAt, modified: entry.mtimeMs });
    const dated = after !== null ? remote?.createdAt !== undefined : entry.dated;
    removedHere.add(from);
    taken.get(pathKey(from))?.delete(from);
    take(to);
    // (Changed in the account too, that is still to come: should it fail, the next sync has to see it.)
    entries.set(id, { ...entry, path: to, mtimeMs: after ?? written, ...(dated ? { dated } : {}) });
    report.movedHere++;
  }
  /**
   * Moves files whose old and new places are the same ones (documents that swapped names, or one whose name changed only in case): read,
   * taken out and written again. Their links are let go of first (`letGo`), so were the app to end in between, a document would be compared
   * with what is there, or written again, and not taken for changed or deleted.
   */
  async function rewrite(moves: readonly MoveLocal[]): Promise<void> {
    const files: Uint8Array[] = [];
    for (const { from } of moves) files.push(await disk.read(from));
    await letGo(moves);
    const written: number[] = [];
    try {
      for (const { from } of moves) await disk.remove(from);
      for (const [i, { to }] of moves.entries()) written.push(await disk.write(to, files[i]!));
    } catch (error) {
      // Put back as they were. One that can't be has no file here, and so no link: it is written again, not taken for deleted.
      for (const [i, { id, from }] of moves.entries()) await disk.write(from, files[i]!).catch(() => entries.delete(id));
      throw error;
    }
    for (const [i, move] of moves.entries()) await movedTo(move, written[i]!);
  }
  /** Whether a move's two names are one file on this disk: with no other file at the new name (`occupied`), it is read under both. */
  async function sameFile({ from, to }: MoveLocal): Promise<boolean> {
    if (pathKey(from) !== pathKey(to)) return false;
    return disk.read(to).then(
      () => true,
      () => false,
    );
  }
  /** Moves that will be rewritten, in turn. */
  const toRewrite: MoveLocal[] = [];
  const unlinked = new Set<string>();
  /** Saves the memory without the links of these, and of the next ones to be rewritten: each save is of the whole memory. */
  async function letGo(moves: readonly MoveLocal[]): Promise<void> {
    if (moves.every((m) => unlinked.has(m.id))) return;
    const from = toRewrite.indexOf(moves[0]!);
    for (const { id } of [...moves, ...(from < 0 ? [] : toRewrite.slice(from, from + REWRITE_AT_ONCE))]) unlinked.add(id);
    // (Those rewritten already are where they belong, so they need no link to be found again.)
    await host.memory.save(JSON.stringify({ ...before, entries: before.entries.filter((e) => !unlinked.has(e.id)) } satisfies State));
  }
  /** Folders removed from the account that still hold something in the vault, so they stay here (see `mirrorFolders`). */
  const leftHere = new Set<string>();
  /** Folders moved in the account, whole, by this sync (see `folderMoves`). */
  const movedFolders: { from: string; to: string }[] = [];

  const attempt = (action: VaultAction): Promise<boolean> =>
    run(action).then(
      () => true,
      (error) => {
        report.errors.push({ action, message: error instanceof Error ? error.message : String(error) });
        return false;
      },
    );

  // Folders moved or renamed in the vault are moved in the account whole, before their documents, so the folder stays the same one
  // (its shares and links with it) and what is in it moves at once. Each document's own rename then finds it already in place.
  const onDisk = new Set([...foldersOf(scanned.map((f) => f.path)), ...(diskFolders ?? [])]);
  const renames = plan.actions.filter((a): a is Extract<VaultAction, { kind: 'renameCloud' }> => a.kind === 'renameCloud');
  if (cloud.moveFolder && renames.length) {
    for (const move of folderMoves(renames, new Set(folderPaths(listing.folders).values()), onDisk)) {
      tell({ phase: 'apply', accountDocs: report.accountDocs, folderFiles: report.folderFiles, done: 0, total: plan.actions.length, path: move.to });
      await attempt({ kind: 'moveFolder', ...move });
    }
  }
  /** Where a path in the account (a document's, or a folder's) is now, after the folder moves above. */
  function follow(path: string): string {
    const move = movedFolders.find((m) => path === m.from || path.startsWith(`${m.from}/`));
    return move ? move.to + path.slice(move.from.length) : path;
  }
  // What the plan placed by the account's old paths (a document new there, one moved there) goes where its folder is now.
  const placed = plan.actions.map((a): VaultAction => (a.kind === 'download' ? { ...a, path: follow(a.path) } : a.kind === 'moveLocal' ? { ...a, to: follow(a.to) } : a));

  const { first, rings, then } = orderMoves(placed, pathKey);
  const jobs: { action: VaultAction; ring?: MoveLocal[] }[] = [...first.map((action) => ({ action })), ...rings.map((ring) => ({ action: ring[0]!, ring })), ...then.map((action) => ({ action }))];
  for (const { action, ring } of jobs) if (ring) toRewrite.push(...ring);
    else if (action.kind === 'moveLocal' && pathKey(action.from) === pathKey(action.to)) toRewrite.push(action);
  /** Documents whose changed file could not be saved: it stays where it is, as a move would make it look saved. */
  const unsaved = new Set<string>();

  let done = 0;
  let inARow = 0;
  for (const { action, ring } of jobs) {
    if (inARow >= GIVE_UP_AFTER) {
      report.gaveUp = inARow;
      break;
    }
    const path = 'path' in action ? action.path : 'to' in action ? action.to : undefined;
    tell({ phase: 'apply', accountDocs: report.accountDocs, folderFiles: report.folderFiles, done, total: jobs.length, path, failed: report.errors.length, lastError: report.errors.at(-1)?.message });
    done++;
    if (action.kind === 'moveLocal' && (ring ?? [action]).some((m) => unsaved.has(m.id))) continue;
    try {
      if (ring) {
        for (const { id, to } of ring) await keepFormer(id, to);
        await rewrite(ring);
      } else await run(action);
      inARow = 0;
    } catch (error) {
      inARow++;
      if (action.kind === 'upload') unsaved.add(action.id);
      report.errors.push({ action, message: error instanceof Error ? error.message : String(error) });
    }
  }

  const replaced = pairReplaced(trashedThere, madeThere);
  if (replaced.length) report.replaced = replaced;

  // Files linked before files were dated (or by a shell that couldn't date them) get the account's creation date, once. Only that
  // date: the modification time is the file's own, and the sync tells edits by it. A file made here keeps its own creation date,
  // which is earlier than the account's. One that isn't there now (a failed action) is tried again next time.
  for (const entry of entries.values()) {
    const created = remoteById.get(entry.id)?.createdAt;
    if (entry.dated || created === undefined || !disk.setTimes) continue;
    let after: number | null;
    reading(entry.path);
    try {
      after = await disk.setTimes(entry.path, { created });
    } catch {
      continue;
    }
    if (after === null) break; // this shell can't date files
    entries.set(entry.id, { ...entry, dated: true });
  }

  // Renaming or moving a document in the account changes its time there too; take the new one, or the next sync would download it again.
  if (touched.size) {
    try {
      const fresh = new Map((await cloud.list()).docs.map((d) => [d.id, d.updatedAt]));
      for (const id of touched) {
        const entry = entries.get(id);
        const updatedAt = fresh.get(id);
        if (entry && updatedAt !== undefined) entries.set(id, { ...entry, cloudUpdatedAt: updatedAt });
      }
    } catch {
      /* the next sync downloads it once more: wasteful, not wrong */
    }
  }

  // Folders removed from the vault (deleted, or renamed: their files are in the new one by now) go from the account once empty there.
  // Only those the vault had at the last sync: with no memory of folders yet, nothing is removed. One that is not removed yet
  // (it still holds documents, say a held-back delete's, or the account could not be reached) is looked at again next time.
  // The folders remembered from the last sync, where the folder moves above took them: a folder moved whole is not one removed
  // from the vault and made in it, and an empty one deleted inside it while it moved is removed from the account, not brought back.
  if (movedFolders.length && state.folders) state.folders = [...new Set(state.folders.map(follow))];
  const stillGone = new Set((state.folders ?? []).filter((path) => !onDisk.has(path)));
  // With the vault's folders listed, the two sides have the same folders, empty ones included (`mirrorFolders`).
  let mirrored: string[] | null = null;
  if (stillGone.size || diskFolders) {
    try {
      const after = await cloud.list();
      // The first sync to do so, of a vault synced before, takes the account's folders the vault does not have for removed from
      // it: until then only folders that held files were written, so one missing here was removed from the vault or emptied in it.
      // Only those inside a folder the vault had: one elsewhere may be new, made on another device or in the app since this one's
      // last sync, and is brought here instead (an empty folder that comes back is better than one that is lost).
      const firstMirror = !!diskFolders && !state.mirrored && saved?.account === host.account;
      const had = state.folders ?? [];
      const insideHad = (path: string) => had.some((p) => path.startsWith(`${p}/`));
      const missing = firstMirror ? [...folderPaths(after.folders).values()].filter((path) => !onDisk.has(path) && insideHad(path)) : [];
      const removed = new Set<string>();
      for (const { id, path } of vanishedFolders([...stillGone, ...missing], onDisk, after.docs, after.folders)) {
        if (await attempt({ kind: 'removeFolder', id, path })) {
          stillGone.delete(path);
          removed.add(id);
        }
      }
      const inAccount = new Set(folderPaths(after.folders.filter((f) => !removed.has(f.id))).values());
      for (const path of stillGone) if (!inAccount.has(path)) stillGone.delete(path);
      if (diskFolders) mirrored = await mirrorFolders(new Set(state.folders ?? []), onDisk, inAccount, stillGone);
    } catch {
      /* the account could not be listed: try again next time */
    }
  }

  /**
   * Gives each side the folders the other has, empty ones too, and returns the folders the vault has now that the account has
   * as well (with those left on one side on purpose), to remember for the next sync. `remembered` is what both had at the last
   * sync, so a folder only one side has now was either made there (and is made on the other side) or removed from the other
   * (and is removed here too, if nothing is left in it).
   */
  async function mirrorFolders(remembered: ReadonlySet<string>, onDisk: ReadonlySet<string>, inAccount: Set<string>, stillGone: ReadonlySet<string>): Promise<string[]> {
    const depth = (path: string) => path.split('/').length;
    for (const path of [...remembered].filter((p) => onDisk.has(p) && !inAccount.has(p)).sort((a, b) => depth(b) - depth(a))) {
      await attempt({ kind: 'removeLocalFolder', path });
    }
    // A name the account would spell differently (`a:b` is `a_b` there) would be made again on every sync: such a folder is left out.
    const spelledAlike = (path: string) => path.split('/').every((name) => safeName(name) === name);
    // Nor is a folder where an encrypted folder would be: it is the one the vault had before it was encrypted (its files are gone).
    const encrypted = (path: string) => encryptedPaths.some((e) => path === e || path.startsWith(`${e}/`));
    for (const path of [...onDisk].filter((p) => !remembered.has(p) && !inAccount.has(p) && spelledAlike(p) && !encrypted(p)).sort((a, b) => depth(a) - depth(b))) {
      if (await attempt({ kind: 'makeFolder', path, where: 'cloud' })) inAccount.add(path);
    }
    // In the account and not here: new there, or emptied by this sync's moves and deletes (a file's folder goes with its last file).
    const here = new Set((await disk.folders!()) ?? []);
    const inGone = (path: string) => [...foldersOf([path]), path].some((p) => stillGone.has(p));
    for (const path of [...inAccount].filter((p) => !here.has(p) && !inGone(p)).sort((a, b) => depth(a) - depth(b))) {
      if (await attempt({ kind: 'makeFolder', path, where: 'local' })) here.add(path);
    }
    // What the disk lists now, not what was asked for: on a disk that ignores case, making "notes" beside "Notes" makes
    // nothing, and remembering it would take it for removed from the vault next time.
    const listed = new Set((await disk.folders!()) ?? [...here]);
    return [...inAccount].filter((p) => listed.has(p));
  }

  if (mapped) {
    // A document that was to take a mapped one's place but could not be written: the file there is still the mapped one's.
    const paths = new Set([...entries.values()].map((e) => e.path));
    for (const entry of mapped.givenUp) {
      if (paths.has(entry.path)) continue;
      entries.set(entry.id, entry); // (even one linked to a file at a new place since: that is found again next time)
      delete mapped.memory.away[entry.id];
    }
    for (const [id, { name: _, ...entry }] of entries) {
      if (heldBack.has(id)) continue;
      const name = mapped.names.get(id);
      entries.set(id, name === undefined ? entry : { ...entry, name });
    }
    for (const id of Object.keys(mapped.memory.away)) if (entries.has(id)) delete mapped.memory.away[id];
    state.mapped = mapped.memory;
  }
  state.entries = [...entries.values(), ...held];
  const filesNow = [...scanned.map((f) => f.path).filter((path) => !removedHere.has(path)), ...state.entries.map((e) => e.path)];
  if (mirrored) state.mirrored = true;
  // Not compared this time (the account could not be listed): what was remembered stays, so no folder is taken for new or removed.
  const known = mirrored ?? [...foldersOf(filesNow), ...(diskFolders && state.mirrored ? (state.folders ?? []) : [])];
  state.folders = [...new Set([...known, ...leftHere, ...stillGone])].sort();
  await host.memory.save(JSON.stringify(state));
  if (folderState?.account !== host.account || folderState.entries.length) {
    await disk.write(STATE_PATH, new TextEncoder().encode(JSON.stringify({ version: 1, account: host.account, entries: [] } satisfies State)));
  }
  return report;
}

/**
 * Documents deleted and made again with the same bytes in one sync (`SyncReport.replaced`): a hash that only one deleted document and
 * one new one have. Any other (two alike on a side) is left as it is, rather than guessed at.
 */
export function pairReplaced(trashed: readonly { id: string; hash: string; version: number }[], made: readonly { id: string; hash: string; version: number }[]): NonNullable<SyncReport['replaced']> {
  const once = <T extends { hash: string }>(list: readonly T[]) => {
    const counts = new Map<string, number>();
    for (const item of list) counts.set(item.hash, (counts.get(item.hash) ?? 0) + 1);
    return new Map(list.filter((item) => counts.get(item.hash) === 1).map((item) => [item.hash, item] as const));
  };
  const gone = once(trashed);
  return [...once(made).values()].flatMap((m) => {
    const t = gone.get(m.hash);
    return t ? [{ from: t.id, fromVersion: t.version, to: m.id, toVersion: m.version }] : [];
  });
}
