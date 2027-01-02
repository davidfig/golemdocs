// Keeps the vault in step while the app is open: a quick look at the folder every few seconds, or every half minute
// while the window is hidden (a stat-only walk, so no file watcher is needed), a look at the account once a minute and
// when the window is shown again, and a sync whenever either changed. Syncs never overlap. Signed in, the other side is
// the account; signed out, it is the documents saved in this browser (vaultGuest.ts), so the folder works without an account.

import { pageTask } from '../pageTasks.ts';
import { CloudError } from '../cloud.ts';
import { addPointers, pointerState, writeGuide, type PointerState } from './agentGuide.ts';
import { desktopBridge, type DesktopBridge } from './bridge.ts';
import { ConvertWorker, startConvertWorker } from './convertClient.ts';
import { realHost, sharedApi } from './vaultHost.ts';
import { forgetTexts, vaultMemory } from './vaultMemory.ts';
import type { HeldAnswer } from './vaultHeld.ts';
import type { Left } from './vaultRemoval.ts';
import { watched, type Listing } from './vaultSeen.ts';
import { excludedFolders, keepsCopy, outsideDisk, setExcludedFolders, sharedRoot, syncShared, type MemoryFor, type SharedSyncReport } from './vaultShared.ts';
import { GUEST_ACCOUNT, readableIn, syncVault, TELL_WAITING_MS, type Readable, type SyncProgress, type SyncReport, type VaultCodec, type VaultHost } from './vaultSync.ts';
import type { LocalFile } from './vaultPlan.ts';

export type VaultState = 'off' | 'signedOut' | 'waiting' | 'syncing' | 'idle' | 'offline' | 'error' | 'access' | 'blocked' | 'wrongAccount';

export interface VaultStatus {
  state: VaultState;
  /** The vault folder, or null when none is chosen. */
  root: string | null;
  lastSync: number | null;
  report: SyncReport | null;
  /** While `syncing`: the step the sync is on, and when it moved to it (a step that lasts for minutes is stuck, and the dialog says so). */
  progress?: SyncProgress & { since: number };
  /** The first error of the last sync (for `access`: why the folder can't be read or written). */
  message?: string;
  /** What the last sync did to the copies of folders shared with this account (vaultShared.ts), when it kept any. */
  shared?: SharedSyncReport | null;
}

/** What the page lends the service. */
export interface VaultHooks {
  /** Resolves once the uploads the page has waiting are done, so documents that were just adopted by an account are there before the vault looks. */
  settled(): Promise<void>;
  /** A sync changed documents (in this browser or the account): the page's list of them is out of date, and so is an editor showing one of `touched` (their ids on that side). */
  changed(touched: string[]): void;
  /** As `VaultHost.outside`. */
  outside?(path: string, id?: string): Promise<boolean>;
  /** Signed out, a document here was made or changed from a file that came from outside. */
  cameIn?(localId: string): void;
  /** Documents a sync deleted and made again with the same bytes (`SyncReport.replaced`): the new one is as read as the old one was. */
  replaced?(pairs: NonNullable<SyncReport['replaced']>): void;
  /** Files that changed while their documents did, whose text is in a conflicted copy now (`SyncReport.conflicts`). */
  conflicted?(conflicts: SyncReport['conflicts']): void;
  /** A file that changed while its document did is never left alone, so the two still aren't put together. Told once. */
  stillWritten?(name: string): void;
  /** Files of an encrypted folder no longer decrypted into the vault are still there, readable (the app quit before it was locked, say). After every sync until `toldLeft`, null once a sync is sure that nothing is, but not one that locking runs: `putAway` answers that. */
  leftInVault?(left: Left | null): void;
  /** Files that may be readable ones of an encrypted folder were held: what they are is to be asked (`answerHeld`, `putOffHeld`). After every sync until then. */
  held?(files: readonly string[]): void;
  /** Files that couldn't be encrypted into the folder the person said, and why. They stay held, and aren't asked about again on their own until the next start. */
  notEncrypted?(files: readonly string[], message: string): void;
  /** This browser's ids for the documents open in an editor: the sync leaves their copies to `changed`. */
  openLocalIds?(): string[];
  /** The vault's audio and video too big for the account (see `SyncReport.inPlace`), after every sync, in the folder `root`. */
  inPlace?(files: LocalFile[], root: string): void;
  /**
   * Whether the convert worker died with `message` because the site was updated while this page was open (its script went with the old
   * build): the page offers its reload then, and the sync says to reload rather than that the worker failed.
   */
  oldBuild?(message: string): Promise<boolean>;
}

