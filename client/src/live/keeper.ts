// Keeping live blocks up to date across the vault (docs/live-blocks.md §5-6). The vault graph is the search index's list of
// the sources each document's live blocks show (docx search/links.ts, kept apart from its other links), turned around: from a
// source to the documents that depend on it. When a source is saved, its dependents are updated after a pause in editing, and theirs
// after them, in order, each once. A document is also checked when it is opened, and after a sync brings in a changed source.
//
// The app's side (where documents are kept, the open one, uploads) comes in as `KeeperDeps`, so this is testable alone.

import type { LiveOptions, LiveOwner } from './owner.ts';
import { embedTitle, sourceTitle } from '@golemdocs/docx';
import { builtinReads, parseBuiltin } from './builtinAddress.ts';
import { nameHashes, type HiddenTitles } from './hiddenTitles.ts';
import { mayHoldEmbeds } from './hosts.ts';
import { isMediaName } from '../media/mediaFiles.ts';
import { buttonScript, isScriptSource, scriptPathOf } from './scriptAddress.ts';
import type { SourceFile } from './sources.ts';
import type { LiveResult } from './result.ts';
import type { UpdateReport } from './update.ts';
import type { StoredLookup, StoredSource, StoredUpdater } from './storedLookup.ts';

/** How long after the last save of a source its dependents wait (the open sheet saves every second or two while edited). */
export const LIVE_PAUSE_MS = 30_000;

/** How an update of one document went. */
export type UpdateOutcomeKind = 'written' | 'unchanged' | 'notNow';

export interface KeeperEntry {
  key: string;
  name: string;
  updatedAt?: number;
}

export interface KeeperDeps<E extends KeeperEntry> {
  /** The documents there are. */
  entries(): readonly E[];
  /** Whose blocks to update (owner.ts); absent, every block counts as the person's. */
  owner?(): Promise<LiveOwner>;
  /** For each document with live blocks, the titles of their sources as written. */
  links(): Promise<ReadonlyMap<string, readonly string[]>>;
  /**
   * The titles one document's live blocks show, without bringing every document's index up to date as `links` does (a document
   * being opened asks only about itself). Missing: taken from `links`.
   */
  linksOf?(key: string): Promise<readonly string[]>;
  /** The document a title names, as written in the document `from` (its folder counts for plain and relative titles). */
  find(title: string, from: E): E | undefined;
  /** The documents in the folder a path names, as written in `from`, and in its subfolders; null when there is no such folder. */
  folder(path: string, from: E): readonly E[] | null;
  /** A document's stored bytes, or null. */
  read(entry: E): Promise<ArrayBuffer | null>;
  /** A drawing's SVG and a picture of it, for a source that is one (null when it is not a drawing), where updates run on the page. */
  drawing(bytes: Uint8Array): Promise<SourceFile['drawing'] | null>;
  /**
   * Runs an update away from the page (the live worker, docs/live-blocks.md §6): the document and its sources' bytes are
   * handed over, and only the new bytes come back. Missing: updates run on the page.
   */
  updater?: StoredUpdater;
  /** Whether a document is encrypted: one that isn't takes nothing from it (docs/encrypted-folders.md, *Live blocks*); none is when missing. */
  encrypted?(entry: E): boolean;
  /** The names of the encrypted documents, as far as they are known (missing: as they are listed). */
  hiddenTitles?(): HiddenTitles;
  /**
   * Documents whose live blocks `links` can't tell (too big for the index, or it is missing or out of date): they are looked at themselves
   * when a document is newly encrypted. `learned` is told what their blocks show.
   */
  unlisted?(): Promise<readonly E[]>;
  learned?(entry: E, titles: string[]): Promise<void>;
  /** Drops the pictures there are of an ordinary document, here and in the account, before what it held of an encrypted one goes; false when that can't be done now. */
  dropPictures?(entry: E): Promise<boolean>;
  /** An ordinary document's bytes without what it still holds of encrypted ones, before another shows it (null: as they are). */
  cleaned?(entry: E, bytes: Uint8Array): Promise<Uint8Array | null>;
  /** A script's result for a block in `from` (docs/live-blocks.md §8), given nothing encrypted when `ordinary`; missing where scripts can't run. */
  script?(from: E, path: string, ordinary: boolean): Promise<LiveResult>;
  /**
   * What a script's last run read (vault paths; a folder ends in `/`) and the scripts it is made of: a block showing it
   * depends on those as on its source.
   */
  scriptReads?(path: string): readonly string[];
  /** A button block's label, from its action (docs/live-blocks.md §8). */
  button?(path: string): Promise<LiveResult>;
  /** A document exported as a PDF for the live export `into`, from its stored bytes; null when that can't be done now. */
  exportPdf?(entry: E, bytes: Uint8Array, into: E): Promise<Uint8Array | null>;
  /** Whether a document's blocks may be updated now (not while others edit it, say); yes when missing. Asked before it is read. */
  writable?(entry: E): boolean;
  /** Stores a document's new bytes (and shows them, if it is the open one); false when that can't be done now. */
  write(entry: E, bytes: Uint8Array): Promise<boolean>;
  /** Told how each update of a document went (including when nothing needed doing). */
  report?(entry: E, report: UpdateReport): void;
}

