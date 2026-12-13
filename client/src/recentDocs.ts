// The documents the person opened lately, newest first: the Files sidebar's Recent and File › Open Recent.
//
// Every open is noted here at once, in this browser (localStorage, one list per account and one for signed out, so someone signing
// in on a shared computer never sees another person's list). For people with sync it also goes to the account (/api/recent,
// server/src/recent.ts), so opening a document on the laptop puts it at the top on the phone. The account keeps one row per document
// and only ever moves it forward in time, so two devices never lose each other's opens. What the account answers is the last word on
// the documents it keeps; what it can't keep (signed out, no sync, a document only in this browser) stays in this browser's list.
// The list names documents by their ids only: their names and whether they still exist come from the library when it is shown.

import { send } from './cloud.ts';

/** A document opened, by every id it is known by here, and when (this device's clock). */
export interface RecentItem {
  /** Its copy in this browser. */
  local?: string;
  /** Its document in the account (the person's own, or one shared with them). */
  cloud?: string;
  at: number;
  /** The account has this open (only for one with a `cloud` id). */
  sent?: boolean;
}

/** What one account's list (or signed out's) keeps in this browser. */
export interface RecentList {
  items: RecentItem[];
  /** Removed here (Remove from Recent) but not yet told to the account. */
  removed?: string[];
  /** Clear Recent here, not yet told to the account. */
  cleared?: boolean;
}

export interface RecentAnswer {
  kept: boolean;
  opened: { id: string; at: number }[];
  now: number;
}

/** Documents kept in this browser's list; the app shows fewer. */
export const MAX_ITEMS = 100;
/** Shown in Recent and File › Open Recent at most. */
export const MAX_SHOWN = 30;

/** The ids a document is known by: an item matches another when they share one. */
export type RecentIds = Pick<RecentItem, 'local' | 'cloud'>;

export const sameDoc = (a: RecentIds, b: RecentIds): boolean => (!!a.local && a.local === b.local) || (!!a.cloud && a.cloud === b.cloud);

/**
 * `list` with the document `ids` opened `at`: at the top (or where `at` puts it, for an open noted late), once, with every id either
 * entry knew. An open older than the one kept changes nothing but the ids.
 */
export function noteOpen(items: readonly RecentItem[], ids: RecentIds, at: number, max = MAX_ITEMS): RecentItem[] {
  if (!ids.local && !ids.cloud) return [...items];
  const same = items.filter((i) => sameDoc(i, ids));
  const rest = items.filter((i) => !sameDoc(i, ids));
  const latest = Math.max(at, ...same.map((i) => i.at));
  const local = ids.local ?? same.find((i) => i.local)?.local;
  const cloud = ids.cloud ?? same.find((i) => i.cloud)?.cloud;
  // Already sent at this time (a late open adding only ids changes nothing for the account).
  const sent = cloud !== undefined && latest > at ? same.some((i) => i.cloud === cloud && i.sent && i.at === latest) : false;
  const item: RecentItem = { ...(local && { local }), ...(cloud && { cloud }), at: latest, ...(sent && { sent }) };
  return sorted([item, ...rest]).slice(0, max);
}

const sorted = (items: RecentItem[]): RecentItem[] => items.sort((a, b) => b.at - a.at);

/** `list` without the documents that share an id with any of `ids`. */
export function without(items: readonly RecentItem[], ids: readonly RecentIds[]): RecentItem[] {
  return items.filter((i) => !ids.some((d) => sameDoc(i, d)));
}

/**
 * The account's answer put together with this browser's list: the account's documents as it has them (on this device's clock, `here`),
 * then what it doesn't know of yet (opens not sent, removals not sent) and what it can't keep (documents only in this browser).
 * A document of the account's that this browser sent before but the account no longer lists was removed elsewhere, so it goes.
 */
export function mergeAnswer(list: RecentList, answer: RecentAnswer, here = Date.now(), max = MAX_ITEMS): RecentItem[] {
  if (!answer.kept) return [...list.items];
  const removed = new Set(list.removed ?? []);
  let items: RecentItem[] = list.cleared ? [] : answer.opened.filter((o) => !removed.has(o.id)).map((o) => ({ cloud: o.id, at: here - Math.max(0, answer.now - o.at), sent: true }));
  for (const item of list.items) {
    if (item.cloud && item.sent) {
      // Its local id goes with the account's entry, when it still lists it.
      if (item.local && items.some((i) => i.cloud === item.cloud)) items = items.map((i) => (i.cloud === item.cloud ? { ...i, local: item.local } : i));
      continue;
    }
    items = noteOpen(items, item, item.at, max);
  }
  return sorted(items).slice(0, max);
}