/** What the shell answers to a scan while iCloud Drive is still downloading files into the folder (desktop/src-tauri/src/icloud.rs). */
export const ICLOUD_DOWNLOADING = 'icloud-downloading';

/**
 * On a phone, a file that iCloud Drive took off the device while a sync runs reads as one that isn't there (its placeholder has another name),
 * and would be written over or taken for gone. The scan says whether there are placeholders, so a file that isn't there is only believed after
 * one: at most one a second, as a first sync asks about every file it is about to write.
 */
export function tellingPlaceholders<T extends Pick<DesktopBridge, 'scan' | 'read'>>(disk: T, now: () => number = Date.now): T {
  let checked = -Infinity;
  return {
    ...disk,
    async read(path: string) {
      try {
        return await disk.read(path);
      } catch (error) {
        if (!path.startsWith('.') && now() - checked >= 1000) {
          await disk.scan(); // (fails with `ICLOUD_DOWNLOADING` while there are any)
          checked = now();
        }
        throw error;
      }
    },
  };
}

const LOOK_MS = 4000;
/** The desktop shell keeps the page's timers running while its window is hidden or the screen is locked, so the vault stays in step then too, at a pace that leaves the battery alone. */
const HIDDEN_LOOK_MS = 30_000;
const ACCOUNT_MS = 60_000;
/** The longest the page's own uploads are waited for before a sync looks anyway. */
const SETTLE_MS = 20_000;
/**
 * A sync that has stayed on one step (one phase, one file) this long is stuck, most likely on a request that will never
 * settle: it is let go of and a new one started. Requests give up on their own after `ANSWER_MS` (cloud.ts), so this is the
 * backstop for whatever else could hang. Without it one stuck sync stops every later one until the app is restarted.
 */
export const STUCK_MS = 10 * 60_000;
/** A sync slower than this is noted in the app's log even when it went well. */
const SLOW_MS = 60_000;

/** Whether a sync that moved to its current step at `since` is stuck at `now`. */
export function syncStuck(since: number, now: number): boolean {
  return now - since >= STUCK_MS;
}

/** Thrown by a sync that was let go of as stuck, at its next step, so it changes nothing more. */
export class SyncAbandoned extends Error {
  constructor() {
    super('the sync was let go of as stuck');
    this.name = 'SyncAbandoned';
  }
}

/** `target`, with every method throwing `SyncAbandoned` once `gone()` is true. */
export function abandonable<T extends object>(target: T, gone: () => boolean): T {
  return new Proxy(target, {
    get(object, key) {
      const value: unknown = Reflect.get(object, key);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (gone()) throw new SyncAbandoned();
        return (value as (...a: unknown[]) => unknown).apply(object, args);
      };
    },
  });
}

/** The sync's host, with each part let go of when the sync is (see `abandonable`). */
function abandonableHost(host: VaultHost, gone: () => boolean): VaultHost {
  return {
    ...host,
    disk: abandonable(host.disk, gone),
    memory: abandonable(host.memory, gone),
    cloud: abandonable(host.cloud, gone),
    codec: abandonable(host.codec, gone),
    hash: (bytes) => {
      if (gone()) throw new SyncAbandoned();
      return host.hash(bytes);
    },
  };
}

/** Whether a tick of the timer should look at the folder, `sinceLook` ms after the last look. */
export function lookDue(hidden: boolean, sinceLook: number): boolean {
  return !hidden || sinceLook >= HIDDEN_LOOK_MS;
}

export class VaultService {
  private status: VaultStatus = { state: 'off', root: null, lastSync: null, report: null };
  private listeners = new Set<(status: VaultStatus) => void>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  /** Counts syncs; a sync whose number is no longer the latest was let go of as stuck, and touches nothing more. */
  private generation = 0;
  private wanted = false;
  /** The folder as the last sync left it; null when something in it changed that the sync did not see, so the next look syncs. */
  private signature: string | null = null;
  private lastAccountLook = 0;
  private lastLook = 0;
  /** The folder the agent guide was last written to this session (agentGuide.ts): it is written once per folder. */
  private guideRoot: string | null = null;