/** A file that can't be read as what it is (damaged, or not what its name says) is read no more than this often while the app is open. */
const MAX_READS = 3;

/** Handed out for an encrypted document. */
const HIDDEN: StoredSource = { name: '', key: '', stored: new Uint8Array(), encrypted: true };

export class LiveKeeper<E extends KeeperEntry> {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending = new Set<string>();
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly deps: KeeperDeps<E>,
    private readonly pause = LIVE_PAUSE_MS,
  ) {}

  /** A document was saved: what depends on it is updated once editing pauses. */
  saved(key: string): void {
    this.pending.add(key);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.pause);
  }

  /** Updates now what is waiting (the app is hidden, the source closed); resolves when done. */
  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const keys = [...this.pending];
    this.pending.clear();
    if (keys.length) this.running = this.running.then(() => this.dependentsOf(keys)).catch((e: unknown) => console.error(e));
    return this.running;
  }

  /** Brings one document's blocks up to date (opening it, or after a sync changed it); whether it was rewritten. */
  check(key: string, options: LiveOptions = {}): Promise<boolean> {
    return this.outcome(key, options).then((outcome) => outcome === 'written');
  }

  /**
   * The same, saying whether the document was rewritten, needed nothing, or could not be done now (it could not be read or
   * written, or the update failed): background updates try the last again later.
   */
  outcome(key: string, options: LiveOptions = {}): Promise<UpdateOutcomeKind> {
    const run = this.running.then(async () => {
      const entry = this.deps.entries().find((e) => e.key === key);
      return entry ? this.update(entry, options) : 'unchanged';
    });
    this.running = run.then(
      () => undefined,
      () => undefined,
    );
    return run.catch((): UpdateOutcomeKind => 'notNow');
  }

  /**
   * What a block of this address shows, its document found from the top of the vault (`/Books/Budget.xlsx#Total`): a
   * script reads a sheet so. Seen from `from`, or from the top of the vault. `ordinary`: for a document that isn't encrypted.
   */
  async produce(address: string, from?: E, ordinary = false): Promise<LiveResult> {
    const at = from ?? this.topOfVault();
    if (!at) return { kind: 'error', code: 'missing', detail: address };
    const { resultOf, sourceLookupOf } = await import('./stored.ts');
    return resultOf(address, sourceLookupOf(this.lookup(at, await this.deps.links(), ordinary), (bytes) => this.deps.drawing(bytes)));
  }

  /**
   * `bytes` of `entry`, about to be readable or sent, without what its blocks hold of encrypted documents (null: as they are). Nothing is
   * brought up to date otherwise, and what a script read by the folder waits for its block's next update. The bytes themselves are looked
   * at: what the index says is of another version of them, or nothing. `entry` needn't be one of the documents there are.
   */
  async withoutEncrypted(entry: E, bytes: Uint8Array): Promise<Uint8Array | null> {
    const hidden = (e: E): boolean => this.deps.encrypted?.(e) === true;
    if (isMediaName(entry.name) || !this.deps.entries().some(hidden)) return null;
    const lookup: StoredLookup = {
      file: async (title) => {
        const found = this.deps.find(title, entry);
        if (!found) return null;
        if (hidden(found)) return HIDDEN;
        // (One that shows one of them is read as an update would: this may hold what that showed.)
        const links = await this.deps.links();
        return this.leadsTo(found, hidden, links) ? this.lookup(entry, links, true).file(title) : null;
      },
      // (Asked for only when what a list holds names one of them: hiddenTitles.ts.)
      folder: async (path) => this.lookup(entry, await this.deps.links(), true).folder!(path),
      script: async (path) => {
        const read = [path, ...(this.deps.scriptReads?.(path) ?? [])].filter((p) => !p.endsWith('/')).map((p) => this.deps.find(`/${p}`, entry));
        return { kind: 'error', code: read.some((e) => e && hidden(e)) ? 'encrypted' : 'missing' };
      },
      button: async (path) => {
        const found = this.deps.find(`/${path}`, entry);
        return { kind: 'error', code: found && hidden(found) ? 'encrypted' : 'missing' };
      },
    };
    const owner = await this.deps.owner?.();
    const sending = this.deps.hiddenTitles?.() ?? { salt: '', hashes: this.deps.entries().filter(hidden).flatMap((e) => nameHashes(e.name, '')) };
    const { bytes: clean, report } = await this.updater(bytes.slice(), entry.name, lookup, { sending, ...(owner && { owner }) });
    return report.withheld ? clean : null;
  }

  /** The titles the live blocks in these bytes show, as the index would list them. Throws when it can't be told. */
  async titlesIn(name: string, bytes: Uint8Array): Promise<string[]> {
    return (await this.shownIn(name, bytes)).live;
  }

  /** What these bytes show: the titles their live blocks do, and those they embed. */
  private async shownIn(name: string, bytes: Uint8Array): Promise<{ live: string[]; embeds: string[] }> {
    const nothing = async (): Promise<null> => null;
    const missing = async (): Promise<LiveResult> => ({ kind: 'error', code: 'missing' });
    // Every block says it has no source, and nothing is kept.
    const { report } = await this.updater(bytes.slice(), name, { file: nothing, folder: nothing, script: missing, button: missing }, { list: true });
    return { live: [...new Set(report.problems.map((p) => sourceTitle(p.source)))], embeds: [...new Set((report.embeds ?? []).map(embedTitle))] };
  }

  /**
   * These documents are encrypted now: what the blocks of ordinary ones hold of them goes, with the pictures of those, in the documents that
   * show one through others too. `leads`: all that show one. Not `done` when some couldn't be looked at or written now: to be asked again,
   * unless `stuck`, when all of those are files that can't be read as what they are. `still`: whether that is wanted yet.
   */
  async hide(keys: string[], still: () => boolean = () => true): Promise<{ done: boolean; stuck: boolean; leads: E[] }> {
    const first = await this.inTurn(() => this.takeOut(keys, new Map(), still));
    // Those the index can't tell about may be big, and have to be fetched: one at a time, and nothing waits for them.
    const more = await this.lookedAt(still);
    const { failed, leads } = more.shows.size ? await this.inTurn(() => this.takeOut(keys, more.shows, still)) : first;
    return { done: !failed && !more.later && !more.never, stuck: !failed && !more.later, leads };
  }

  /** Which version of documents saved by someone else was looked at, by key. */
  private readonly lookedAgain = new Map<string, number>();

  /**
   * These documents were last saved by someone they are shared with, who may still have had on screen what was taken out of them, and sends the
   * whole document: one whose blocks show what is encrypted is looked at again, once for each version of it.
   */
  async savedByOthers(entries: readonly E[]): Promise<void> {
    const hidden = (e: E): boolean => this.deps.encrypted?.(e) === true;
    const fresh = entries.filter((e) => !hidden(e) && this.lookedAgain.get(e.key) !== (e.updatedAt ?? 0));
    if (!fresh.length) return;
    for (const entry of fresh) this.lookedAgain.set(entry.key, entry.updatedAt ?? 0);
    const links = await this.deps.links();
    for (const entry of fresh) {
      if (!links.has(entry.key) || !this.leadsTo(entry, hidden, links)) continue;
      // (Being edited by several, say: at the next listing.)
      if ((await this.outcome(entry.key)) === 'notNow') this.lookedAgain.delete(entry.key);
    }
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.running.then(work);
    this.running = run.then(
      () => undefined,
      (e: unknown) => console.error(e),
    );
    return run;
  }

  /** How often a file couldn't be read as what it is, by its key and version. */
  private readonly unreadable = new Map<string, number>();

  /** What the documents that the index can't tell about show, by key. Some couldn't be read now (`later`), or won't be (`never`). */
  private async lookedAt(still: () => boolean): Promise<{ shows: Map<string, string[]>; later: boolean; never: boolean }> {
    const shows = new Map<string, string[]>();
    let [later, never] = [false, false];
    for (const entry of (await this.deps.unlisted?.()) ?? []) {
      if (!still()) break;
      if (this.deps.encrypted?.(entry)) continue;
      const version = `${entry.key} ${entry.updatedAt ?? ''}`;
      const tried = this.unreadable.get(version) ?? 0;
      if (tried >= MAX_READS) {
        never = true;
        continue;
      }
      const bytes = await this.deps.read(entry).catch(() => null);
      const titles = bytes && (await this.titlesIn(entry.name, new Uint8Array(bytes)).catch(() => null));
      if (titles) {
        if (titles.length) shows.set(entry.key, titles);
        await this.deps.learned?.(entry, titles);
      } else later = true;
      if (bytes && !titles) this.unreadable.set(version, tried + 1);
    }
    return { shows, later, never };
  }

  private async takeOut(keys: string[], more: ReadonlyMap<string, string[]>, still: () => boolean): Promise<{ failed: boolean; leads: E[] }> {
    const links = new Map([...(await this.deps.links()), ...more]);
    let unread = false;
    // A list of the folder one of them was in (before it was moved to be encrypted) still names it.
    const lists = new Set<string>();
    for (const [key, titles] of links) {
      const entry = titles.some((title) => /^(list|timeline)$/.test(parseBuiltin(title)?.kind ?? '')) && this.deps.entries().find((e) => e.key === key);
      if (!entry || this.deps.encrypted?.(entry)) continue;
      const bytes = await this.deps.read(entry).catch(() => null);
      // (One that can't be looked at holds up no other.)
      const clean = bytes && (await this.withoutEncrypted(entry, new Uint8Array(bytes)).catch(() => undefined));
      if (!bytes || clean === undefined) unread = true;
      else if (clean) lists.add(key);
    }
    const { failed, leads } = await this.follow(keys, links, { hiding: true, also: lists, still });
    return { failed: failed || unread, leads };
  }

  /**
   * Whether what a page embeds, by these addresses, shows a document that is `wanted`: itself, in a live block or embedded, through others
   * too, by what their files hold now (the index doesn't tell an embed from a link). One that can't be read as what it is may show anything.
   * Null when one can't be had now, and nothing was found.
   * `read` keeps what was read, for the next page.
   */
  async embedsLeadTo(addresses: readonly string[], from: E, wanted: (entry: E | null, title: string) => boolean, read: Map<string, Promise<string[] | 'unreadable' | null>> = new Map()): Promise<boolean | null> {
    const seen = new Set<string>();
    const queue = addresses.map((address) => ({ title: sourceTitle(address), from }));
    let unread = false;
    for (let at = 0; at < queue.length; at++) {
      const { title, from: asker } = queue[at];
      if (wanted(null, title)) return true;
      const sources = this.reads(title, asker);
      if (sources.some((source) => wanted(source, title))) return true;
      // (Of a folder's documents or a script's only names, fields and text are shown, never what they embed.)
      if (parseBuiltin(title) || buttonScript(title) || isScriptSource(title)) continue;
      for (const source of sources) {
        if (seen.has(source.key) || !mayHoldEmbeds(source.name) || this.deps.encrypted?.(source)) continue;
        seen.add(source.key);
        if (!read.has(source.key)) read.set(source.key, this.showsOf(source));
        const shows = await read.get(source.key)!;
        if (shows === 'unreadable') return true;
        if (!shows) unread = true;
        else for (const shown of shows) queue.push({ title: shown, from: source });
      }
    }
    return unread ? null : false;
  }

  private async showsOf(entry: E): Promise<string[] | 'unreadable' | null> {
    const bytes = await this.deps.read(entry).catch(() => null);
    if (!bytes) return null;
    try {
      const { live, embeds } = await this.shownIn(entry.name, new Uint8Array(bytes));
      return [...live, ...embeds];
    } catch {
      return 'unreadable';
    }
  }

  /** The documents a block of this address in `from` reads: the file it names, or a built-in block's folder or document (an HTML page's embed, docs/html-pages.md §3). */
  sourcesFor(address: string, from?: E): E[] {
    const at = from ?? this.topOfVault();
    return at ? this.reads(sourceTitle(address), at) : [];
  }

  /**
   * Where an address is seen from when no document asks (a script, a page not yet kept): a stand-in at the top of the vault
   * that is no document, so no source can be it or show it (a real document there would look like a cycle when it is the source).
   */
  private topOfVault(): E | undefined {
    const any = this.deps.entries()[0];
    return any && ({ ...any, key: '\u0000top', name: '', folderId: null, local: null, cloud: null, vault: undefined } as E);
  }

  /** Whether a document has live blocks (so opening it is worth a check). */
  async mayHaveLive(key: string): Promise<boolean> {
    const titles = this.deps.linksOf ? await this.deps.linksOf(key) : (await this.deps.links()).get(key);
    return (titles ?? []).length > 0;
  }

  /** The documents a document's blocks show, as written (for the public link's note: visitors see their last results). */
  async tableSources(key: string): Promise<string[]> {
    return [...new Set(((await this.deps.links()).get(key) ?? []).map((title) => title.split('#')[0].trim()))];
  }

  /** The documents whose blocks show any of these documents (for updates in the background). */
  async dependentsOfKeys(keys: string[]): Promise<E[]> {
    return this.dependents(keys, await this.deps.links());
  }

  /** The documents a document's blocks read (for what an update loads). */
  async sourcesOf(entry: E): Promise<E[]> {
    const titles = (await this.deps.links()).get(entry.key) ?? [];
    const out = new Map<string, E>();
    for (const title of titles) for (const found of this.reads(title, entry)) out.set(found.key, found);
    return [...out.values()];
  }

  /** Updates what depends on the sources, then what depends on those, each document once, in order. */
  private async dependentsOf(sources: string[]): Promise<void> {
    await this.follow(sources, await this.deps.links());
  }

  /**
   * Updates what shows the sources, directly or through others, each document once and after those it shows (in a circle, wherever it is
   * entered), if one of those is a source or was rewritten. A source that shows another is one of them: being saved doesn't make it up to
   * date. `also`: documents to update whatever they show. `still`: whether to go on.
   */
  private async follow(sources: string[], links: ReadonlyMap<string, readonly string[]>, { hiding = false, also = new Set<string>(), still = (): boolean => true } = {}): Promise<{ failed: boolean; leads: E[] }> {
    const shows = new Map<string, Set<string>>();
    const shownBy = new Map<string, E[]>();
    const entries = new Map(this.deps.entries().map((e) => [e.key, e]));
    for (const [key, titles] of links) {
      const entry = entries.get(key);
      if (!entry) continue;
      const read = new Set(titles.flatMap((title) => this.reads(title, entry).map((e) => e.key)));
      read.delete(key);
      shows.set(key, read);
      for (const source of read) shownBy.set(source, [...(shownBy.get(source) ?? []), entry]);
    }
    const leads = new Map<string, E>();
    const collect = [...sources, ...also];
    for (const key of also) if (entries.has(key)) leads.set(key, entries.get(key)!);
    for (let at = 0; at < collect.length; at++)
      for (const entry of shownBy.get(collect[at]) ?? [])
        if (!leads.has(entry.key)) {
          leads.set(entry.key, entry);
          collect.push(entry.key);
        }
    const changed = new Set(sources);
    const visited = new Set<string>();
    let failed = false;
    const visit = async (entry: E): Promise<void> => {
      if (visited.has(entry.key)) return;
      visited.add(entry.key);
      const read = [...(shows.get(entry.key) ?? [])];
      for (const key of read) if (leads.has(key)) await visit(leads.get(key)!);
      if (!still() || (!also.has(entry.key) && !read.some((key) => changed.has(key)))) return;
      const outcome = await this.update(entry, {}, hiding, still).catch((): UpdateOutcomeKind => 'notNow');
      if (outcome === 'written') changed.add(entry.key);
      if (outcome === 'notNow') failed = true;
    };
    for (const entry of leads.values()) await visit(entry);
    return { failed, leads: [...leads.values()] };
  }

  /** The documents that link to any of the sources. */
  private dependents(sources: string[], links: ReadonlyMap<string, readonly string[]>): E[] {
    const wanted = new Set(sources);
    const entries = this.deps.entries();
    const out: E[] = [];
    for (const [key, titles] of links) {
      const entry = entries.find((e) => e.key === key);
      if (entry && titles.some((title) => this.reads(title, entry).some((e) => wanted.has(e.key)))) out.push(entry);
    }
    return out;
  }

  /** The documents a block's source reads, from where `from` is: the file it names, or a built-in block's folder or document. */
  private reads(title: string, from: E): E[] {
    // A button: its action's file (its name is the button's label).
    const button = buttonScript(title);
    if (button) return [this.deps.find(`/${button}`, from)].filter((e): e is E => !!e && e.key !== from.key);
    // A script: itself and what its last run read, found from the top of the vault as scripts name them.
    if (isScriptSource(title)) {
      const script = scriptPathOf(title);
      const paths = [script, ...(this.deps.scriptReads?.(script) ?? [])];
      const found = paths.flatMap((path) => (path.endsWith('/') ? (this.deps.folder(`/${path.slice(0, -1)}`, from) ?? []) : [this.deps.find(`/${path}`, from)].filter((e): e is E => !!e)));
      return found.filter((e) => e.key !== from.key);
    }
    const builtin = builtinReads(title);
    if (!builtin) {
      const found = this.deps.find(title, from);
      return found ? [found] : [];
    }
    const document = builtin.document !== null ? this.deps.find(builtin.document, from) : undefined;
    return [...(document ? [document] : []), ...(this.deps.folder(builtin.folder, from) ?? [])].filter((e) => e.key !== from.key);
  }

  /** Updates one document's blocks from its stored bytes; whether it changed. `hiding`: for documents newly encrypted, so whatever changes is what it held of them. */
  private async update(entry: E, options: LiveOptions = {}, hiding = false, still = (): boolean => true): Promise<UpdateOutcomeKind> {
    if (this.deps.writable?.(entry) === false) return 'notNow';
    // Whose blocks to update: only the person's own (owner.ts).
    const owner = await this.deps.owner?.();
    if (owner) options = { ...options, owner };
    const bytes = await this.deps.read(entry);
    if (!bytes) return 'notNow';
    const links = await this.deps.links();
    const { bytes: next, report } = await this.updater(new Uint8Array(bytes), entry.name, this.lookup(entry, links, !this.deps.encrypted?.(entry)), options);
    // Told every time, so a block that works again stops saying it didn't.
    this.deps.report?.(entry, report);
    if (!next) return 'unchanged';
    if (!still()) return 'notNow';
    // (Pictures first: once the text is gone, nothing here says there were any.)
    if ((hiding || report.withheld) && !this.deps.encrypted?.(entry) && (await this.deps.dropPictures?.(entry)) === false) return 'notNow';
    if (!still()) return 'notNow';
    return (await this.deps.write(entry, next)) ? 'written' : 'notNow';
  }

  /** Where an update runs: the live worker, or the page (reading and writing documents, and the producers, are fetched then). */
  private readonly updater: StoredUpdater = (bytes, name, lookup, options) =>
    this.deps.updater ? this.deps.updater(bytes, name, lookup, options) : import('./stored.ts').then(({ updateFromStored }) => updateFromStored(bytes, name, lookup, (b) => this.deps.drawing(b), options));

  /** Finds the sources a document's blocks name, from where that document is, as stored. `ordinary`: encrypted ones are not handed out. */
  private lookup(from: E, links: ReadonlyMap<string, readonly string[]>, ordinary: boolean): StoredLookup {
    const hidden = (e: E): boolean => ordinary && this.deps.encrypted?.(e) === true;
    // The documents handed out, by key (a live export is asked for by key).
    const handed = new Map<string, E>();
    const source = async (found: E): Promise<StoredSource | null> => {
      const stored = await this.deps.read(found);
      if (!stored) return null;
      handed.set(found.key, found);
      return { name: found.name, key: found.key, stored: new Uint8Array(stored) };
    };
    const lookup: StoredLookup = {
      file: async (title) => {
        const found = this.deps.find(title, from);
        if (!found) return null;
        if (hidden(found)) return HIDDEN;
        // A source that shows, through its own blocks, the document being updated (or is it): the block says so instead.
        // (With an encrypted one among them, it may hold that one's text from before they went round in a circle.)
        if (this.reaches(found, from.key, links)) return ordinary && this.leadsTo(found, hidden, links) ? HIDDEN : { name: found.name, key: found.key, stored: new Uint8Array(), cycle: true };
        const given = await source(found);
        // (It may itself hold what it showed of one encrypted since.)
        const clean = given && ordinary ? await this.deps.cleaned?.(found, given.stored) : null;
        return given && { ...given, ...(clean && { stored: clean }), ...((clean || this.leadsTo(found, hidden, links)) && { withheld: true }) };
      },
      // A folder's documents, for built-in blocks: never the document being updated, nor one that shows it.
      folder: async (path) => {
        const entries = this.deps.folder(path, from);
        if (!entries) return null;
        const sources = await Promise.all(entries.filter((e) => !hidden(e) && !this.reaches(e, from.key, links)).map(source));
        return [...sources.filter((s): s is StoredSource => s !== null), ...(entries.some(hidden) ? [HIDDEN] : [])];
      },
      // A whole document as a PDF, for a live export: from its stored bytes, as the document opens.
      exportPdf: async (key, stored) => {
        const found = handed.get(key);
        return found && this.deps.exportPdf ? this.deps.exportPdf(found, stored, from) : null;
      },
    };
    if (this.deps.script) lookup.script = (path) => this.deps.script!(from, path, ordinary);
    if (this.deps.button)
      lookup.button = async (path) => {
        const found = this.deps.find(`/${path}`, from);
        return found && hidden(found) ? { kind: 'error', code: 'encrypted' } : this.deps.button!(path);
      };
    return lookup;
  }

  /** Whether `start` is the document `target`, or shows it through live blocks, directly or through others. */
  private reaches(start: E, target: string, links: ReadonlyMap<string, readonly string[]>): boolean {
    return this.leadsTo(start, (e) => e.key === target, links);
  }

  /** Whether `start` is one of the documents wanted, or shows one through live blocks, directly or through others. */
  private leadsTo(start: E, wanted: (entry: E) => boolean, links: ReadonlyMap<string, readonly string[]>): boolean {
    const seen = new Set<string>();
    const walk = (entry: E): boolean => {
      if (wanted(entry)) return true;
      if (seen.has(entry.key)) return false;
      seen.add(entry.key);
      for (const title of links.get(entry.key) ?? []) for (const next of this.reads(title, entry)) if (walk(next)) return true;
      return false;
    };
    return walk(start);
  }
}
