// The library as everything shows it: this browser's copies, the account's documents, the folders
// they are in and what other people shared. The Documents screen, the Files Sidebar and the rest of
// the app (File › Open Recent, what saving and uploading need to know) all read this one copy, so
// they can't disagree, and one listing of the account serves them all.
//
// The entries are the truth: this browser's copies and the account's list are read off them. So a
// change shown before it is saved (a document moved, say) holds until the next listing replaces it,
// whichever list the next change comes through.

import type { User } from './auth.ts';
import type { CloudDocument, SharedFolder } from './cloud.ts';
import { lockedFolder, openNames, presentFolder, presentNow, type AccountList } from './encryption/present.ts';
import { isEncryptedFolder, isUnlocked } from './encryption/session.ts';
import type { Folder } from './folders.ts';
import { listSaved, type SavedInfo } from './storage/local.ts';
import { loadLibrary, loadLocalLibrary, localCopies, mergeLibrary, presentEntries, type LibraryEntry } from './sync.ts';

export interface LibraryHost {
  /** Whose documents to list (null: signed out, or without sync: this browser's own). */
  account(): User | null;
  /** Who is signed in, sync or not (they still see what others shared with them). */
  signedIn(): User | null;
  /** What a listing found out about the account, for the uploads (signed out elsewhere, unreachable). */
  listed?(result: { signedOut: boolean; offline: boolean }): void;
}

/** How long `refreshSoon` waits, so a burst of saves makes one listing. */
const REFRESH_DELAY_MS = 3000;
/** How long names wait for the account to say which of its documents are encrypted (`LibraryEntry.unsure`): past it, it counts as out of reach. */
const ASKING_MS = 10_000;

export class LibraryStore {
  private entryList: LibraryEntry[] = [];
  /** The vault's audio and video too big for the account (`LibraryEntry.vault`), listed after the rest. */
  private vaultList: LibraryEntry[] = [];
  private joined: LibraryEntry[] | null = null;
  private folderList: Folder[] = [];
  private sharedList: CloudDocument[] = [];
  private sharedFolderList: SharedFolder[] = [];
  /** Whether the account's list is known (signed in and reached, or cached), so a copy missing from it means something. */
  private cloudKnown = false;
  /** The same, for what can't be told of a copy here without it (encryption/present.ts). */
  private accountList: AccountList = 'known';
  private problemText: string | null = null;
  /** Bumped by every change and listing: a listing that answers after a newer one, or after a change shown here, is dropped. */
  private generation = 0;
  /**
   * Bumped whenever this browser's copies are read again or one is put in (saved, uploaded): a listing reads them before it asks the
   * account, so one that saw this change while it waited reads them again rather than put back what it read before.
   */
  private localChanges = 0;
  /** Whether anything has been listed yet (the first refresh shows what this browser has before asking the account). */
  private listed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private asking: ReturnType<typeof setTimeout> | undefined;
  private readonly listeners = new Set<() => void>();
  /** `local` and `cloud`, read off the entries once per change. */
  private derived: { local: SavedInfo[]; cloud: CloudDocument[] } | null = null;

  constructor(private readonly host: LibraryHost) {}

  get entries(): LibraryEntry[] {
    // While locked, one of an encrypted folder's is left out: it is there, readable, only until the folder's time in the vault is ended.
    const vault = isUnlocked() ? this.vaultList : this.vaultList.filter((e) => !isEncryptedFolder(e.folderId));
    return (this.joined ??= vault.length ? [...this.entryList, ...vault] : this.entryList);
  }

  /** The vault's files on this computer only (after each vault sync): shown with the rest, never sent anywhere. */
  setVaultEntries(entries: LibraryEntry[]): void {
    const same = entries.length === this.vaultList.length && entries.every((e, i) => e.key === this.vaultList[i]!.key && e.size === this.vaultList[i]!.size && e.updatedAt === this.vaultList[i]!.updatedAt && e.folderId === this.vaultList[i]!.folderId);
    if (same) return;
    this.vaultList = entries;
    this.joined = null;
    for (const listener of [...this.listeners]) listener();
  }

  /** Whether a file of the vault's (by its entry's key) is left out while locked. */
  hidden(key: string): boolean {
    return !isUnlocked() && this.vaultList.some((e) => e.key === key && isEncryptedFolder(e.folderId));
  }

