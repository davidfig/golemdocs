// Runs one sync of the vault: reads the folder and the account, asks `planVault` what to do, does it, and records
// what it did in this computer's memory of the vault (`VaultMemory`) so the next sync can tell an edit from a file that
// was only touched. The folder itself keeps only whose it is (`.golemdocs/state.json`), because it may be shared with other
// computers (iCloud Drive, Dropbox...) that link its files to documents of their own.
//
// Everything outside (the disk, the account, the converter, hashing) comes in through `VaultHost`, so the whole
// sync runs in tests against in-memory stand-ins. One action failing is reported and the rest carry on; what failed
// is still different from the manifest, so the next sync tries it again.

import { t } from '../i18n/index.ts';
import { playsInPlace } from '../media/mediaFiles.ts';
import { asOnDisk, diskIgnoresCase } from './vaultFolderCase.ts';
import { withoutOwnSpelling } from '../formats/wdoc.ts';
import { CACHE_BYTES, knownMapped, nameFromFile, placeMapped, type MappedMemory } from './vaultMapped.ts';
import { followChanges, followMoves, MOST_NEW } from './vaultFollow.ts';
import { cloudPaths, folderMoves, folderPaths, foldersOf, mayBeRenamed, needsHash, orderMoves, pathKey, planVault, safeName, vanishedFolders, type CloudDoc, type CloudFile, type CloudFolder, type LocalFile, type ManifestEntry, type VaultAction, type VaultPlan, type Watched } from './vaultPlan.ts';
import { allFound, guards, heldLookup, newFolderOf, within, type Held, type HeldAnswer, type HeldFile, type Watch } from './vaultHeld.ts';
import { isUnder, leftIn, removeSaved, type Left } from './vaultRemoval.ts';

/** Files that are taken out and written again under one save of the memory (`letGo`). */
const REWRITE_AT_ONCE = 100;

/** A file bigger than this is not kept to merge from (as a document that big isn't merged elsewhere either: storage/local.ts, "Synced base"). */
const MOST_TO_MERGE = 2 * 1024 * 1024;
/** Files read in one sync only to be kept to merge from (a vault synced before they were); the rest wait for the next ones. */
const BASES_AT_ONCE = 500;
/** A link's `cloudUpdatedAt` while what the account has is still to be written to the file: the next sync takes the document for changed. */
const STILL_TO_COME = -2;
/**
 * A file that changed while its document did is left alone this long (milliseconds) before anything is made of the two, as a program may still be
 * writing it: each time would make one more version or conflicted copy. Longer once that has happened. The person hears of a file never left alone.
 */
const QUIET_MS = 5000;
const QUIET_AGAIN_MS = 60_000;
export const TELL_WAITING_MS = 120_000;
/** The most that counts of the time between two looks at such a file: the computer may have slept, or the app been closed. */
const LOOK_MS = 30_000;

/** Failures in a row after which a sync stops: a bad file is skipped, but every file failing is a problem to show now. */
const GIVE_UP_AFTER = 5;

/** In the folder: which account the vault belongs to, with no entries. Before the memory moved to `VaultMemory` it held the
 * whole manifest, which a computer with no memory of its own still takes in once (see `adoptable`). */
export const STATE_PATH = '.golemdocs/state.json';

/** The `account` of a vault kept while nobody is signed in (its documents are the ones saved in this browser). */
export const GUEST_ACCOUNT = '@guest';

/** Whether the file at `path` came from outside (`VaultHost.outside`): asked before it is sent, as the account is told with the save itself. */
export const fromOutside = async (host: VaultHost, path: string, id?: string): Promise<boolean> => (await host.outside?.(path, id).catch(() => false)) ?? false;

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
   * would be, so a folder of that name on disk is not made in the account; `tops` are they and those decrypted into the vault, by id.
   */
  list(): Promise<{ docs: CloudDoc[]; folders: CloudFolder[]; encrypted?: string[]; notes?: { path: string; text: string }[]; encryptedPaths?: string[]; decryptedPaths?: string[]; tops?: { id: string; path: string }[] }>;
  download(id: string): Promise<Uint8Array>;
  /** Replaces a document's bytes (`outside`, here and below: they came from outside, `VaultHost.outside`). With `expected`, the version these were made from, it fails if the account has another by now. */
  replace(id: string, bytes: Uint8Array, expected?: number, outside?: boolean): Promise<{ updatedAt: number }>;
  /**
   * Makes a "(conflicted copy)" of a document with these bytes, in the same folder, encrypted if the document is: for a file that changed
   * while its document did, when the two can't be merged.
   */
  createCopy(id: string, bytes: Uint8Array, outside?: boolean): Promise<{ id: string; name: string; updatedAt: number }>;
  /** What `createCopy` calls the copy of a document with this name. */
  copyName(name: string): string;
  /** The version a document had when the account was last listed, for one that isn't in the listing (an encrypted one). */
  version?(id: string): number | undefined;
  /** Whether a document is encrypted in the account: then no readable text of it is kept in the vault's memory. */
  sealed?(id: string): boolean;
  /** Makes an encrypted document in the encrypted folder with this id, listed or not. Fails while it is locked. */
  createIn?(folderId: string, name: string, bytes: Uint8Array, outside?: boolean): Promise<{ id: string; updatedAt: number }>;
  /** Makes a document in the folder named by `directory` (made if missing); `of`: from the file of this one, which was deleted there. */
  create(directory: string[], name: string, bytes: Uint8Array, of?: string, outside?: boolean): Promise<{ id: string; updatedAt: number }>;
  /**
   * Renames and/or moves a document. Where that is a save, giving it a new time: that time, or null when the document may have had more than
   * was listed. Nothing where its time stays as it was.
   */
  place(id: string, directory: string[], name: string): Promise<{ updatedAt: number } | null | void>;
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
  /** Whether a file with this name can be merged with its document when both changed. Missing: none can. */
  merges?(name: string): boolean;
  /** What the account should store with both sides' changes (`base`: the file as both last had it; `theirs`: as stored), or null when they can't be merged. */
  merge?(base: Uint8Array, mine: Uint8Array, theirs: Uint8Array, name: string): Promise<Uint8Array | null>;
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
  /**
   * The files as last synced, by hash: what a merge starts from when a file and its document both changed. Only those that can be merged, and
   * of no encrypted document. Missing where none are kept: then the two are kept apart.
   */
  baseKeys?(): Promise<string[]>;
  base?(hash: string): Promise<Uint8Array | null>;
  keepBase?(hash: string, bytes: Uint8Array): Promise<void>;
  dropBases?(hashes: readonly string[]): Promise<void>;
}

export interface VaultHost {
  disk: VaultDisk;
  memory: VaultMemory;
  cloud: VaultCloud;
  codec: VaultCodec;
  /** Hex SHA-256. */
  hash(bytes: Uint8Array): Promise<string>;
  /** The time now, as files are dated (`Date.now`, if missing). */
  now?(): number;
  /**
   * Whether the file at `path` is an HTML page that was downloaded (the system's mark), which isn't the person's own until they say so
   * (docs/html-pages.md §1); not if they accepted that mark for document `id`.
   */
  outside?(path: string, id?: string): Promise<boolean>;
  /** The signed-in account, or `GUEST_ACCOUNT`. A vault belongs to one account; another's files are never mixed in. */
  account: string;
}