  /** `account` is the signed-in account (null: none, so the vault keeps the documents saved in this browser). */
  constructor(
    private readonly bridge: DesktopBridge,
    private readonly account: () => string | null,
    private readonly hooks: VaultHooks = { settled: async () => {}, changed: () => {} },
    /** Converts files on another thread; the default starts the page's own worker the first time it is needed. */
    private readonly codec: VaultCodec = new ConvertWorker(startConvertWorker),
  ) {}

  /** The service for this page, or null in a browser (there is no folder to keep). */
  static create(account: () => string | null, hooks: VaultHooks): VaultService | null {
    const bridge = desktopBridge();
    return bridge ? new VaultService(bridge, account, hooks, new ConvertWorker(startConvertWorker, undefined, undefined, hooks.oldBuild)) : null;
  }

  /** Whether the folder is kept with an account (else with the documents saved in this browser). */
  get signedIn(): boolean {
    return this.account() !== null;
  }

  /** The folder is fixed (iCloud Drive on a phone): it cannot be chosen or stopped. */
  get fixed(): boolean {
    return this.bridge.fixed;
  }

  get current(): VaultStatus {
    return this.status;
  }

  subscribe(listener: (status: VaultStatus) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** The outcome of the last sync, as `logOutcome` last saw it. */
  private lastOutcome = 'idle ';

  /**
   * Logs how a sync ended when it ended differently from the one before (so a folder that stays offline or failing is noted
   * once, not every few seconds), or when `notable` (it changed something, or was slow). A quiet idle sync is not logged.
   */
  private logOutcome(outcome: string, notable: boolean, line: () => string): void {
    if (notable || outcome !== this.lastOutcome) this.log(line());
    this.lastOutcome = outcome;
  }

  /** A line in the app's log (desktop only; a shell too old to keep one skips it). */
  private log(text: string): void {
    void this.bridge.log?.(`${new Date().toISOString()} vault: ${text}`);
  }

  /** Files whose long wait the person has been told of (`stillWritten`). */
  private toldWaiting = new Set<string>();

  private set(patch: Partial<VaultStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) listener(this.status);
  }

  /** Looks for a remembered folder and starts keeping it. Call again after signing in or out. */
  async start(): Promise<void> {
    const root = await this.bridge.root().catch(() => null);
    this.set({ root });
    this.timer ??= setInterval(() => {
      if (lookDue(document.visibilityState === 'hidden', Date.now() - this.lastLook)) void this.look();
    }, LOOK_MS);
    addEventListener('focus', this.onWake);
    addEventListener('online', this.onWake);
    addEventListener('visibilitychange', this.onShown);
    if (root) this.wanted = true;
    this.log(root ? `keeping ${root} (${this.signedIn ? 'signed in' : 'signed out'})` : 'no folder chosen');
    this.lastAccountLook = 0; // signing in or out changes what the folder is kept with
    this.set({ state: root ? 'waiting' : 'off' });
    void this.look();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    removeEventListener('focus', this.onWake);
    removeEventListener('online', this.onWake);
    removeEventListener('visibilitychange', this.onShown);
  }

  /** A phone only syncs while the app is in front, so coming back to it is when to look (focus doesn't fire there). */
  private onShown = (): void => {
    if (document.visibilityState === 'visible') this.onWake();
  };

  private onWake = (): void => {
    this.lastAccountLook = 0;
    // Back from System Settings: ask again.
    if (this.status.state === 'access') void this.syncNow();
    else void this.look();
  };

  /** Asks for a folder and starts keeping it. Returns false if the person cancelled. */
  async choose(): Promise<boolean> {
    const before = this.status.root;
    const root = await this.bridge.choose();
    if (!root) return false;
    if (before && before !== root) await this.leave(before);
    this.signature = null;
    this.wanted = true;
    this.set({ root, state: 'waiting', report: null, message: undefined });
    void this.syncNow();
    return true;
  }

  /** Starts keeping the folder a new desktop install uses (`GolemDocs` in the home folder). Returns false where there is none. */
  async useDefault(): Promise<boolean> {
    const root = await this.bridge.useDefault();
    if (!root) return false;
    if (root === this.status.root) return true;
    if (this.status.root) await this.leave(this.status.root);
    this.signature = null;
    this.wanted = true;
    this.set({ root, state: 'waiting', report: null, message: undefined });
    void this.syncNow();
    return true;
  }

