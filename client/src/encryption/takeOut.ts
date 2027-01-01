// Taking out what ordinary documents and pages still show of a document once it is encrypted (docs/encrypted-folders.md, *Live blocks*).
// This decides when: once for each encrypted document on each device, as soon as this device knows both that it is encrypted and what it was
// called, and again until all of it is done. What was done is remembered, so listing, unlocking and locking ask for nothing.
//
// It also remembers what documents were called, for while they are locked. A title an ordinary document names is kept across loads, as a
// short hash; every other name only in memory, and hashed too: nothing here can be read. All of it is one account's: it goes when that signs
// out, and isn't read for another.

import { nameHashes, placeHash, placeHashes, shortHash, titleHash, type HiddenTitles } from '../live/hiddenTitles.ts';

export interface TakeOutHost<E> {
  /** Whether it is encrypted, or in an encrypted folder, by what is known for sure (not merely hidden while that isn't known). */
  encrypted(entry: E): boolean;
  /** The id it is known by in the account, or else here. */
  id(entry: E): string;
  path(entry: E): string;
  /** Whose documents these are: what is remembered of another's isn't used. */
  owner(): string;
  /**
   * Takes what the blocks of ordinary documents hold of these out, as long as they are `still` wanted; `leads`: the paths of all that show them,
   * through others too. `stuck`: all that is left is in files that can't be read as what they are, so trying again soon is no use.
   */
  blocks(keys: string[], still: () => boolean): Promise<{ done: boolean; leads: string[]; stuck?: boolean }>;
  /** The same for what is kept of pages that show any of these, by path or key; whether that is done. */
  pages(paths: string[], keys: string[], still: () => boolean): Promise<boolean>;
}

/** As much of a library's entry as this reads. */
export interface Listed {
  key: string;
  name: string;
  locked?: boolean;
  /** It can't be told yet whether it is encrypted. */
  unsure?: boolean;
}

interface Kept {
  /** Whose it is, by the hash of the account's id. */
  of: string;
  salt: string;
  /** The documents looked at, by the hash of their id. */
  looked: string[];
  /** The titles ordinary documents name encrypted ones by: the hash of each name, and with its folder when it has one, and of the documents' ids. */
  titles: Record<string, string[]>;
}

const KEY = 'golem.encrypted';
const MAX_TITLES = 500;
const MAX_TRIES = 12;

export class TakeOut<E extends Listed> {
  private kept: Kept | null = null;
  private read = false;
  private shown: readonly E[] = [];
  /** Each as it was last listed, though a listing since may have been without it (the library starts again as the account answers). */
  private readonly seen = new Map<string, E>();
  /** Whose the listed ones are. */
  private of: string | null = null;
  /** What documents are called, by id: hashes. And where they were known to be, for titles that name a folder. */
  private readonly names = new Map<string, string[]>();
  private readonly places = new Map<string, Set<string>>();
  /** Where documents were before they were encrypted, by id, until they are looked at. */
  private readonly paths = new Map<string, string>();
  /** To be looked at, by id, and those being: each with the look it is part of, as one decrypted and encrypted again meanwhile needs another. */
  private readonly waiting = new Map<string, E>();
  private readonly doing = new Map<string, object>();
  private working: Promise<void> | null = null;
  /** What the pages were last looked at for: not again when only documents are left to do. */
  private paged = '';
  /** Goes up each time something is newly encrypted: what was made of ordinary documents before may hold its text. */
  turn = 0;
  /** Replaced when the account is let go of: what is under way for it stops. */
  private account = {};
  private ended = false;

  constructor(
    private readonly host: TakeOutHost<E>,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
    private readonly timing = { quietMs: 1_000, againMs: 30_000 },
  ) {}