interface State extends Watch {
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
  /** The encrypted folders decrypted into the vault at the last sync (their vault paths). */
  decrypted?: string[];
  /**
   * Those that no longer are, with files left in them (`SyncReport.left`) that the person hasn't been told of yet: kept here, so a sync that
   * nobody waited for, or a quit before they were told, doesn't end it.
   */
  untold?: string[];
  /** Files of encrypted documents that still can't be put away (`held` in `syncVault`), in none of those folders, that the person hasn't been told of yet; and those they have. */
  untoldFiles?: string[];
  toldFiles?: string[];
  /** Files of encrypted documents that the last sync tried to put away and couldn't. */
  refused?: string[];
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
  /** Files that changed while their documents did, and couldn't be merged with them: the file's text is in the document called `copy` now. */
  conflicts: { name: string; copy: string }[];
  /** Files that changed while their documents did, and are still being written (for how long, in ms, that has gone on): the next sync is to look at them again soon. Missing when there are none. */
  waiting?: { name: string; waited: number }[];
  /** What is still there, readable, of encrypted folders no longer decrypted into the vault, and of other encrypted documents, until the person has been told (`told`). Missing when nothing is. */
  left?: Left;
  /** More may be left than `left` says: the folders couldn't be looked at, or a file was refused for the first time and may go at the next sync. */
  leftUnsure?: boolean;
  /** Files that may be readable ones of an encrypted folder, so they were not sent (vaultHeld.ts). Missing when there are none. */
  held?: Held;
  /** For the copies of shared folders (vaultShared.ts), whose own syncs come next: the app had ended with an encrypted folder still decrypted into the vault, one is now, and the files held here before or now. */
  watch?: { unclean: boolean; open: boolean; deleted: boolean; held: readonly HeldFile[] };
  /** Files the person said are an encrypted folder's that couldn't be encrypted into it, and why: they stay held. */
  notEncrypted?: { path: string; message: string }[];
  /** Files of encrypted folders that aren't decrypted into the vault that are still there, readable, whether the person was told or not. Missing when there are none. */
  readable?: string[];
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

/** What `readableIn` answers. */
export interface Readable {
  /** Whose the vault is (null: no sync has remembered anything). */
  account: string | null;
  /** Whether anything is remembered that may be such a file, found or not. */
  any: boolean;
  /** Files in the folders that were decrypted into the vault at the last sync. */
  open: string[];
  /** Files held, or in a place that an encrypted folder has or had, or of encrypted documents that couldn't be put away. */
  other: string[];
}

/**
 * Which of these files are, or may be, readable ones of encrypted folders, going by the vault's memory alone (`text`): no account is needed, nor
 * whose it is. `files` null: the folder can't be looked at, so the files it is known to have had.
 */
export function readableIn(text: string | null, files: readonly { path: string }[] | null): Readable {
  const state = parseState(text);
  if (!state) return { account: null, any: false, open: [], other: [] };
  const single = [...(state.held ?? []).map((h) => h.path), ...(state.refused ?? []), ...(state.untoldFiles ?? []), ...(state.toldFiles ?? [])];
  const opened = state.decrypted ?? [];
  const places = (state.guarded ?? []).map((g) => g.path);
  const paths = files?.map((f) => f.path) ?? [...new Set([...state.entries.map((e) => e.path), ...single])];
  const keys = new Set(single.map(pathKey));
  const open = paths.filter((path) => within(path, opened, pathKey));
  const other = paths.filter((path) => !open.includes(path) && (keys.has(pathKey(path)) || within(path, places, pathKey)));
  return { account: state.account, any: opened.length + places.length + single.length > 0, open: open.sort(), other: other.sort() };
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

export interface SyncOptions {
  allowMassDelete?: boolean;
  settle?: boolean;
  /** The `folders` of a `left` that the person has been told of. */
  told?: readonly string[];
  /** This page load, by any name of its own (`Watch.run`). */
  run?: string;
  /** For a copy of a shared folder, whose listing doesn't say so: a folder is decrypted into the vault now, or was when the app ended. */
  open?: boolean;
  unclean?: boolean;
  /** Nor why none is any more: it was deleted from the account, not locked. */
  deleted?: boolean;
  /** Files held elsewhere in the vault, one of which may have been moved here. */
  heldElsewhere?: readonly HeldFile[];
  /** What the person said of held files, and the ones they put off, by path. */
  answers?: ReadonlyMap<string, HeldAnswer>;
  putOff?: readonly string[];
  /** For a copy of a shared folder: makes a document in the person's own encrypted folder (`VaultCloud.createIn`). */
  createIn?: VaultCloud['createIn'];
  progress?: (progress: SyncProgress) => void;
}

export async function syncVault(host: VaultHost, options: SyncOptions = {}): Promise<SyncReport> {
  const report: SyncReport = { accountDocs: 0, folderFiles: 0, downloaded: 0, uploaded: 0, linked: 0, created: 0, renamed: 0, movedHere: 0, deletedHere: 0, trashed: 0, foldersRemoved: 0, foldersMade: 0, foldersMoved: 0, skipped: 0, errors: [], touched: [], conflicts: [], missing: [] };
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
  const state: State = saved && saved.account === host.account ? { ...saved } : { version: 1, account: host.account, entries: [], ...(saved && watchOf(saved)) };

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

  /**
   * Whether the file at `path` is still the one the sync goes by (null: that there is none), read right before it is written over or removed: the
   * folder was listed at the start, and what someone typed in a file since must not be lost.
   */
  async function still(path: string, hash: string | null): Promise<boolean> {
    if (hash !== null) return (await host.hash(await disk.read(path))) === hash;
    try {
      await disk.read(path);
      return false;
    } catch (error) {
      unlessAbandoned(error);
      // Nothing there, says the system (2: no such file; 3: on Windows, no such folder). Anything else may be a file that can't be read now, and one
      // under the name in other capitals is the same file on most disks.
      if (/\(os error [23]\)/.test(error instanceof Error ? error.message : String(error))) return true;
      return !(await disk.scan()).some((f) => pathKey(f.path) === pathKey(path));
    }
  }

  /** What documents that may have changed are as files (null: that can't be told), and which version of each the account has. */
  const accountHashes = new Map<string, string | null>();
  const versions = new Map(all.map((c) => [c.id, c.updatedAt]));

  /** Whether a document's file can't wait: the keys that its changes are to be encrypted with are about to go (`settle`). */
  const atOnce = (id: string): boolean => !!options.settle && (!!cloud.sealed?.(id) || !!listing.encrypted?.includes(id));

  /**
   * Whether a changed file is still being written, so that nothing is made of what it says now (`QUIET_MS`) and it is looked at again soon. Goes by
   * how long this computer has seen the same file there, not by the file's own date. Answers what is now known of it, to be remembered.
   */
  function beingWritten(was: ManifestEntry, name: string, hash: string): { waits: boolean; watched: Watched } {
    const now = host.now?.() ?? Date.now();
    const before = was.watched;
    const { mtimeMs = 0, size } = scanned.find((f) => f.path === was.path) ?? {};
    const passed = before ? Math.min(Math.max(now - before.at, 0), LOOK_MS) : 0;
    const quiet = before?.hash === hash && before.mtimeMs === mtimeMs ? before.quiet + passed : 0;
    const read = accountHashes.get(was.id);
    const theirs = read ? { updatedAt: versions.get(was.id)!, hash: read } : before?.theirs;
    const watched: Watched = { hash, size, mtimeMs, at: now, quiet, ...(theirs && { theirs }) };
    if (atOnce(was.id) || quiet >= (was.cloudUpdatedAt === STILL_TO_COME ? QUIET_AGAIN_MS : QUIET_MS)) return { waits: false, watched };
    return { waits: true, watched: waitFor(was, name, { ...watched, waited: before?.waited === undefined ? 0 : before.waited + passed }) };
  }

  /** Reports a file that waits. */
  function waitFor(was: ManifestEntry, name: string, watched: Watched): Watched {
    const { waited = 0 } = watched;
    (report.waiting ??= []).push({ name, waited });
    if (waited >= TELL_WAITING_MS) report.errors.push({ action: { kind: 'upload', id: was.id, path: was.path, keepCloudVersion: true }, message: t('vault.stillWritten', { name }) });
    return { ...watched, waited };
  }

  /**
   * What a changed file and its document make when the document may have changed too: null when it didn't, but for what the file can't hold,
   * so the file goes in as it is. Else `theirs`, the document's file now (null: it can't be one), and `merged`, what the account should store with both changes (null:
   * it has the file's already), or `apart`, when the two changed the same words, can't be merged, or what they last shared isn't known.
   */
  async function bothChanged(entry: ManifestEntry, file: Uint8Array, name: string): Promise<{ theirs: Uint8Array | null; merged: Uint8Array | null; apart: boolean } | null> {
    let stored: Uint8Array;
    try {
      stored = await cloud.download(entry.id);
    } catch (error) {
      if ((error as { status?: number }).status === 404) return null; // the account has no file for it: nothing to lose
      throw error;
    }
    const theirs = await codec.toFile(stored, name);
    if (!theirs) return { theirs, merged: null, apart: true }; // what the account has now can't be a file of this name
    const hash = await host.hash(theirs);
    if (hash === entry.hash) return null;
    if (hash === (await host.hash(file))) return { theirs, merged: null, apart: false };
    const base = codec.merge && codec.merges?.(name) ? await host.memory.base?.(entry.hash).catch(unlessAbandoned) : null;
    // (Only if it is what the link says: the two are written at different moments.)
    const merged = base && (await host.hash(base)) === entry.hash ? await codec.merge!(base, file, stored, name) : null;
    if (!merged) return { theirs, merged: null, apart: true };
    const both = await codec.toFile(merged, name);
    if (!both) return { theirs, merged: null, apart: true };
    return (await host.hash(both)) === hash ? { theirs, merged: null, apart: false } : { theirs: both, merged, apart: false };
  }

  const hashes = new Map<string, string>();
  const hashAt = async (path: string): Promise<string> => {
    if (!hashes.has(path)) {
      reading(path);
      hashes.set(path, await host.hash(await disk.read(path)));
    }
    return hashes.get(path)!;
  };

  // Whether the encrypted folders decrypted into the vault at the last sync ended as they should (vaultEnding.ts). If not (a quit, a crash, a
  // restart, a lock while the account couldn't be reached), a file that is new since may be one of theirs, so every new one is held.
  const encryptedPaths = listing.encryptedPaths ?? [];
  const decryptedNow = listing.decryptedPaths ?? [];
  const ordinaryFolders = new Map([...folderPaths(listing.folders)].filter(([id]) => !listing.tops?.some((top) => top.id === id)));
  const ordinary = new Set(ordinaryFolders.values());
  const were = state.decrypted ?? [];
  const wasOpen = were.length > 0 || !!state.open;
  const isOpen = decryptedNow.length > 0 || !!options.open;
  // (A folder renamed in the account meanwhile is still decrypted, at another path, and one decrypted for good is an ordinary one.)
  const gone = were.filter((dir) => !decryptedNow.includes(dir) && !ordinary.has(dir));
  // (Nor did one that was deleted from the account end badly: that is done in the app, or on another device, and its place stays guarded.)
  const tops = listing.tops ?? [];
  const openNow = tops.filter((top) => decryptedNow.includes(top.path)).map((top) => top.id);
  const deleted = !!options.deleted || !!state.openIds?.some((id) => !tops.some((top) => top.id === id) && !listing.folders.some((f) => f.id === id));
  const endedNow = state.openIds ? tops.some((top) => state.openIds!.includes(top.id) && !openNow.includes(top.id)) : were.length ? gone.some((dir) => encryptedPaths.includes(dir)) || (gone.length > 0 && decryptedNow.length < were.length) : !isOpen && !options.deleted;
  let unclean = !!options.unclean || (wasOpen && (state.run !== options.run || (endedNow && !(options.settle && state.settled))));
  // Remembered before any of their files is written: the app may end during this sync.
  if (decryptedNow.some((dir) => !were.includes(dir)) || (options.open && !state.open)) {
    before.decrypted = [...new Set([...were, ...decryptedNow])];
    before.openIds = [...new Set([...(state.openIds ?? []), ...openNow])];
    if (options.open) before.open = true;
    if (!wasOpen) before.run = options.run;
    await host.memory.save(JSON.stringify(before));
  }
  Object.assign(state, { run: isOpen ? options.run : undefined, openIds: openNow.length ? openNow : undefined, open: options.open || undefined, settled: (isOpen && options.settle) || undefined } satisfies Watch);

  // The places encrypted folders have on this disk, or had while something is still there. Compared as the disk compares names, which is only
  // looked into when it matters.
  const onDisk = new Set([...foldersOf(scanned.map((f) => f.path)), ...(diskFolders ?? [])]);
  // A document encrypted since the last sync (on another device, say) had its file here as an ordinary one: so where its folder was is such a
  // place too, whatever that is called by now.
  const sealedSince = [...new Set(state.entries.filter((e) => listing.encrypted?.includes(e.id)).flatMap((e) => newFolderOf(e.path, ordinary) ?? []))];
  const places = [...tops, ...sealedSince.map((path) => ({ path })), ...encryptedPaths.map((path) => ({ path })), ...(state.guarded ?? []), ...were.map((path) => ({ path }))];
  const spelledOtherwise = [...onDisk].some((dir) => places.some(({ path }) => pathKey(path) === pathKey(dir) && path !== dir));
  const key = spelledOtherwise && !(await diskIgnoresCase((path) => disk.read(path), scanned, STATE_PATH)) ? (path: string) => path.normalize('NFC') : pathKey;
  let guarded = guards([...(state.guarded ?? []), ...[...were, ...sealedSince].map((path) => ({ path }))], tops, onDisk, ordinaryFolders, key);
  const sameAsAny = (path: string, dirs: readonly string[]) => dirs.some((dir) => key(dir) === key(path));
  // Said to be an ordinary document: then so is the place it is at (what else is held there is still asked about).
  const accepted = new Set([...(options.answers ?? [])].filter(([path, answer]) => answer === 'upload' && !within(path, encryptedPaths, key)).map(([path]) => path));
  guarded = guarded.filter((g) => sameAsAny(g.path, encryptedPaths) || ![...accepted].some((path) => within(path, [g.path], key)));

  // Encrypted documents (docs/encrypted-folders.md) are never in the vault. A file it still has for one (encrypted since) is taken out here,
  // before the plan, which would otherwise take its document for deleted and, had the file been edited, make it a readable document again:
  // an edit made to the file since the last sync is saved into the document first, sealed. While that can't be done (it is locked, or the
  // file is still being written), the file and the memory of it stay, out of the plan, until it can.
  const sealedIds = new Set(listing.encrypted ?? []);
  const held: ManifestEntry[] = [];
  /** Of those, the ones whose changes couldn't be saved, or whose file couldn't be removed: not only being written. */
  const refused = new Set<string>();
  const outOfPlan = new Set<string>();
  const takenOut = new Set<string>();
  // Held files the person said are an encrypted folder's: each is made a document there, which is remembered, and only then goes.
  // (In a copy of a shared folder the document is none of that folder's, so it is remembered with the held file: `HeldFile.made`.)
  const mine = !!cloud.createIn;
  const createIn = cloud.createIn ?? options.createIn;
  const hereNow = new Set(scanned.map((f) => f.path));
  const setMade = (path: string, file: HeldFile): void => void (state.held = [...(state.held ?? []).filter((h) => h.path !== path), file]);
  /** Encrypted already, but not gone yet. */
  const stillToGo = new Set<string>();
  for (const { made, ...file } of (state.held ?? []).filter((h) => h.made !== undefined && hereNow.has(h.path))) {
    const { path } = file;
    try {
      if (!(await still(path, made!))) {
        setMade(path, file); // changed since: it is held as any other
        continue;
      }
      await removeSaved(host, { path, hash: made! });
      takenOut.add(path);
      outOfPlan.add(path);
      report.deletedHere++;
    } catch (error) {
      unlessAbandoned(error);
      stillToGo.add(path);
      report.errors.push({ action: { kind: 'create', path }, message: error instanceof Error ? error.message : String(error) });
    }
  }
  for (const [path, answer] of options.answers ?? []) {
    // (Only of the files this sync sees: the vault's own sync and those of the copies get the same answers, each by its own paths.)
    if (answer === 'upload' || !createIn || !hereNow.has(path) || takenOut.has(path) || stillToGo.has(path)) continue;
    let encrypted = false;
    try {
      const bytes = await disk.read(path);
      const made = await createIn(answer.folder, baseName(path), await codec.fromFile(bytes, baseName(path)), await fromOutside(host, path));
      encrypted = true;
      report.created++;
      const entry: ManifestEntry = { id: made.id, path, hash: await host.hash(bytes), size: bytes.byteLength, mtimeMs: scanned.find((f) => f.path === path)?.mtimeMs ?? 0, cloudUpdatedAt: made.updatedAt };
      if (mine) {
        outOfPlan.add(path);
        held.push(entry);
        // (Were it at an ordinary document's place, that one's file is written there again.)
        before.entries = [...before.entries.filter((e) => e.path !== path), entry];
        await host.memory.save(JSON.stringify(before));
      } else {
        setMade(path, { path, hash: entry.hash, size: entry.size, mtimeMs: entry.mtimeMs, made: entry.hash });
        before.held = state.held;
        await host.memory.save(JSON.stringify(before));
      }
      state.entries = state.entries.filter((e) => e.path !== path);
      await removeSaved(host, entry);
      if (mine) held.pop();
      outOfPlan.add(path);
      takenOut.add(path);
      report.deletedHere++;
    } catch (error) {
      unlessAbandoned(error);
      const message = error instanceof Error ? error.message : String(error);
      if (held.some((e) => e.path === path)) refused.add(path); // encrypted, but its file is still there
      else if (!encrypted) (report.notEncrypted ??= []).push({ path, message });
      report.errors.push({ action: { kind: 'create', path }, message });
    }
  }
  // One whose file is gone from its place, and is found elsewhere saying the same: moved there while the app was closed, or just before the
  // folder was locked. It goes from there. (Not an empty one: any empty file says the same.)
  // (Not a file that was held at its place already: that one isn't it.)
  const linkedPaths = new Set([...state.entries.map((e) => e.path), ...(state.held ?? []).map((h) => h.path)]);
  const there = new Set(local.map((f) => f.path));
  /** Where each such file was. */
  const movedFrom = new Map<string, string>();
  for (const entry of state.entries.filter((e) => sealedIds.has(e.id) && e.size > 0 && !there.has(e.path))) {
    const alike = local.filter((f) => f.size === entry.size && !linkedPaths.has(f.path) && !takenOut.has(f.path)).sort((a, b) => Number(baseName(b.path) === baseName(entry.path)) - Number(baseName(a.path) === baseName(entry.path)));
    for (const { path } of alike) {
      if ((await hashAt(path).catch(unlessAbandoned)) !== entry.hash) continue;
      linkedPaths.add(path);
      movedFrom.set(path, entry.path);
      state.entries = state.entries.map((e) => (e.id === entry.id ? { ...entry, path } : e));
      break;
    }
  }
  // One that is nowhere to be found may have been moved and changed: any new file may be it.
  const scannedPaths = new Set(scanned.map((f) => f.path));
  if (state.entries.some((e) => sealedIds.has(e.id) && !scannedPaths.has(e.path))) unclean = true;
  /** What the encrypted documents' files say: no other file that says it is sent readable. */
  const secret = new Map(state.entries.filter((e) => sealedIds.has(e.id) && e.size > 0).map((e) => [e.hash, e.size]));
  // (And what a change that waits for the key said at the last look: the file may have been moved since.)
  for (const { id, watched } of state.entries) if (sealedIds.has(id) && watched?.size) secret.set(watched.hash, watched.size);
  for (let entry of state.entries.filter((e) => sealedIds.has(e.id))) {
    reading(entry.path);
    try {
      if (local.some((f) => f.path === entry.path)) {
        const bytes = await disk.read(entry.path);
        if (bytes.byteLength) secret.set(await host.hash(bytes), bytes.byteLength);
        if ((await host.hash(bytes)) !== entry.hash) {
          const name = entry.name ?? baseName(entry.path);
          // One whose file is no longer text (vaultMapped.ts) becomes that file, as nothing readable may stay here; its text is kept as a version.
          const other = entry.name !== undefined && !!codec.mapped && !codec.mapped(entry.name, bytes);
          const { waits, watched } = beingWritten(entry, name, await host.hash(bytes));
          entry = { ...entry, watched };
          if (waits) {
            held.push(entry);
            outOfPlan.add(entry.path);
            continue;
          }
          // (Encrypting it gave it a new time in the account: only what it says tells whether it was changed there too.)
          const both = other ? null : await bothChanged(entry, bytes, name);
          const version = cloud.version?.(entry.id);
          if (!atOnce(entry.id) && !(await still(entry.path, watched.hash))) {
            held.push({ ...entry, watched: waitFor(entry, name, { ...watched, quiet: 0 }) });
            outOfPlan.add(entry.path);
            continue;
          }
          if (both?.apart) {
            const copy = await cloud.createCopy(entry.id, await codec.fromFile(bytes, name), await fromOutside(host, entry.path, entry.id));
            report.conflicts.push({ name, copy: copy.name });
            report.created++;
          } else if (!both || both.merged) {
            // (Always: were the app to end once the old file is gone, but before that is remembered, a new one at its place would be taken for it.)
            await cloud.keepVersion(entry.id);
            await cloud.replace(entry.id, other ? bytes : (both?.merged ?? (await codec.fromFile(bytes, name))), version, await fromOutside(host, entry.path, entry.id));
            report.uploaded++;
          }
          // Remembered at once: were the file not to go now, or the app to end first, it is not sent, or copied, again.
          // (Should the file have changed again, that is waited for longer: `STILL_TO_COME`.)
          entry = { ...entry, hash: await host.hash(bytes), size: bytes.byteLength, cloudUpdatedAt: STILL_TO_COME, watched: undefined };
          const sent = entry;
          before.entries = before.entries.map((e) => (e.id === sent.id ? sent : e));
          await host.memory.save(JSON.stringify(before));
        }
        await removeSaved(host, entry);
        takenOut.add(entry.path);
        report.deletedHere++;
      }
    } catch (error) {
      held.push(entry);
      refused.add(entry.path);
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
  // Folders new on this disk.
  const knownFolders = new Set([...(before.folders ?? []), ...(state.folders ?? []), ...ordinary, ...guarded.filter((g) => g.id).map((g) => g.path), ...decryptedNow]);
  /** Folders this sync removed from the disk. */
  const removedFolders = new Set<string>();
  for (const path of takenOut) {
    const dir = newFolderOf(path, knownFolders);
    if (dir === undefined) continue;
    // The encrypted folder itself, renamed here: the file is in the same place in it, and it is gone from where it was.
    const from = movedFrom.get(path);
    const rest = path.slice(dir.length);
    if (from?.endsWith(rest) && from.length > rest.length && !onDisk.has(from.slice(0, -rest.length)) && !within(path, [...guarded.map((g) => g.path), ...encryptedPaths, ...decryptedNow], key)) guarded.push({ path: dir });
    // What is left of it empty goes.
    for (const inside of [...foldersOf([path])].filter((d) => d.length >= dir.length).sort((a, b) => b.length - a.length)) {
      if (!(await disk.removeFolder?.(inside).catch(unlessAbandoned))) break;
      removedFolders.add(inside);
    }
  }
  // A file under an encrypted folder that isn't decrypted into the vault, or where one was, is never made a readable document: it is left out
  // of the plan (one made there just before a quit is taken in, encrypted, the next time the folder is decrypted into the vault).
  const guardedPaths = [...encryptedPaths, ...guarded.map((g) => g.path).filter((path) => !sameAsAny(path, decryptedNow))];
  const heldNow: HeldFile[] = [];
  const heldWere = state.held ?? [];
  const wasHeld = heldLookup(heldWere, options.heldElsewhere ?? [], key);
  const heldAt = new Map(heldWere.map((h) => [h.path, h]));
  /** What a file is, without reading one that is as it was. */
  const hashOf = async (file: LocalFile): Promise<string | null> => {
    const same = heldAt.get(file.path);
    return (same?.size === file.size && same.mtimeMs === file.mtimeMs ? same.hash : null) ?? (await hashAt(file.path).catch(unlessAbandoned));
  };
  const placesNow = new Set(scanned.map((f) => key(f.path)));
  const puttingOff = new Set(options.putOff);
  const thisRun = options.run ?? '';
  let newlyHeld = false;
  /** Those that the person is, or can be, asked about: not one where a locked folder goes, nor one that is encrypted already and only has to go. */
  const askable = () => heldNow.filter((h) => h.made === undefined && !within(h.path, encryptedPaths, key));
  /** Ordinary documents left as they are while such files are held. */
  const leftDocs = new Set<string>();
  const hold = (file: LocalFile, hash: string | null): void => {
    const was = wasHeld({ ...file, hash });
    // (A copy of one counts as new, and is asked about though that one was put off; one that was only moved isn't.)
    const known = was && (key(was.path) === key(file.path) || !placesNow.has(key(was.path))) ? was : undefined;
    if (!known) newlyHeld = true;
    const later = puttingOff.has(file.path) ? thisRun : known?.later;
    heldNow.push({ path: file.path, hash, size: file.size, mtimeMs: file.mtimeMs, ...(later !== undefined && { later }), ...(known?.made !== undefined && known.made === hash && { made: known.made }) });
  };
  const inAccount = new Set(all.map((c) => c.id));
  const linkOf = new Map(state.entries.map((e) => [e.path, e]));
  // An encrypted folder that was decrypted here was deleted, and a file of a deleted document is not at its place: it may be any new one, too.
  if (deleted && state.entries.some((e) => !inAccount.has(e.id) && !sealedIds.has(e.id) && !placesNow.has(key(e.path)))) unclean = true;
  // A held file that is gone, and found nowhere: it may have been moved and changed, so any new file may be it.
  const goneHeld = heldWere.filter((h) => !placesNow.has(key(h.path)) && !takenOut.has(h.path));
  if (goneHeld.length && !unclean) {
    const goneSizes = new Set(goneHeld.map((h) => h.size));
    const found = new Map<string, number>();
    for (const file of local) {
      if (outOfPlan.has(file.path) || linkOf.has(file.path) || heldAt.has(file.path) || !goneSizes.has(file.size)) continue;
      const hash = await hashAt(file.path).catch(unlessAbandoned);
      if (hash !== null) found.set(hash, (found.get(hash) ?? 0) + 1);
    }
    if (!allFound(goneHeld, found, new Set([...secret.keys(), ...heldWere.filter((h) => placesNow.has(key(h.path))).map((h) => h.hash)]))) unclean = true;
  }
  // (What an ordinary document says too, the account has readable already.)
  const readableHashes = new Set(state.entries.filter((e) => !sealedIds.has(e.id) && inAccount.has(e.id)).map((e) => e.hash));
  for (const hash of readableHashes) secret.delete(hash);
  const secretSizes = new Set([...secret.values(), ...heldWere.map((h) => h.size), ...(options.heldElsewhere ?? []).map((h) => h.size)].filter((size) => size > 0));
  const missingWith = new Map(state.entries.filter((e) => !placesNow.has(key(e.path))).map((e) => [e.hash, e.id]));
  // Those at places that are held first: what they say now, no other file is sent with.
  const atHeld = new Set(local.filter((f) => heldAt.has(f.path) || within(f.path, guardedPaths, key)));
  for (const file of [...atHeld, ...local.filter((f) => !atHeld.has(f))]) {
    if (outOfPlan.has(file.path)) continue;
    const link = linkOf.get(file.path);
    let hash: string | null = null;
    // (A changed one whose document is gone from the account would be made a new document, so it counts as new.)
    if (link && !inAccount.has(link.id) && ((file.size === link.size && file.mtimeMs === link.mtimeMs) || (await hashOf(file)) === link.hash)) continue;
    if (link && inAccount.has(link.id)) {
      // An ordinary document's file that now says what an encrypted one's did, or a held one: it is not sent as that document. The document is left
      // as it is, until the person has said which it is.
      if ((file.size === link.size && file.mtimeMs === link.mtimeMs) || accepted.has(file.path) || !(heldAt.has(file.path) || secretSizes.has(file.size))) continue;
      hash = await hashOf(file);
      if (hash === link.hash || !((hash !== null && secret.has(hash)) || wasHeld({ ...file, hash }))) continue;
      leftDocs.add(link.id);
    } else if (within(file.path, guardedPaths, key)) {
      if (accepted.has(file.path)) continue;
      hash = await hashOf(file);
      // An ordinary document's file moved there: the document is left as it is, not taken for deleted.
      const moved = file.size > 0 && hash !== null ? missingWith.get(hash) : undefined;
      if (moved !== undefined) leftDocs.add(moved);
    } else {
      if (accepted.has(file.path) || !secret.size || !secretSizes.has(file.size)) continue;
      hash = await hashOf(file);
      if (hash === null || !secret.has(hash)) continue;
    }
    outOfPlan.add(file.path);
    hold(file, hash);
    if (hash !== null && file.size > 0 && !readableHashes.has(hash)) secret.set(hash, file.size), secretSizes.add(file.size);
  }
  for (const id of leftDocs) heldBack.add(id);
  // A folder no longer decrypted into the vault: its documents' files went above, or are held until their changes can be saved. The files left
  // under it that the vault doesn't sync are the only copies there are, so they stay (vaultRemoval.ts) and are reported below.
  const untold = (state.untold ?? []).filter((dir) => !options.told?.includes(dir));
  const ended = [...new Set([...untold, ...(state.decrypted ?? [])])].filter((dir) => !decryptedNow.includes(dir) && !ordinary.has(dir));
  state.decrypted = decryptedNow.length ? decryptedNow : undefined;
  local = local.filter((f) => !outOfPlan.has(f.path));
  // Not listed from inside an encrypted folder that isn't decrypted into the vault: what it holds is not shown while it is locked.
  report.inPlace = inPlace.filter((f) => !within(f.path, encryptedPaths, key));

  /** What documents looked at are on disk, so writing them needs no second download; not without end. */
  const accountFiles = new Map<string, Uint8Array>();
  let accountBytes = 0;
  const placeOf = new Map(all.map((c) => [c.id, c.path]));
  /** Documents the account has, but couldn't give now. */
  const unfetched = new Set<string>();
  const accountHash = async (id: string): Promise<string | null> => {
    const read = state.entries.find((e) => e.id === id)?.watched?.theirs;
    if (!accountHashes.has(id) && read?.updatedAt === versions.get(id) && read) accountHashes.set(id, read.hash);
    if (!accountHashes.has(id)) {
      reading(placeOf.get(id)!);
      try {
        const stored = await cloud.download(id).catch((error) => {
          if ((error as { status?: number }).status !== 404) unfetched.add(id);
          throw error;
        });
        const file = await codec.toFile(stored, nameOf.get(id)!);
        accountHashes.set(id, file && (await host.hash(file)));
        if (file && (accountBytes += file.byteLength) <= CACHE_BYTES) accountFiles.set(id, file);
      } catch (error) {
        if (error instanceof Error && error.name === 'SyncAbandoned') throw error;
        accountHashes.set(id, null); // the plan goes by what is known
      }
    }
    return accountHashes.get(id)!;
  };
  /** What a file would be if the app had written it: a document stored without its own text (an older app's) is written so, however the file is spelled. */
  const writtenHashes = new Map<string, string | null>();
  const writtenHash = async (path: string): Promise<string | null> => {
    if (!writtenHashes.has(path)) {
      reading(path);
      const name = baseName(path);
      const written = await disk
        .read(path)
        .then((bytes) => codec.fromFile(bytes, name))
        .then(withoutOwnSpelling)
        .then((stored) => codec.toFile(stored, name))
        .catch(() => null); // not one the app can read
      writtenHashes.set(path, written && (await host.hash(written)));
    }
    return writtenHashes.get(path)!;
  };
  /** Files that stay as they are, out of the plan: nothing may be written over them. */
  const leftAlone = new Set([...inPlacePaths, ...held.map((e) => e.path).filter((path) => scannedPaths.has(path)), ...heldNow.map((h) => h.path)]);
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
        if (!(await still(path, had.find((e) => e.id === id)!.hash))) throw new Error(`${path} changed meanwhile`);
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
    report.conflicts.push(...mapped.conflicts);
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
  // New files that may be an encrypted folder's (`unclean`), or were held before, are held. Not what the account has readable already: a copy
  // of an ordinary document, or the document itself, renamed.
  if (unclean || deleted || heldWere.length || options.heldElsewhere?.length) {
    const said = new Set(state.entries.filter((e) => inAccount.has(e.id)).map((e) => e.hash));
    const linked = new Set(state.entries.map((e) => e.path));
    const stop = new Set<VaultAction>();
    for (const action of plan.actions) {
      if (!(action.kind === 'create' || (action.kind === 'upload' && action.unlinked)) || accepted.has(action.path) || within(action.path, decryptedNow, key)) continue;
      const file = localByPath.get(action.path)!;
      const hash = await hashOf(file);
      // (An encrypted folder that was decrypted here was deleted: a changed file of a deleted document may be its.)
      const doubt = unclean || (deleted && linked.has(file.path));
      if (!wasHeld({ ...file, hash }) && (!doubt || (hash !== null && file.size > 0 && said.has(hash)))) continue;
      if (action.kind === 'upload' && hash !== null && (await accountHash(action.id)) === hash) continue;
      stop.add(action);
      hold(file, hash);
    }
    // Nor is what a held file says sent as an ordinary document, new or not.
    const nowHeld = new Set(heldNow.filter((h) => h.size > 0 && !said.has(h.hash!)).map((h) => h.hash));
    for (const action of plan.actions) {
      if ((action.kind !== 'upload' && action.kind !== 'create') || stop.has(action) || accepted.has(action.path) || within(action.path, decryptedNow, key)) continue;
      const file = localByPath.get(action.path);
      const hash = file && (await hashOf(file));
      if (!hash || !nowHeld.has(hash)) continue;
      stop.add(action);
      if (action.kind === 'upload') {
        for (const other of plan.actions) if ('id' in other && other.id === action.id) stop.add(other);
        leftDocs.add(action.id);
        leftAlone.add(action.path);
      }
      hold(file, hash);
    }
    plan.actions = plan.actions.filter((action) => !stop.has(action));
  }
  // An ordinary document whose file is gone may be one of these, renamed and changed: it is trashed, or not, once the person has said.
  const asked = askable();
  const keptBack = asked.length ? plan.actions.filter((a) => a.kind === 'deleteCloud' && (newlyHeld || unclean || state.keptBack?.includes(a.id))) : [];
  plan.actions = plan.actions.filter((action) => !keptBack.includes(action));
  for (const a of keptBack) leftDocs.add((a as { id: string }).id);
  state.keptBack = leftDocs.size ? [...leftDocs] : undefined;
  /** Folders with a held file in them: not made in the account, as one may be an encrypted folder that was renamed here. */
  const holding = new Set(foldersOf(heldNow.map((h) => h.path)));
  report.watch = { unclean, open: isOpen, deleted: deleted && !isOpen, held: [...heldNow, ...heldWere] };
  state.held = heldNow.length ? heldNow : undefined;
  // Remembered before anything else is done: were the app to end now, what is held might not be known again (a file moved and changed meanwhile).
  if (newlyHeld) {
    Object.assign(before, { held: state.held, keptBack: state.keptBack } satisfies Watch);
    await host.memory.save(JSON.stringify(before));
  }
  if (heldNow.some((h) => h.made === undefined)) {
    const locked = new Set(heldNow.map((f) => f.path).filter((path) => within(path, encryptedPaths, key)));
    report.held = { files: asked.map((f) => f.path).sort(), ask: asked.filter((f) => f.later !== thisRun).map((f) => f.path).sort(), locked: [...locked].sort() };
  }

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
  /** The version each document renamed or moved by this sync has since, where that gave it a new one (null: one with text that isn't known here). */
  const placedAt = new Map<string, number | null>();
  /** Documents whose files changed since the folder was listed: they are left as they are, for the next sync, which sees them as changed. */
  const left = new Set<string>();
  /** What may be written over at a place no document's file is at: nothing, or the file of a mapped document that gave way (what it said is saved). */
  const inTheWay = (path: string): string | null => mapped?.givenUp.find((e) => e.path === path)?.hash ?? null;
  const leave = (id: string): void => {
    left.add(id);
    const entry = entries.get(id);
    if (entry) entries.set(id, { ...entry, mtimeMs: -1 });
  };
  // Paths in use, so a move or download never writes over a different file. Two that differ only in case are one place on most disks.
  const taken = new Map<string, Set<string>>();
  const take = (path: string) => void taken.set(pathKey(path), (taken.get(pathKey(path)) ?? new Set()).add(path));
  for (const path of [...local.map((f) => f.path), ...(mapped?.heldPaths ?? []), ...leftAlone]) take(path);
  /** Whether a different file than its own is where a document would be written. */
  const occupied = (path: string, own?: string) => [...(taken.get(pathKey(path)) ?? [])].some((p) => p !== own);
  for (const path of mapped?.removed ?? []) removedHere.add(path);
  const madeThere: { id: string; hash: string; version: number }[] = []; // documents this sync made in the account, and deleted there
  const trashedThere: { id: string; hash: string; version: number }[] = [];

  const record = async (id: string, path: string, bytes: Uint8Array, mtimeMs: number, cloudUpdatedAt: number, hash: string, dated = entries.get(id)?.dated): Promise<void> => {
    entries.set(id, { id, path, hash, size: bytes.byteLength, mtimeMs, cloudUpdatedAt, ...(dated ? { dated } : {}) });
    if (mergeable({ id, path, size: bytes.byteLength })) await host.memory.keepBase?.(hash, bytes).catch(unlessAbandoned);
  };
  /** Whether a document's file is kept to merge from (`VaultMemory.keepBase`). */
  const mergeable = ({ id, path, size }: Pick<ManifestEntry, 'id' | 'path' | 'size'>): boolean => size <= MOST_TO_MERGE && !!codec.merges?.(baseName(path)) && !cloud.sealed?.(id);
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

  /** The same, for a file with these bytes just written: its time of change is given as one no file has if it isn't what was written any more, as dating it hid that. */
  const datedAs = async (path: string, hash: string, written: number, times: { created?: number; modified?: number }): Promise<{ mtimeMs: number; dated?: boolean }> => {
    const after = await date(path, times);
    if (after === null) return { mtimeMs: written };
    return { mtimeMs: (await still(path, hash).catch(unlessAbandoned)) ? after : -1, dated: times.created !== undefined };
  };

  async function run(action: VaultAction): Promise<void> {
    if ('id' in action && left.has(action.id)) return;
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
        let { mtimeMs: mtime, dated }: { mtimeMs: number; dated?: boolean } = same ? existing : { mtimeMs: 0 };
        if (!same) {
          await keepFormer(action.id, action.path);
          const own = existing?.path === action.path && (await still(action.path, existing.hash).catch(unlessAbandoned));
          if (!own && !(await still(action.path, inTheWay(action.path)))) return leave(action.id);
          // Made when the account made it. Changed when the account changed it, unless the bytes are the ones it had (a document
          // moved or renamed in the account, whose time there moves too): then it keeps the time it had.
          const modified = existing?.hash === hash && existing.mtimeMs > 0 ? existing.mtimeMs : remote?.updatedAt;
          ({ mtimeMs: mtime, dated } = await datedAs(action.path, hash, await disk.write(action.path, file), { created: remote?.createdAt, modified }));
        }
        take(action.path);
        await record(action.id, action.path, file, mtime, remote?.updatedAt ?? 0, hash, dated);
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
            await record(action.id, action.path, file, localByPath.get(action.path)?.mtimeMs ?? 0, remote.updatedAt, hash);
            report.linked++;
            return;
          }
        }
        const name = nameAt(action.id, action.path);
        const placed = placedAt.get(action.id);
        if (placed === null) return; // the next sync knows what the document has
        const version = placed ?? remoteById.get(action.id)?.updatedAt;
        // Changed in the account too: neither side's changes are written over. (A viewer's never go there, so theirs are put back.)
        if (!action.unlinked && !cloud.viewOnly && version !== undefined && version !== entries.get(action.id)?.cloudUpdatedAt && (await keepBoth(action.id, action.path, name, file, version))) return;
        const previous = codec.keepsLayout?.(name) ? await cloud.download(action.id).catch(() => undefined) : undefined;
        const stored = await codec.fromFile(file, name, previous);
        if (action.keepCloudVersion || (await mayBeAnothers(action.id, action.path, await host.hash(file)))) await cloud.keepVersion(action.id);
        // Changed there since the account was listed, it is refused, and the next sync has both.
        const { updatedAt } = await cloud.replace(action.id, stored, version, await fromOutside(host, action.path, action.id));
        await record(action.id, action.path, file, localByPath.get(action.path)?.mtimeMs ?? 0, updatedAt, await host.hash(file));
        report.uploaded++;
        report.touched.push(action.id);
        return;
      }
      case 'create': {
        const file = await disk.read(action.path);
        // The file of a mapped document deleted in the account, but changed here, is made again under that document's own name.
        const name = state.entries.find((e) => e.path === action.path)?.name ?? baseName(action.path);
        const made = await cloud.create(directoryOf(action.path), name, await codec.fromFile(file, name), action.of, await fromOutside(host, action.path, action.of));
        const hash = await host.hash(file);
        await record(made.id, action.path, file, localByPath.get(action.path)?.mtimeMs ?? 0, made.updatedAt, hash);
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
        if (follow(action.from) !== action.to && !(own === name && remoteById.get(action.id)?.path === action.to)) {
          const placed = await cloud.place(action.id, directoryOf(action.to), name);
          if (placed !== undefined) placedAt.set(action.id, placed && placed.updatedAt);
        }
        if (codec.mapped?.(name)) mapped?.names.set(action.id, name);
        else mapped?.names.delete(action.id);
        // Changed as well, it is still to be saved: should that fail, the next sync has to see it.
        // (Its new time, if this gave it one, is known to be of the same text only if it wasn't changed in the account too: else that is still to come here.)
        const cloudUpdatedAt = (remoteById.get(action.id)?.updatedAt === entry.cloudUpdatedAt && placedAt.get(action.id)) || entry.cloudUpdatedAt;
        entries.set(action.id, { ...entry, cloudUpdatedAt, path: action.to, mtimeMs: hashes.get(action.to) === entry.hash ? (localByPath.get(action.to)?.mtimeMs ?? entry.mtimeMs) : -1 });
        report.renamed++;
        report.touched.push(action.id);
        // A new extension is a new format: the account's copy has to be written in it, or it would keep the old one's extras. Not over what
        // changed in the account meanwhile, though: that comes down in the new format.
        const extension = (n: string) => n.slice(n.lastIndexOf('.'));
        if (codec.kept(name) && remoteById.get(action.id)?.updatedAt === entry.cloudUpdatedAt && extension(name) !== extension(entry.name ?? baseName(action.from))) {
          await run({ kind: 'upload', id: action.id, path: action.to, keepCloudVersion: true });
        }
        return;
      }
      case 'moveLocal': {
        if (occupied(action.to, action.from)) throw new Error(`a different file is already at ${action.to}`);
        await keepFormer(action.id, action.to);
        // Only its case (or how an accent is written) changes: where that is one file, the old name goes first, or removing it would remove what was just written.
        if (await sameFile(action)) return rewrite([action]);
        const { hash } = entries.get(action.id)!;
        const file = await disk.read(action.from);
        if ((await host.hash(file)) !== hash || !(await still(action.to, inTheWay(action.to)))) return leave(action.id);
        const mtime = await disk.write(action.to, file);
        if (!(await still(action.from, hash))) {
          // (Not what was typed in the new one already: that stays, as a file of its own.)
          if (await still(action.to, hash).catch(unlessAbandoned)) await disk.remove(action.to);
          return leave(action.id);
        }
        await disk.remove(action.from);
        await movedTo(action, mtime);
        return;
      }
      case 'deleteLocal':
        if (localByPath.has(action.path)) {
          const same = await still(action.path, entries.get(action.id)!.hash).catch(async (error) => {
            unlessAbandoned(error);
            if (await still(action.path, null)) return true; // (gone already)
            throw error; // what it says can't be told now: it stays
          });
          if (!same) return leave(action.id);
        }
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
        if (await disk.removeFolder!(action.path)) removedFolders.add(action.path);
        else leftHere.add(action.path);
        return;
      case 'moveFolder':
        // Not done here (see `VaultCloud.moveFolder`): its documents are moved one by one instead.
        if (!(await cloud.moveFolder!(action.from.split('/'), action.to.split('/')))) return;
        movedFolders.push({ from: action.from, to: action.to });
        report.foldersMoved++;
        return;
    }
  }
  /**
   * The name of this document's conflicted copy that has what its changed file says already: made before the app ended, or by another computer that
   * shares the folder. Only one that stays as it is: not one whose own file was changed or deleted.
   */
  async function copiedAlready(id: string, path: string, hash: string): Promise<string | null> {
    const place = directoryOf(remoteById.get(id)!.path).join('/');
    const copy = cloud.copyName(nameOf.get(id)!); // (its name in the account: the file's may have a number, or be an older one)
    const dot = copy.lastIndexOf('.');
    const [stem, extension] = dot > 0 ? [copy.slice(0, dot), copy.slice(dot)] : [copy, ''];
    const isCopy = (n: string) => n === copy || (n.startsWith(stem) && n.endsWith(extension) && /^ \(\d+\)$/.test(n.slice(stem.length, n.length - extension.length)));
    for (const doc of kept) {
      if (doc.id === id || directoryOf(doc.path).join('/') !== place || !isCopy(nameOf.get(doc.id)!)) continue;
      const changes = plan.actions.filter((a) => 'id' in a && a.id === doc.id && a.kind !== 'download' && a.kind !== 'moveLocal');
      // Its file was written, and the app ended before it was linked: it gets what that file says.
      const unlinked = changes.length > 0 && changes.every((a) => a.kind === 'upload' && a.unlinked);
      if (changes.length && !unlinked) continue;
      const own = entries.get(doc.id);
      if (own && !localByPath.has(own.path)) continue;
      const says = unlinked ? await readable(doc.path) : await accountHash(doc.id);
      // (It may well be the one: were another made on a guess, there would be two.)
      if (says === null && unfetched.has(doc.id)) throw new Error(`${nameOf.get(doc.id)!} can't be compared now`);
      if (says === null || (says !== hash && says !== (await writtenHash(path)))) continue;
      return nameOf.get(doc.id)!;
    }
    return null;
  }