  /** Shows the folder in Finder (Explorer, the file manager). */
  reveal(): Promise<void> {
    return this.bridge.reveal();
  }

  /** Shows a file or folder of the vault (`revealPath`) selected in Finder (File Explorer, the file manager). */
  revealItem(path: string): Promise<void> {
    return this.bridge.revealItem(path);
  }

  /** Asks again, after the person allowed the folder or fixed what was wrong. Macs ask for permission again only after the first refusal is undone in System Settings. */
  async retry(): Promise<void> {
    await this.syncNow();
  }

  /** Opens the system's privacy settings, where a refused folder is allowed. */
  openPrivacy(): Promise<void> {
    return this.bridge.openPrivacy();
  }

  /** Stops using the folder. Its files stay where they are. */
  async forget(): Promise<void> {
    const before = this.status.root;
    await this.bridge.forget();
    this.wanted = false;
    if (before) await this.leave(before);
    this.set({ root: null, state: 'off', report: null, message: undefined });
  }

  /** Lets go of a running sync, for good: the person is clearing this browser's data. */
  end(): void {
    this.wanted = false;
    this.stop();
    this.letGo();
  }

  /** The folder at `root` is no longer the vault: a sync of it that is running changes nothing more, and the texts kept to merge from go. */
  private async leave(root: string): Promise<void> {
    this.told.clear();
    this.answers.clear();
    this.puttingOff.clear();
    this.letGo();
    await forgetTexts(root).catch(() => undefined); // (storage is blocked: nothing could be kept there either)
  }

  private letGo(): void {
    this.generation++; // it throws at its next step and leaves `running` alone
    this.running = false;
    this.set({ progress: undefined });
  }

  /** Which instruction files at the top of the folder agents read, and which of them don't point to the app's guide yet. Null with no folder, or on a phone. */
  async agentFiles(): Promise<PointerState | null> {
    if (!this.status.root || this.bridge.fixed) return null;
    return pointerState(this.bridge);
  }

  /**
   * Adds `line` (it names the guide) to the instruction files that lack it, or makes an AGENTS.md with `heading` and the line;
   * the person asked for it in File › Vault Folder. Waits for a running sync, then syncs, so the files reach the account.
   */
  async pointAgents(line: string, heading: string): Promise<string[]> {
    if (!this.status.root || this.bridge.fixed) return [];
    while (this.running) await new Promise((resolve) => setTimeout(resolve, 100));
    // Held like a sync, so none starts halfway through.
    this.running = true;
    let written: string[];
    try {
      await writeGuide(this.bridge);
      written = await addPointers(this.bridge, line, heading);
    } finally {
      this.running = false;
    }
    void this.syncNow();
    return written;
  }

  /** Moves the running sync to a step. The time only restarts when the step changes, so the dialog can tell a long step from progress. */
  private progress(progress: SyncProgress): void {
    const previous = this.status.progress;
    const same = previous?.phase === progress.phase && previous.path === progress.path;
    this.set({ state: 'syncing', progress: { ...progress, since: same ? previous.since : Date.now() } });
  }

  /** What the folder holds: its files, and its folders (an empty one made or removed is a change too). */
  private async listing(): Promise<Listing> {
    const [files, folders] = await Promise.all([this.bridge.scan(), this.bridge.folders()]);
    return { files, folders: folders ?? [] };
  }

  /** Which of these files are in the folder now, however the account is; null when the folder can't be reached. */
  async stillThere(paths: readonly string[]): Promise<string[] | null> {
    try {
      await this.bridge.check();
      const there = new Set((await this.bridge.scan()).map((f) => f.path));
      return paths.filter((path) => there.has(path));
    } catch {
      return null;
    }
  }