  /** The library as it is listed now. */
  listed(entries: readonly E[]): void {
    if (this.ended) return;
    const of = this.host.owner();
    if (this.of !== null && this.of !== of) this.reset();
    this.of = of;
    this.shown = entries;
    const hidden = entries.filter((e) => e.locked || this.host.encrypted(e));
    const was = new Map(hidden.map((e) => [e.key, this.seen.get(e.key)]));
    for (const entry of entries) this.seen.set(entry.key, entry);
    if (!hidden.length && !this.names.size && !this.memory(false)?.looked.length) return;
    const kept = this.memory();
    const { salt } = kept;
    const looked = new Set(kept.looked);
    const hiddenKeys = new Set(hidden.map((e) => e.key));
    let changed = false;
    for (const entry of entries) {
      if (hiddenKeys.has(entry.key) || entry.unsure) continue;
      // Ordinary (again): looked at when it is next encrypted.
      const id = this.host.id(entry);
      this.names.delete(id);
      this.places.delete(id);
      this.waiting.delete(id);
      this.tries.delete(id);
      if (this.doing.delete(id)) this.paged = '';
      if (looked.size) changed = looked.delete(shortHash(id)) || changed;
    }
    for (const entry of hidden) {
      const id = this.host.id(entry);
      const earlier = was.get(entry.key);
      if (!entry.locked) this.names.set(id, nameHashes(entry.name, salt));
      else if (earlier && !earlier.locked && !earlier.unsure) this.names.set(id, nameHashes(earlier.name, salt));
      if (!entry.locked) this.placed(id, this.host.path(entry));
      if (earlier && !hiddenIn(earlier, this.host) && !earlier.unsure) {
        this.paths.set(id, this.host.path(earlier));
        this.placed(id, this.host.path(earlier));
      }
      if (!this.host.encrypted(entry) || !this.names.has(id) || looked.has(shortHash(id)) || this.doing.has(id)) continue;
      // Sent to the account just now, it is the one looked at before that.
      const old = earlier && this.host.id(earlier);
      if (old !== undefined && old !== id && looked.has(shortHash(old))) {
        looked.add(shortHash(id));
        changed = true;
      } else {
        if (!this.waiting.has(id)) this.turn++;
        this.waiting.set(id, entry);
      }
    }
    if (changed) this.save({ ...kept, looked: [...looked] });
    this.start();
  }

  private placed(id: string, path: string): void {
    const places = this.places.get(id) ?? new Set();
    for (const hash of placeHashes(path, this.memory().salt)) places.add(hash);
    this.places.set(id, places);
  }

  /**
   * The encrypted document a title that finds nothing is known to have meant: its name is locked, or it was moved or renamed as it was
   * encrypted (into an encrypted folder, say) and the title still says where it was. The answer is the same locked and unlocked: one that says a
   * folder where no document of the name was known to be means another, which is gone, and the last of what that showed is not to be lost.
   * `from`: the folders of the document the title is in.
   */
  named(title: string, from: readonly string[] = []): E | undefined {
    const hidden = this.shown.filter((e) => this.host.encrypted(e));
    if (!hidden.length) return undefined;
    const { salt, titles } = this.memory();
    const place = placeHash(title, salt, from);
    const hash = place ?? titleHash(title, salt);
    const found = hidden.find((e) => {
      const id = this.host.id(e);
      return (place ? this.places.get(id)?.has(place) : this.names.get(id)?.includes(hash)) || titles[hash]?.includes(shortHash(id));
    });
    if (found) this.heard(title, found, from);
    return found;
  }

  /** An ordinary document names this encrypted one by this title: known from now on while it is locked, after the page is loaded again too. */
  heard(title: string, entry: E, from: readonly string[] = []): void {
    const kept = this.memory();
    const id = shortHash(this.host.id(entry));
    const place = placeHash(title, kept.salt, from);
    const titles = { ...kept.titles };
    let changed = false;
    for (const hash of [titleHash(title, kept.salt), ...(place ? [place] : [])]) {
      if (titles[hash]?.includes(id)) continue;
      titles[hash] = [...(titles[hash] ?? []), id];
      changed = true;
    }
    if (changed) this.save({ ...kept, titles: Object.fromEntries(Object.entries(titles).slice(-MAX_TITLES)) });
  }

  /** What the encrypted documents are called, as far as this device knows. */
  hiddenTitles(): HiddenTitles {
    const { salt, titles } = this.memory();
    const ids = this.shown.filter((e) => this.host.encrypted(e)).map((e) => this.host.id(e));
    const hashed = new Set(ids.map((id) => shortHash(id)));
    const known = Object.entries(titles).flatMap(([hash, of]) => (of.some((id) => hashed.has(id)) ? [hash] : []));
    return { salt, hashes: [...new Set([...ids.flatMap((id) => this.names.get(id) ?? []), ...known])] };
  }

  /** Whether some of what was newly encrypted is still to be taken out of ordinary documents. */
  get busy(): boolean {
    return this.waiting.size > 0 || this.doing.size > 0;
  }

  /** Resolves when nothing is being done now (for tests). */
  async settled(): Promise<void> {
    while (this.working) await this.working;
  }

  /** The documents there were are another account's, or nobody's: nothing goes on for them. */
  private reset(): void {
    this.account = {};
    this.shown = [];
    for (const known of [this.seen, this.names, this.places, this.paths, this.waiting, this.doing, this.tries]) known.clear();
    this.paged = '';
    this.kept = null;
    this.read = false;
  }