/** What the account hasn't been told: opens (with how long ago), removals and a clear. */
export function pending(list: RecentList, here = Date.now(), limit = 100): { opened: { id: string; age: number }[]; remove: string[]; clear: boolean } {
  const opened = list.items.filter((i) => i.cloud && !i.sent).slice(0, limit).map((i) => ({ id: i.cloud!, age: Math.max(0, here - i.at) }));
  return { opened, remove: (list.removed ?? []).slice(0, limit), clear: !!list.cleared };
}

/** Each item matched to what the library lists (dropping what it no longer has), newest first, each document once, at most `max`. */
export function resolve<E>(items: readonly RecentItem[], find: (item: RecentItem) => E | undefined, keyOf: (entry: E) => string, max = MAX_SHOWN): { entry: E; at: number }[] {
  const out: { entry: E; at: number }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const entry = find(item);
    if (!entry) continue;
    const key = keyOf(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ entry, at: item.at });
    if (out.length >= max) break;
  }
  return out;
}

// --- This browser's lists ----------------------------------------------------------------------------------------------------------

const STORAGE_KEY = 'golem.recent.v1';
/** Signed out's list. */
const GUEST = '';
/** Opens go to the account together, this long after the first. */
const SEND_DELAY_MS = 1000;
/** Asked again on focus no more often than this. */
const LOOK_MS = 30_000;

function cleanItem(v: unknown): RecentItem | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || typeof o.at !== 'number' || !Number.isFinite(o.at) || o.at <= 0) return null;
  const local = typeof o.local === 'string' ? o.local : undefined;
  const cloud = typeof o.cloud === 'string' ? o.cloud : undefined;
  if (!local && !cloud) return null;
  return { ...(local && { local }), ...(cloud && { cloud }), at: o.at, ...(o.sent === true && cloud && { sent: true }) };
}

/** A stored list, or an empty one if it isn't one. */
export function cleanList(v: unknown): RecentList {
  const o = v as Record<string, unknown> | null;
  const items = Array.isArray(o?.items) ? o.items.map(cleanItem).filter((i): i is RecentItem => i !== null) : [];
  const removed = Array.isArray(o?.removed) ? o.removed.filter((r): r is string => typeof r === 'string') : [];
  return { items: sorted(items).slice(0, MAX_ITEMS), ...(removed.length && { removed }), ...(o?.cleared === true && { cleared: true }) };
}

export interface RecentHost {
  /** Whose list: the signed-in person's id, or null signed out. */
  owner(): string | null;
  /** Whether the account keeps the list (signed in with sync). */
  active(): boolean;
}

export class RecentDocs {
  private lists: Record<string, RecentList> = {};
  private readonly listeners = new Set<() => void>();
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  /** The send under way: one at a time, so two can't both carry a Clear Recent and land out of order (losing an open made since). */
  private sending: Promise<void> | null = null;
  private lastLook = 0;