  /**
   * The files in the folder that are, or may be, readable ones of encrypted folders, going by what this computer remembers, however the account
   * is. `mine`: the vault is the one signed in now's. `reached`: the folder could be looked at; if not, the files are those it is known to have had.
   */
  async readable(): Promise<Readable & { mine: boolean; reached: boolean }> {
    const root = this.status.root;
    const text = root ? await vaultMemory(root).load().catch(() => null) : null;
    const mine = (known: Readable) => known.account === (this.account() ?? GUEST_ACCOUNT);
    const known = readableIn(text, null);
    if (!known.any) return { ...known, mine: mine(known), reached: true };
    try {
      await this.bridge.check();
      return { ...readableIn(text, await this.bridge.scan()), mine: mine(known), reached: true };
    } catch {
      return { ...known, mine: mine(known), reached: false };
    }
  }

  /** A listing as text, which changes when anything in it does. */
  private fingerprint({ files, folders }: Listing): string {
    return [...files.map((f) => `${f.path}|${f.size}|${f.mtimeMs}`), ...folders.map((f) => `${f}/`)].join('\n');
  }

  private async look(): Promise<void> {
    pageTask('vault sync');
    this.lastLook = Date.now();
    const progress = this.status.progress;
    if (this.running && progress && syncStuck(progress.since, Date.now())) {
      this.log(`sync stuck for ${Math.round((Date.now() - progress.since) / 60_000)} min at ${progress.phase}${progress.path ? ` (${progress.path})` : ''}; starting again`);
      this.generation++; // the stuck one throws at its next step and leaves `running` alone
      this.running = false;
      this.set({ progress: undefined });
    }
    // A sync that ended with errors is not started again every few seconds (that would repeat the same failures for ever): it tries again with the next look at the account.
    // A refused folder waits for the person (Try Again, or coming back to the window), not for a retry every few seconds.
    if (!this.wanted || this.running || !this.status.root || this.status.state === 'access') return;
    if (this.status.state === 'waiting' && this.status.message === ICLOUD_DOWNLOADING) return void (await this.syncNow());
    try {
      const local = this.fingerprint(await this.listing());
      const due = Date.now() - this.lastAccountLook >= ACCOUNT_MS;
      if (local !== this.signature || due || this.status.state === 'offline') await this.syncNow();
    } catch {
      await this.syncNow(); // the folder was moved or is unreadable: the sync checks it and says why
    }
  }

  /**
   * Runs a sync once the one running (if any) is done: for a change that has to be seen now, such as an encrypted folder decrypted into the
   * vault or no longer (docs/encrypted-folders.md), which a sync already under way listed before.
   */
  async syncAfterCurrent(options: { settle?: boolean } = {}): Promise<SyncReport | null> {
    while (this.running) await new Promise((resolve) => setTimeout(resolve, 200));
    return this.syncNow(options);
  }

  /** The folders whose left files the person has been told of, until a sync has remembered it. */
  private told = new Set<string>();

  /** The person has seen what is left in these folders (`Left.folders`): it is not told again. */
  toldLeft(folders: readonly string[]): void {
    if (!folders.length) return;
    for (const folder of folders) this.told.add(folder);
    this.lastAccountLook = 0; // remembered at the next look, not in a minute
  }

  /** This page load, in the vault's state: with an encrypted folder decrypted into the vault by another one, the app ended before it was locked. */
  private readonly run = crypto.randomUUID();
  /** What the person said of held files (`SyncReport.held`), and those they put off, until a sync has done it. */
  private answers = new Map<string, HeldAnswer>();
  private puttingOff = new Set<string>();

  /** The person said what these held files are: the next sync, now, adds them. */
  answerHeld(answers: ReadonlyMap<string, HeldAnswer>): Promise<SyncReport | null> {
    for (const [path, answer] of answers) this.answers.set(path, answer);
    return this.syncAfterCurrent();
  }

  /** The person will say what these held files are later: they stay held, and are not asked about again on their own. */
  putOffHeld(files: readonly string[]): void {
    if (!files.length) return;
    for (const path of files) this.puttingOff.add(path);
    this.lastAccountLook = 0; // remembered at the next look, not in a minute
  }

  /** Whether the person was told of all this while the sync that found it ran (the next one remembers it). */
  hasTold(left: Left): boolean {
    return left.folders.length > 0 && left.folders.every((folder) => this.told.has(folder));
  }

  /** Whether a file of the vault folder is one looked for, synced yet or not. */
  async has(wanted: (path: string) => boolean): Promise<boolean> {
    return !!this.status.root && (await this.bridge.scan()).some((file) => wanted(file.path));
  }