  get folders(): Folder[] {
    return this.folderList;
  }

  get shared(): CloudDocument[] {
    return this.sharedList;
  }

  /** Folders other people shared with the user (docs/folder-sharing.md). */
  get sharedFolders(): SharedFolder[] {
    return this.sharedFolderList;
  }

  /** Why the account's documents aren't all listed (offline, say), or null. */
  get problem(): string | null {
    return this.problemText;
  }

  /** This browser's copies (the user's own). */
  get local(): SavedInfo[] {
    return this.split().local;
  }

  /** The account's documents (empty when not known). */
  get cloud(): CloudDocument[] {
    return this.split().cloud;
  }

  private split(): { local: SavedInfo[]; cloud: CloudDocument[] } {
    this.derived ??= {
      local: this.entryList.flatMap((e) => (e.local ? [e.local] : [])),
      cloud: this.entryList.flatMap((e) => (e.cloud ? [e.cloud] : [])),
    };
    return this.derived;
  }

  /** The session locked: no encrypted name shows from this moment on, whatever the account takes to answer (docs/encrypted-folders.md). */
  lock(): void {
    // (A listing on its way was read, and its names opened, while the keys were here.)
    this.generation++;
    this.set({ entries: this.present(mergeLibrary(this.local, this.cloudKnown ? this.cloud : null)), folders: this.folderList.map(lockedFolder) });
  }