  /** Signed out: nothing goes on, and nothing is remembered. The page is about to be loaded again. */
  end(): void {
    this.reset();
    this.ended = true;
    try {
      this.storage.removeItem(KEY);
    } catch {
      // (storage blocked: nothing was kept)
    }
  }

  private start(): void {
    if (!this.waiting.size || this.working) return;
    this.working = this.work().finally(() => {
      this.working = null;
      // (Encrypted once this look had begun to end.)
      this.start();
    });
  }

  private async work(): Promise<void> {
    const { account } = this;
    const still = (): boolean => this.account === account;
    const mine = {};
    const looked = new Map<string, string>();
    const paths = new Set<string>();
    let done = true;
    let stuck = true;
    while (this.waiting.size) {
      const batch = [...this.waiting];
      this.waiting.clear();
      for (const [id, entry] of batch) {
        this.doing.set(id, mine);
        looked.set(id, entry.key);
        if (!entry.locked) paths.add(this.host.path(entry));
        const before = this.paths.get(id);
        if (before) paths.add(before);
      }
      const blocks = await this.host.blocks(batch.map(([, entry]) => entry.key), still).catch(() => ({ done: false, leads: [] as string[], stuck: false }));
      if (!still()) return;
      if (!blocks.done) {
        done = false;
        stuck = !!blocks.stuck && stuck;
      }
      for (const path of blocks.leads) paths.add(path);
      // A folder's documents are encrypted one after another: the pages are looked at once, after the last.
      if (!this.waiting.size) await new Promise((resolve) => setTimeout(resolve, this.timing.quietMs));
      if (!still()) return;
    }
    const about = JSON.stringify([[...looked.keys()].sort(), [...paths].sort()]);
    if (this.paged !== about) {
      if (await this.host.pages([...paths], [...looked.values()], still).catch(() => false)) this.paged = about;
      else done = stuck = false;
      if (!still()) return;
    }
    // (Not one decrypted meanwhile.)
    const ids = [...looked.keys()].filter((id) => this.doing.get(id) === mine);
    if (done) {
      const kept = this.memory();
      this.save({ ...kept, looked: [...new Set([...kept.looked, ...ids.map((id) => shortHash(id))])] });
      this.paged = '';
      for (const id of ids) {
        this.doing.delete(id);
        this.paths.delete(id);
        this.tries.delete(id);
      }
    } else if (!stuck) this.again(ids, mine);
  }

  private readonly tries = new Map<string, number>();

  /** Not all of it could be done now (offline, or a document being typed in): tried again, less and less often, and when the app is next opened. */
  private again(ids: string[], mine: object): void {
    const tries = Math.max(0, ...ids.map((id) => this.tries.get(id) ?? 0)) + 1;
    for (const id of ids) this.tries.set(id, tries);
    if (!ids.length || tries > MAX_TRIES) return; // (left as being done: not started again by the next listing)
    setTimeout(() => {
      for (const id of ids) {
        if (this.doing.get(id) !== mine) continue;
        this.doing.delete(id);
        const entry = this.shown.find((e) => this.host.id(e) === id);
        if (entry && this.host.encrypted(entry)) this.waiting.set(id, entry);
      }
      this.start();
    }, this.timing.againMs * 2 ** Math.min(tries - 1, 6));
  }

  private memory(make?: true): Kept;
  private memory(make: false): Kept | null;
  private memory(make = true): Kept | null {
    const of = shortHash(this.host.owner());
    if (this.kept?.of === of) return this.kept;
    this.kept = null;
    if (!make && this.read) return null;
    this.read = true;
    try {
      const found = JSON.parse(this.storage.getItem(KEY) ?? 'null') as Partial<Kept> | null;
      if (found && typeof found.salt === 'string' && found.of === of) return (this.kept = { of, salt: found.salt, looked: found.looked ?? [], titles: found.titles ?? {} });
    } catch {
      // (not readable: made again)
    }
    return make ? (this.kept = { of, salt: shortHash(crypto.randomUUID()), looked: [], titles: {} }) : null;
  }

  private save(kept: Kept): void {
    if (this.ended) return;
    this.kept = kept;
    try {
      this.storage.setItem(KEY, JSON.stringify(kept));
    } catch {
      // (for this session only)
    }
  }
}

const hiddenIn = <E extends Listed>(entry: E, host: TakeOutHost<E>): boolean => !!entry.locked || host.encrypted(entry);