  /**
   * A file and its document both changed since they last agreed: merges them, or, if that can't be done, keeps the account's text in the
   * document and the file's in a conflicted copy beside it. False when the document didn't change after all (see `bothChanged`).
   */
  async function keepBoth(id: string, path: string, name: string, file: Uint8Array, version: number): Promise<boolean> {
    const hash = await host.hash(file);
    const { waits, watched } = beingWritten({ ...entries.get(id)!, path }, name, hash);
    const was = { ...entries.get(id)!, watched };
    entries.set(id, was);
    if (waits) return leave(id), true;
    const both = await bothChanged(was, file, name);
    if (!both) return false;
    const mtimeMs = localByPath.get(path)?.mtimeMs ?? 0;
    let updatedAt = version;
    const had = both.apart ? await copiedAlready(id, path, hash) : null;
    // (It may have taken a while to find that out.)
    if (had === null && (both.apart || both.merged) && !atOnce(id) && !(await still(path, hash))) {
      entries.set(id, { ...was, watched: waitFor(was, name, { ...watched, quiet: 0 }) });
      leave(id);
      return true;
    }
    if (had !== null) report.conflicts.push({ name, copy: had });
    else if (both.apart) {
      const previous = codec.keepsLayout?.(name) ? await cloud.download(id) : undefined;
      const stored = await codec.fromFile(file, name, previous);
      const copy = await cloud.createCopy(id, stored, await fromOutside(host, path, id));
      report.created++;
      report.conflicts.push({ name, copy: copy.name });
      // Its file too, at once: the text is not to be gone from the folder until the next sync.
      const directory = directoryOf(follow(remoteById.get(id)!.path));
      const beside = [...directory, safeName(copy.name)].join('/');
      // (Not where another document goes, a copy made before: it would be taken for that one's.)
      if (codec.kept(copy.name) && !occupied(beside) && !kept.some((c) => pathKey(c.path) === pathKey(beside)) && (await still(beside, null))) {
        take(beside);
        await disk.write(beside, file).then((written) => record(copy.id, beside, file, written, copy.updatedAt, hash)).catch(unlessAbandoned); // (else it comes down with the next sync)
      }
    } else if (both.merged) {
      await cloud.keepVersion(id); // (so the merge can be undone)
      ({ updatedAt } = await cloud.replace(id, both.merged, version, await fromOutside(host, path, id)));
      report.uploaded++;
      report.touched.push(id);
    }
    // The account has what this file says now, there or in the copy, and the file is still to get what the account has. Should that fail, or
    // the file have changed again meanwhile, the next sync goes on from here.
    await record(id, path, file, mtimeMs, STILL_TO_COME, hash);
    if (!both.theirs) return true;
    if (!(await still(path, hash))) return true;
    const theirs = await host.hash(both.theirs);
    if (theirs === hash) return await record(id, path, file, mtimeMs, updatedAt, hash), true;
    const written = await disk.write(path, both.theirs);
    const { mtimeMs: now, dated } = await datedAs(path, theirs, written, { created: remoteById.get(id)?.createdAt, modified: updatedAt });
    await record(id, path, both.theirs, now, updatedAt, theirs, dated);
    report.downloaded++;
    return true;
  }
  /** A document's file is where it goes now: its link follows, and it keeps its dates (moving a file changes neither when it was made nor when it was last changed). */
  async function movedTo({ id, from, to }: MoveLocal, written: number): Promise<void> {
    const entry = entries.get(id)!;
    const remote = remoteById.get(id);
    const { mtimeMs, dated = entry.dated } = await datedAs(to, entry.hash, written, { created: remote?.createdAt, modified: entry.mtimeMs > 0 ? entry.mtimeMs : undefined });
    removedHere.add(from);
    taken.get(pathKey(from))?.delete(from);
    take(to);
    // (Changed in the account too, that is still to come: should it fail, the next sync has to see it.)
    entries.set(id, { ...entry, path: to, mtimeMs, ...(dated ? { dated } : {}) });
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
    let removed = 0;
    try {
      for (const { id, from } of moves) {
        if (!(await still(from, entries.get(id)!.hash))) throw new Error(`${from} changed meanwhile`);
        await disk.remove(from);
        removed++;
      }
      for (const [i, { to }] of moves.entries()) written.push(await disk.write(to, files[i]!));
    } catch (error) {
      // Put back as they were. One that can't be has no file here, and so no link: it is written again, not taken for deleted.
      for (const [i, { id, from }] of moves.slice(0, removed).entries()) await disk.write(from, files[i]!).catch(() => entries.delete(id));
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
      if (diskFolders) mirrored = await mirrorFolders(new Set(state.folders ?? []), onDisk, inAccount, stillGone, after.encryptedPaths ?? []);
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
  async function mirrorFolders(remembered: ReadonlySet<string>, onDisk: ReadonlySet<string>, inAccount: Set<string>, stillGone: ReadonlySet<string>, hidden: readonly string[]): Promise<string[]> {
    const depth = (path: string) => path.split('/').length;
    for (const path of [...remembered].filter((p) => onDisk.has(p) && !inAccount.has(p)).sort((a, b) => depth(b) - depth(a))) {
      await attempt({ kind: 'removeLocalFolder', path });
    }
    // A name the account would spell differently (`a:b` is `a_b` there) would be made again on every sync: such a folder is left out.
    const spelledAlike = (path: string) => path.split('/').every((name) => safeName(name) === name);
    // Nor is a folder where an encrypted folder would be, or was: it is the one the vault had before it was encrypted (its files are gone).
    // Nor inside one that is hidden by now (`hidden`): locked since this sync began, its folders would be made ordinary ones, by readable names.
    const encrypted = (path: string) => holding.has(path) || within(`${path}/`, [...guardedPaths, ...hidden], key);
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
  // What is still readable.
  // A document's file is told of wherever it is: a folder renamed on disk leaves its documents, encrypted, in an ordinary one.
  const heldPaths = held.map((e) => e.path);
  const toldFiles = heldPaths.filter((path) => state.toldFiles?.includes(path) || options.told?.includes(path) || isUnder(path, options.told ?? []));
  // (Refused once, it may go at the next sync: a passing error, or a file written to as it was removed.)
  const unsaid = heldPaths.filter((path) => !toldFiles.includes(path));
  const readableStill = [...heldPaths, ...(report.held?.locked ?? [])];
  if (readableStill.length) report.readable = readableStill.sort();
  const stillThere = new Set(unsaid.filter((path) => options.settle || ended.length || (refused.has(path) && state.refused?.includes(path)) || state.untoldFiles?.includes(path)));
  const outside = [...stillThere].filter((path) => !within(path, ended, key));
  let unsynced: string[] = [];
  if (ended.length) {
    // As the folder is now: a file may have been made there while this sync ran.
    const now = ((await disk.scan().catch(unlessAbandoned)) ?? scanned.filter((f) => !takenOut.has(f.path))).filter((f) => !notes.has(f.path));
    const syncs = (f: LocalFile) => codec.kept(baseName(f.path)) && !playsInPlace(baseName(f.path), f.size);
    for (const path of leftIn(ended.filter((dir) => sameAsAny(dir, encryptedPaths)), now, syncs).unsaved) stillThere.add(path);
    unsynced = leftIn(ended, now, syncs, [...leftHere]).unsynced;
  }
  if (stillThere.size || unsynced.length) report.left = { folders: [...ended, ...outside], unsaved: [...stillThere].sort(), unsynced };
  // Folders that hold only what the shell doesn't list are known by being removed in vain (`leftHere`), once the account's are listed again.
  const notCompared = !!diskFolders && !mirrored && ended.length > 0;
  if (notCompared || unsaid.some((path) => refused.has(path) && !stillThere.has(path))) report.leftUnsure = true;
  state.untold = (report.left || notCompared) && ended.length ? ended : undefined;
  state.untoldFiles = outside.length ? outside : undefined;
  state.toldFiles = toldFiles.length ? toldFiles : undefined;
  state.refused = refused.size ? [...refused] : undefined;
  guarded = guarded.filter((g) => !removedFolders.has(g.path));
  state.guarded = guarded.length ? guarded : undefined;
  const filesNow = [...scanned.map((f) => f.path).filter((path) => !removedHere.has(path)), ...state.entries.map((e) => e.path)];
  if (mirrored) state.mirrored = true;
  // Not compared this time (the account could not be listed): what was remembered stays, so no folder is taken for new or removed.
  const known = mirrored ?? [...foldersOf(filesNow), ...(diskFolders && state.mirrored ? (state.folders ?? []) : [])];
  state.folders = [...new Set([...known, ...leftHere, ...stillGone])].sort();
  await host.memory.save(JSON.stringify(state));
  await tidyBases().catch(unlessAbandoned);
  if (folderState?.account !== host.account || folderState.entries.length) {
    await disk.write(STATE_PATH, new TextEncoder().encode(JSON.stringify({ version: 1, account: host.account, entries: [] } satisfies State)));
  }
  return report;

  /**
   * Keeps the files as last synced that a merge may need (`VaultMemory.keepBase`), and no others: not of a document that is gone, or encrypted
   * by now. Those not kept yet (the vault was synced before they were, or another computer synced the file) are read, if they are still so.
   */
  async function tidyBases(): Promise<void> {
    const { memory } = host;
    if (!memory.baseKeys || !memory.keepBase || !memory.dropBases) return;
    const have = new Set(await memory.baseKeys());
    const linked = [...entries.values()].filter(mergeable);
    // (And of one encrypted since whose changed file waits, until its changes are merged.)
    const wanted = new Set([...linked, ...held.filter((e) => e.watched?.waited !== undefined)].map((e) => e.hash));
    const unwanted = [...have].filter((hash) => !wanted.has(hash));
    if (unwanted.length) await memory.dropBases(unwanted);
    for (const entry of linked.filter((e) => !have.has(e.hash)).slice(0, BASES_AT_ONCE)) {
      reading(entry.path);
      const bytes = await disk.read(entry.path).catch(unlessAbandoned);
      if (bytes && (await host.hash(bytes)) === entry.hash) await memory.keepBase(entry.hash, bytes);
    }
  }
}

/** What of a vault's state is kept when the person's account takes it over: which files may be an encrypted folder's. */
const watchOf = ({ decrypted, run, openIds, open, guarded, held }: State): Partial<State> => ({ decrypted, run, openIds, open, guarded, held });

/** For a step the sync can do without: goes on without it, unless the sync was let go of. */
function unlessAbandoned(error: unknown): null {
  if (error instanceof Error && error.name === 'SyncAbandoned') throw error;
  return null;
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