  /** The vault folder's path, or null while there is none (or the folder is fixed, as a phone's iCloud Drive one is). */
  get desktopRoot(): string | null {
    return this.bridge.fixed ? null : this.status.root;
  }

  /**
   * Runs one sync now. `allowMassDelete` is for after the person confirmed a plan that was held back; `settle` when there is no later one to
   * leave a file still being written to (vaultEnding.ts). Answers what it did, or null if it didn't get to the end.
   */
  async syncNow(options: { allowMassDelete?: boolean; settle?: boolean } = {}): Promise<SyncReport | null> {
    const root = this.status.root;
    if (this.running || !root) return null;
    this.running = true;
    const generation = ++this.generation;
    const current = () => generation === this.generation;
    const started = Date.now();
    this.progress({ phase: 'access' });
    try {
      try {
        await this.bridge.check();
      } catch (error) {
        if (!current()) return null;
        this.set({ state: 'access', progress: undefined, message: error instanceof Error ? error.message : String(error) }); // the shell rejects with a string
        return null;
      }
      // Files still coming down from iCloud Drive: wait, and the next look tries again.
      try {
        await this.bridge.scan();
      } catch (error) {
        if (!current()) return null;
        if (String(error) === ICLOUD_DOWNLOADING) {
          this.set({ state: 'waiting', progress: undefined, message: ICLOUD_DOWNLOADING });
          return null;
        }
      }
      if (this.account()) {
        this.progress({ phase: 'uploads' });
        // Uploads that never finish (offline, a failing save) must not keep the vault from looking.
        await Promise.race([this.hooks.settled(), new Promise((resolve) => setTimeout(resolve, SETTLE_MS))]);
      }
      if (!current()) return null;
      const account = this.account(); // signing out can happen while waiting
      const gone = () => !current();
      const seen = watched(this.bridge.fixed ? tellingPlaceholders(this.bridge) : this.bridge);
      const real = realHost(root, seen.disk, this.codec, account, () => this.hooks.openLocalIds?.() ?? [], this.hooks);
      // Copies of folders shared with this account are kept apart (vaultShared.ts): the vault's own sync never sees them.
      const memoryFor: MemoryFor = (name) => vaultMemory(`${root}\n${name}`);
      const copies = account ? await sharedRoot(memoryFor).catch(() => null) : null;
      if (!current()) return null;
      if (copies) real.disk = outsideDisk(real.disk, copies);
      const host = abandonableHost(real, gone);
      const told = [...this.told];
      const [answers, putOff] = [new Map(this.answers), [...this.puttingOff]];
      const report = await syncVault(host, { ...options, told, run: this.run, answers, putOff, progress: (p) => current() && this.progress(p) });
      if (!current()) return null;
      if (!report.wrongAccount) {
        for (const folder of told) this.told.delete(folder);
        for (const [path, answer] of answers) if (this.answers.get(path) === answer) this.answers.delete(path);
        for (const path of putOff) this.puttingOff.delete(path);
      }
      let shared: SharedSyncReport | null = null;
      if (account && !report.wrongAccount && !report.blocked) {
        try {
          shared = await syncShared({ disk: abandonable(seen.disk, gone), memory: memoryFor, api: sharedApi(), codec: this.codec, hash: host.hash, account, outside: real.outside, wanted: keepsCopy, excluded: excludedFolders, setExcluded: setExcludedFolders, watch: { run: this.run, settle: options.settle, open: report.watch?.open, unclean: report.watch?.unclean, deleted: report.watch?.deleted, createIn: real.cloud.createIn, heldElsewhere: report.watch?.held, answers, putOff }, progress: (p) => current() && this.progress(p) });
          for (const { label, report: copy } of shared.copies) {
            report.conflicts.push(...copy.conflicts);
            if (copy.held) {
              const [files, ask] = [copy.held.files, copy.held.ask].map((paths) => paths.map((path) => `${shared!.root}/${label}/${path}`));
              report.held = { files: [...(report.held?.files ?? []), ...files!], ask: [...(report.held?.ask ?? []), ...ask!], locked: report.held?.locked ?? [] };
            }
            if (copy.notEncrypted) (report.notEncrypted ??= []).push(...copy.notEncrypted.map((f) => ({ ...f, path: `${shared!.root}/${label}/${f.path}` })));
            if (copy.waiting) (report.waiting ??= []).push(...copy.waiting);
            report.errors.push(...copy.errors.map((e) => ({ ...e, message: `${shared!.root}/${label}: ${e.message}` })));
            for (const key of ['downloaded', 'uploaded', 'created', 'renamed', 'movedHere', 'deletedHere', 'trashed', 'foldersRemoved', 'foldersMade', 'foldersMoved'] as const) report[key] += copy[key];
          }
        } catch (error) {
          if (error instanceof SyncAbandoned) throw error;
          // The shares could not be listed (offline, say): the copies are left as they are until the next sync.
        }
        if (!current()) return null;
      }
      // What the sync itself wrote is not a change to sync again; what came while it ran is (vaultSeen.ts).
      const listing = await this.listing();
      if (!current()) return null;
      // (Nor is a file that is waited for: it is looked at again soon, changed or not.)
      this.signature = seen.unseen(listing) || report.waiting ? null : this.fingerprint(listing);
      // The guide for ai apps, once the folder is known to be this account's. A phone keeps `.golemdocs/` outside the shared folder, where no agent would see it.
      if (!report.wrongAccount && !this.bridge.fixed && this.guideRoot !== root) {
        this.guideRoot = root;
        await writeGuide(this.bridge).catch(() => (this.guideRoot = null));
      }
      this.lastAccountLook = Date.now();
      // Signed out, a folder that belongs to an account waits for that account to sign in.
      const state: VaultState = report.wrongAccount ? (account ? 'wrongAccount' : 'signedOut') : report.blocked ? 'blocked' : report.errors.length ? 'error' : 'idle';
      this.set({ state, report, shared, progress: undefined, lastSync: Date.now(), message: report.errors[0]?.message });
      const changes = report.downloaded + report.uploaded + report.created + report.renamed + report.movedHere + report.deletedHere + report.trashed + report.foldersRemoved + report.foldersMade + report.foldersMoved;
      const took = Date.now() - started;
      this.logOutcome(`${state} ${report.errors[0]?.message ?? ''}`, changes > 0 || took >= SLOW_MS, () => `sync ${state} in ${Math.round(took / 1000)} s: ${changes} change(s)${report.errors.length ? `, ${report.errors.length} error(s), first: ${report.errors[0].message}` : ''}`);
      if (report.replaced) this.hooks.replaced?.(report.replaced);
      if (changes > 0) this.hooks.changed(report.touched);
      if (report.conflicts.length) this.hooks.conflicted?.(report.conflicts);
      if (!options.settle && !report.wrongAccount && (report.left || !report.leftUnsure)) this.hooks.leftInVault?.(report.left ?? null);
      if (report.notEncrypted) {
        const files = report.notEncrypted.map((f) => f.path);
        this.putOffHeld(files);
        this.hooks.notEncrypted?.(files, report.notEncrypted[0]!.message);
      }
      // (Put off while this sync ran: the next one remembers it.)
      const ask = (report.held?.ask ?? []).filter((path) => !this.puttingOff.has(path) && !this.answers.has(path));
      if (ask.length && !options.settle) this.hooks.held?.(ask);
      const long = new Set((report.waiting ?? []).filter((w) => w.waited >= TELL_WAITING_MS).map((w) => w.name));
      for (const name of long) if (!this.toldWaiting.has(name)) this.hooks.stillWritten?.(name);
      this.toldWaiting = long;
      // Audio and video too big for the account: the page lists them as on this computer only (none for a folder that isn't this account's).
      this.hooks.inPlace?.(report.wrongAccount ? [] : (report.inPlace ?? []), root);
      return report;
    } catch (error) {
      if (!current() || error instanceof SyncAbandoned) return null;
      const offline = error instanceof TypeError || (error instanceof CloudError && error.status >= 500);
      const reason = error instanceof Error ? error.message : String(error);
      this.logOutcome(`failed ${reason}`, false, () => `sync failed after ${Math.round((Date.now() - started) / 1000)} s: ${reason}`);
      this.set({ progress: undefined, state: offline ? 'offline' : error instanceof CloudError && error.status === 401 ? 'signedOut' : 'error', message: error instanceof Error ? error.message : String(error) });
      return null;
    } finally {
      if (current()) this.running = false;
    }
  }
}