  constructor(
    private readonly host: RecentHost,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage(),
  ) {
    try {
      const saved = JSON.parse(this.storage?.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
      if (saved && typeof saved === 'object') for (const [owner, list] of Object.entries(saved)) this.lists[owner] = cleanList(list);
    } catch {
      // Spoiled or blocked: start again.
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private get key(): string {
    return this.host.owner() ?? GUEST;
  }

  private get list(): RecentList {
    return (this.lists[this.key] ??= { items: [] });
  }

  /** The current list, newest first. */
  get items(): readonly RecentItem[] {
    return this.list.items;
  }

  private changed(send = true): void {
    try {
      this.storage?.setItem(STORAGE_KEY, JSON.stringify(this.lists));
    } catch {
      // Full or blocked: the list lasts as long as the page.
    }
    for (const listener of [...this.listeners]) listener();
    if (send && this.host.active()) this.sendTimer ??= setTimeout(() => void this.flush(), SEND_DELAY_MS);
  }

  /** A document was opened (`at`: when, for one whose ids were only known later). */
  opened(ids: RecentIds, at = Date.now()): void {
    if (!ids.local && !ids.cloud) return;
    const before = this.list.items;
    const items = noteOpen(before, ids, at);
    if (JSON.stringify(items) === JSON.stringify(before)) return;
    this.list.items = items;
    if (ids.cloud && this.list.removed) this.list.removed = this.list.removed.filter((r) => r !== ids.cloud);
    this.changed();
  }

  /** Remove from Recent. */
  remove(ids: RecentIds[]): void {
    const gone = this.list.items.filter((i) => ids.some((d) => sameDoc(i, d)));
    this.list.items = without(this.list.items, ids);
    const cloud = [...new Set([...gone.flatMap((i) => (i.cloud ? [i.cloud] : [])), ...ids.flatMap((d) => (d.cloud ? [d.cloud] : []))])];
    if (this.host.active() && cloud.length) this.list.removed = [...new Set([...(this.list.removed ?? []), ...cloud])];
    this.changed();
  }

  /** Clear Recent. */
  clear(): void {
    this.list.items = [];
    delete this.list.removed;
    if (this.host.active()) this.list.cleared = true;
    this.changed();
  }

  /** Someone just signed in: what they opened signed out, of the documents now theirs (`localIds`), joins their list. */
  adoptGuest(localIds: readonly string[]): void {
    const owner = this.host.owner();
    if (owner === null || !localIds.length) return;
    const guest = (this.lists[GUEST] ??= { items: [] });
    const ids = new Set(localIds);
    const mine = guest.items.filter((i) => i.local && ids.has(i.local));
    if (!mine.length) return;
    guest.items = guest.items.filter((i) => !mine.includes(i));
    let items = this.list.items;
    for (const item of mine) items = noteOpen(items, { local: item.local }, item.at);
    this.list.items = items;
    this.changed();
  }

  /** The cloud id a document in this browser has been given (it was uploaded): the account hears of its open too. */
  linked(local: string, cloud: string): void {
    const item = this.list.items.find((i) => i.local === local);
    if (item && item.cloud !== cloud) this.opened({ local, cloud }, item.at);
  }

  /** Reads the account's list, sending first what it hasn't heard. */
  async load(): Promise<void> {
    if (!this.host.active()) return;
    this.lastLook = Date.now();
    const key = this.key;
    if (this.hasPending()) return this.flush();
    try {
      const response = await send('/api/recent');
      if (!response.ok || this.key !== key) return;
      this.apply((await response.json()) as RecentAnswer);
    } catch {
      // Offline: what this browser has stays.
    }
  }

  /** Reads the account's list again if it hasn't for a while (on focus, coming back into view). */
  look(): void {
    if (Date.now() - this.lastLook >= LOOK_MS) void this.load();
  }

  private hasPending(): boolean {
    const list = this.list;
    return !!list.cleared || !!list.removed?.length || list.items.some((i) => i.cloud && !i.sent);
  }

  /** Sends what the account hasn't heard. What doesn't arrive (offline) is sent with the next. */
  flush(): Promise<void> {
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    // One send at a time: what changes meanwhile goes once it is answered.
    if (this.sending) return this.sending;
    if (!this.host.active() || !this.hasPending()) return Promise.resolve();
    this.sending = this.sendPending().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async sendPending(): Promise<void> {
    const key = this.key;
    const list = this.list;
    const what = pending(list);
    const sentAt = new Map(list.items.filter((i) => i.cloud && !i.sent).map((i) => [i.cloud!, i.at]));
    try {
      // Kept alive, so opens sent as the page goes (a reload, pagehide) still arrive.
      const response = await send('/api/recent', {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(what.clear && { clear: true }), ...(what.opened.length && { opened: what.opened }), ...(what.remove.length && { remove: what.remove }) }),
      });
      if (!response.ok || this.key !== key) return;
      const answer = (await response.json()) as RecentAnswer;
      // What was sent is the account's now (unless it was opened again meanwhile, which goes next time).
      const sentIds = new Set(what.opened.map((o) => o.id));
      list.items = list.items.map((i) => (i.cloud && sentIds.has(i.cloud) && sentAt.get(i.cloud) === i.at ? { ...i, sent: true } : i));
      if (what.clear) delete list.cleared;
      if (list.removed) {
        const told = new Set(what.remove);
        list.removed = list.removed.filter((r) => !told.has(r));
        if (!list.removed.length) delete list.removed;
      }
      this.apply(answer);
    } catch {
      // Offline: kept for the next.
      return;
    }
    // What changed while this was on its way.
    if (this.key === key && this.hasPending()) this.sendTimer ??= setTimeout(() => void this.flush(), SEND_DELAY_MS);
  }

  private apply(answer: RecentAnswer): void {
    if (!answer.kept) return;
    this.list.items = mergeAnswer(this.list, answer);
    this.changed(false);
  }

  /** Listens for the app coming back into view (another device may have opened something) and the page going (opens not sent yet). */
  start(): void {
    window.addEventListener('focus', () => this.look());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.look();
    });
    window.addEventListener('pagehide', () => void this.flush());
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