  /** Nothing in the list changed, but how it shows did (AI turned on or off shows chats as chats or as notes): draws it again. */
  redraw(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** Calls `listener` after every change. Returns how to stop. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(change: { entries?: LibraryEntry[]; folders?: Folder[]; shared?: CloudDocument[]; sharedFolders?: SharedFolder[] }): void {
    if (change.sharedFolders) this.sharedFolderList = change.sharedFolders;
    if (change.entries) {
      // A change made from `entries` brings the vault's along: they are kept apart (`setVaultEntries`).
      this.entryList = change.entries.filter((e) => !e.vault);
      this.derived = null;
      this.joined = null;
    }
    if (change.folders) this.folderList = change.folders;
    if (change.shared) this.sharedList = change.shared;
    for (const listener of [...this.listeners]) listener();
  }

  /**
   * Shows a change before it is saved (moved, renamed, made or deleted). A listing already on its
   * way is dropped, as it was asked for before: list again once the change is saved.
   */
  update(change: { entries?: LibraryEntry[]; folders?: Folder[]; shared?: CloudDocument[]; sharedFolders?: SharedFolder[] }): void {
    this.generation++;
    this.set(change);
  }

  /**
   * Shows these copies and account documents, some of them as they are stored: an encrypted one's name is sealed there, and shows opened
   * (`presentNow`). One not opened before is opened in a moment, and shown then.
   */
  private show(local: readonly SavedInfo[], cloud: readonly CloudDocument[]): void {
    this.set({ entries: this.present(mergeLibrary(local, this.cloudKnown ? cloud : null)) });
  }

  private present(merged: LibraryEntry[]): LibraryEntry[] {
    const { entries, unopened } = presentNow(merged, this.entryList, this.accountList);
    if (unopened.length) void openNames(unopened).then((any) => any && this.show(this.local, this.cloud));
    return entries;
  }

  /** This browser's copies changed (one saved, or uploaded): read them again. */
  async reloadLocal(): Promise<void> {
    this.localChanges++;
    const local = await localCopies(this.host.account());
    if (local) this.show(local, this.cloud);
  }

  /**
   * The account's id for a copy in this browser. Asked before the library is first read (a document opened from the account a moment
   * ago, say), it is read off the stored copy, rather than taken for one the account doesn't have.
   */
  async cloudIdOf(localId: string): Promise<string | undefined> {
    return this.local.find((l) => l.id === localId)?.cloudId ?? (await listSaved().catch(() => [])).find((l) => l.id === localId)?.cloudId;
  }

  /** A copy just saved (or opened from the account), shown without reading them all again. */
  putLocal(info: SavedInfo): void {
    this.localChanges++;
    this.show([info, ...this.local.filter((l) => l.id !== info.id)], this.cloud);
  }

  /** Documents just saved to the account (made, renamed or uploaded), shown without listing it again. */
  putCloud(...docs: CloudDocument[]): void {
    const ids = new Set(docs.map((d) => d.id));
    this.cloudKnown = true;
    this.show(this.local, [...docs, ...this.cloud.filter((d) => !ids.has(d.id))]);
  }

  /** Lists everything again in a moment (several changes in a row make one listing). */
  refreshSoon(delay = REFRESH_DELAY_MS): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  /**
   * Lists everything again. The first time, what this browser has (and the account's list as last
   * seen) shows at once, before the account answers. Overtaken by a later listing, it is done when
   * that one is: whoever waits for it reads a list at least as new as the one they asked for.
   */
  refresh(): Promise<void> {
    const number = ++this.listings;
    this.askedAt = performance.now();
    this.underWay = true;
    const listing = this.list(number).finally(() => {
      if (number === this.listings) this.underWay = false;
    });
    this.latest = listing;
    return listing;
  }

  /** Resolves once a listing asked for within the last `ms` is in: the one under way, or a new one if there is none. */
  recent(ms: number): Promise<void> {
    if (this.underWay) return this.latest!;
    return performance.now() - this.askedAt < ms ? Promise.resolve() : this.refresh();
  }

  /** When the newest listing was asked for, and whether it is still on its way. */
  private askedAt = -Infinity;
  private underWay = false;

  /** How many listings were asked for, and the newest one: an older one overtaken by it waits for it. */
  private listings = 0;
  private latest: Promise<void> | null = null;

  private async list(number: number): Promise<void> {
    clearTimeout(this.timer);
    const generation = ++this.generation;
    const account = this.host.account();
    // Dropped for a newer listing: its answer is the one to wait for. Dropped for a change shown here (`update`): done.
    const overtaken = () => (number !== this.listings ? this.latest! : undefined);
    if (!this.listed) {
      const start = await loadLocalLibrary(account);
      if (generation !== this.generation) return overtaken();
      this.cloudKnown = start.cloud !== null;
      this.accountList = account && !this.cloudKnown ? 'asking' : 'known';
      this.set({ entries: start.entries, folders: start.folders, shared: start.shared });
      clearTimeout(this.asking);
      if (this.accountList === 'asking')
        this.asking = setTimeout(() => {
          if (this.accountList !== 'asking') return;
          this.accountList = 'unreachable';
          this.show(this.local, this.cloud);
        }, ASKING_MS);
    }
    const localBefore = this.localChanges;
    const library = await loadLibrary(account, this.host.signedIn());
    // What it found out is told once the list shows it (the button at the top right reads the list), or now if it is dropped.
    const report = () => this.host.listed?.({ signedOut: library.signedOut, offline: library.offline });
    if (generation !== this.generation) {
      report();
      return overtaken();
    }
    // An upload answered (or a save was made) while the account was asked: the copies read before are older than those shown, and
    // would bring back "not sent" for a document the account has. Read them again.
    let local = library.local;
    let fresh: SavedInfo[] | null = null;
    if (this.localChanges !== localBefore) {
      fresh = await localCopies(account);
      if (generation !== this.generation) {
        report();
        return overtaken();
      }
      if (fresh) local = fresh;
    }
    this.listed = true;
    this.problemText = library.cloudProblem;
    // Unreachable, the account's list as last known stays (its copies here still show).
    if (library.cloud !== null || !account) this.cloudKnown = library.cloud !== null;
    this.accountList = account && !this.cloudKnown ? 'unreachable' : 'known';
    const unreachable = library.cloud === null && account && this.cloudKnown;
    const entries = unreachable ? this.present(mergeLibrary(local, this.cloud)) : fresh ? await presentEntries(fresh, library.cloud, library.folders, this.accountList) : library.entries;
    // Not listed this time: those shown, with their names opened or hidden as the session is now.
    const folders = library.folders ?? (await Promise.all(this.folderList.map(presentFolder)));
    if (generation !== this.generation) {
      report();
      return overtaken();
    }
    // Unless they couldn't be listed: what is shown is better than none.
    this.set({ entries, folders, ...(!library.cloudProblem && { shared: library.shared }), ...(library.sharedFolders && { sharedFolders: library.sharedFolders }) });
    report();
  }

  /** Who is listed changed (signed in or out): start again from what this browser has for them. */
  reset(): void {
    this.listed = false;
    this.cloudKnown = false;
  }
}
