// Which documents changed since the person last saw them (docs/unread.md). The account keeps what they have seen of each document
// (/api/seen), so every device agrees: a document read on the laptop is read on the phone. A document is unread when its `updatedAt`
// (the server's clock, which only goes up and which a move or rename leaves alone) is later than the version last seen.
//
// What the app marks seen: what is open on screen (each version of it, mine or not, as it shows), and what the person made or brought
// in here. Nothing else, so a save from outside the app (an agent writing in the vault folder, someone else's edit, the AI chat
// changing a note that isn't open) leaves the document unread until it is opened.

import { send } from './cloud.ts';
import { folderOf, folderPath, type Folder } from './folders.ts';
import type { LibraryEntry } from './sync.ts';

/** What the account keeps (server/src/seen.ts). */
export interface SeenState {
  kept: boolean;
  /** Everything changed before this counts as seen. */
  before: number;
  /**
   * Per cloud document, the version last seen. Negative: marked unread (by hand, or held for its comments), the version last seen being
   * its opposite (0: not known).
   */
  marks: Record<string, number>;
  /** The documents and folders whose updates aren't tracked (absent: none). */
  muted?: readonly string[];
  stamp: number;
}

export const NOTHING_KEPT: SeenState = { kept: false, before: 0, marks: {}, stamp: 0 };

/** Whether the cloud document `id`, at `version`, is unread. */
export function isUnreadVersion(state: SeenState, id: string, version: number): boolean {
  if (!state.kept) return false;
  const mark = state.marks[id];
  if (mark !== undefined && mark <= 0) return true;
  return version > Math.max(mark ?? 0, state.before);
}

/** The version of a document last seen, whether or not it is marked unread since (undefined: not known). */
export function lastSeenVersion(state: SeenState, id: string): number | undefined {
  const mark = state.marks[id];
  if (mark === undefined) return state.before || undefined;
  return Math.abs(mark) || undefined;
}

/** A document's mark once marked unread: the opposite of the version last seen, so that stays known (server/src/seen.ts does the same). */
const unreadMark = (state: SeenState, id: string): number => {
  const mark = state.marks[id];
  return mark === undefined ? -state.before : -Math.abs(mark);
};

/**
 * Whether the updates of a document or folder `id`, in the folder `parentId`, are tracked: 'on'; 'off', turned off for it; or the folder
 * they are turned off for, which holds it at some depth (the outermost, the one that has to be turned on first).
 */
export function updatesOf(state: SeenState, id: string, parentId: string | null, folders: readonly Folder[]): 'on' | 'off' | Folder {
  if (!state.muted?.length) return 'on';
  return folderPath(folders, parentId).find((f) => state.muted!.includes(f.id)) ?? (state.muted.includes(id) ? 'off' : 'on');
}

/** `updatesOf` for a library entry. */
export function entryUpdates(state: SeenState, entry: Pick<LibraryEntry, 'cloud' | 'vault'>, folders: readonly Folder[]): 'on' | 'off' | Folder {
  return entry.cloud && !entry.vault ? updatesOf(state, entry.cloud.id, folderOf(entry, folders), folders) : 'on';
}

/** Whether a library entry is unread: its account copy changed since it was seen. One only here (never sent) or in the vault only is never, nor one whose updates aren't tracked. */
export function isUnreadEntry(state: SeenState, entry: Pick<LibraryEntry, 'cloud' | 'vault'>, folders: readonly Folder[] = []): boolean {
  return !!entry.cloud && !entry.vault && isUnreadVersion(state, entry.cloud.id, entry.cloud.updatedAt) && entryUpdates(state, entry, folders) === 'on';
}

/** The folders that hold an unread document, at any depth. */
export function foldersWithUnread(state: SeenState, folders: readonly Folder[], entries: readonly LibraryEntry[]): Set<string> {
  const found = new Set<string>();
  if (!state.kept) return found;
  const parent = new Map(folders.map((f) => [f.id, f.parentId] as const));
  for (const entry of entries) {
    if (!isUnreadEntry(state, entry, folders)) continue;
    for (let id = folderOf(entry, folders); id !== null && !found.has(id); id = parent.get(id) ?? null) found.add(id);
  }
  return found;
}

/** The state with `read` (cloud id -> version) and `unread` applied, as the server would. */
export function applyMarks(state: SeenState, read: ReadonlyMap<string, number>, unread: ReadonlySet<string>): SeenState {
  if (!read.size && !unread.size) return state;
  const marks = { ...state.marks };
  for (const [id, version] of read) if (marks[id] === undefined || marks[id]! < version) marks[id] = version;
  for (const id of unread) marks[id] = unreadMark({ ...state, marks }, id);
  return { ...state, marks };
}

/** A comment as the comments UI knows it: `id` is its id in the open document (made on import, so never stored), only given back. */
export interface CommentRef {
  id: string;
  author: string;
  date?: string;
  text: string;
}

/**
 * A comment's key, kept by the account once it is seen: its author, date and text, so the same comment has the same key on every device
 * and every reading of the file, and an edited one (an agent's "On it." turned into its answer) is a new comment. Not reversible.
 */
export function commentKey(c: { author: string; date?: string; text: string }): string {
  const tidy = (v: string) => v.trim().replace(/\s+/g, ' ');
  const source = `${tidy(c.author).replace(/^@/, '').toLowerCase()}\u0000${tidy(c.date ?? '')}\u0000${tidy(c.text)}`;
  // Two 32-bit hashes (cyrb53's mixing): 53 bits, plenty for the comments of one document.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < source.length; i++) {
    const ch = source.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Whether a comment's author is the person (`me`): case, spaces and a leading @ aside. */
export function isOwnComment(author: string, me: string | undefined): boolean {
  const name = (v: string) => v.trim().replace(/^@/, '').toLowerCase();
  return !!me && name(author) === name(me);
}

/** What the account keeps of one document's comments (server/src/seen.ts): the keys seen, and whether it has a record at all. */
interface CommentRecord {
  recorded: boolean;
  keys: Set<string>;
}

/**
 * Whether a comment counts as seen. `prior` is the version of the document seen before this visit (undefined: never marked, 0: marked
 * unread), `version` the one open now. Seen: the person's own; one recorded as seen; any in a document unchanged since it was seen; one
 * dated at or before what was seen (the baseline included), which covers documents from before comments were kept and a document marked
 * read while closed; and, for a document with no record yet, one with no date.
 */
export function commentSeen(
  c: Omit<CommentRef, 'id'>,
  record: { recorded: boolean; keys: ReadonlySet<string> },
  prior: number | undefined,
  version: number | undefined,
  baseline: number,
  me: string | undefined,
): boolean {
  if (isOwnComment(c.author, me)) return true;
  if (record.keys.has(commentKey(c))) return true;
  if (prior && prior > 0 && version !== undefined && prior >= version) return true;
  const date = c.date ? Date.parse(c.date) : NaN;
  if (!Number.isNaN(date)) return date <= Math.max(Math.abs(prior ?? 0), baseline);
  return !record.recorded;
}

/** Browser copies the AI chat or a script wrote since they were last sent: their next upload is not the person's own. */
const outside = new Set<string>();
let ownUpload: ((doc: { id: string; updatedAt: number }, base: number | undefined) => void) | null = null;

/** The AI chat or a script wrote this browser copy: its next upload leaves the document unread. */
export function wroteFromOutside(localId: string): void {
  outside.add(localId);
}

/**
 * Whether the upload starting now of this browser copy is the person's own change (not the AI chat's or a script's). Takes the answer: a
 * write from outside after this goes with the next upload. An upload that fails gives it back (`wroteFromOutside`).
 */
export function takeOwnChange(localId: string): boolean {
  return !outside.delete(localId);
}

/** Who hears of the person's own uploads (the app's UnreadStore). */
export function onOwnUpload(handler: typeof ownUpload): void {
  ownUpload = handler;
}

/**
 * A browser copy was sent to the account as `doc`, from `base` (the account's version it started from; undefined for a new document).
 * Seen if it was the person's own change (`mine`, from `takeOwnChange`), not the AI chat's or a script's.
 */
export function uploaded(doc: { id: string; updatedAt: number }, base: number | undefined, mine: boolean): void {
  if (mine) ownUpload?.(doc, base);
}

export interface UnreadHost {
  /** Whether the person's account keeps documents (signed in with sync): otherwise nothing is unread. */
  active(): boolean;
  /** The account's documents or folders changed elsewhere: list them again. */
  changed(): void;
  /** The person's folders, which may have their updates turned off. */
  folders?(): readonly Folder[];
  /** The name the person's comments carry (`commentAuthor` in main.ts): theirs are never new. */
  me?(): string | undefined;
  /** The newest version known of an open document. */
  version?(docId: string): number | undefined;
  /** An encrypted document: its comments aren't kept (no hash of their text goes to the account). */
  encrypted?(docId: string): boolean;
}

/** How often the app asks whether anything changed, while it is on screen. */
const LOOK_MS = 45_000;
/** How long marks wait to go together. */
const SEND_DELAY_MS = 500;
const MAX_PER_REQUEST = 500;

export class UnreadStore {
  private kept: SeenState = NOTHING_KEPT;
  /** Marks made here that the account doesn't have yet (shown already). */
  private pendingRead = new Map<string, number>();
  private pendingUnread = new Set<string>();
  private pendingAll = false;
  /** Updates turned off (true) or on again here. */
  private pendingMuted = new Map<string, boolean>();
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private lookTimer: ReturnType<typeof setInterval> | undefined;
  private last: { changes: number; seen: number } | null = null;
  private readonly listeners = new Set<() => void>();
  private shown: SeenState = NOTHING_KEPT;
  /**
   * The marks as the account first gave them this session, before anything opened here moved them: the version of each document seen
   * before this visit, which decides which of its comments are new.
   */
  private firstMarks: Record<string, number> | null = null;
  /** Per open document with comments: the account's record of them (once read), and the comments it has now. */
  private records = new Map<string, CommentRecord>();
  private loadingRecords = new Map<string, Promise<void>>();
  private tracked = new Map<string, readonly CommentRef[]>();
  /** Open documents kept unread because they hold comments not seen yet. */
  private held = new Set<string>();
  private pendingComments = new Map<string, Set<string>>();

  constructor(private readonly host: UnreadHost) {}

  /** What shows: the account's marks with those made here on top. */
  get state(): SeenState {
    return this.shown;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  isUnread(entry: Pick<LibraryEntry, 'cloud' | 'vault'>): boolean {
    return isUnreadEntry(this.shown, entry, this.host.folders?.());
  }

  private update(): void {
    const base = this.pendingAll ? { ...this.kept, before: Math.max(this.kept.before, Date.now()), marks: {} } : this.kept;
    const next = applyMarks(base, this.pendingRead, this.pendingUnread);
    if (this.pendingMuted.size) {
      const muted = new Set(next.muted);
      for (const [id, off] of this.pendingMuted) off ? muted.add(id) : muted.delete(id);
      this.shown = { ...next, muted: [...muted] };
    } else this.shown = next;
    for (const listener of [...this.listeners]) listener();
  }

  /** Reads what the account keeps (signed out or without sync: nothing is unread). */
  async load(): Promise<void> {
    if (!this.host.active()) {
      this.kept = NOTHING_KEPT;
      this.last = null;
      this.update();
      return;
    }
    try {
      const response = await send('/api/seen');
      if (!response.ok) return;
      this.kept = (await response.json()) as SeenState;
      const first = !this.firstMarks;
      this.firstMarks ??= { ...this.kept.marks };
      this.update();
      if (first) for (const [id, record] of this.records) this.settle(id, record);
      // Another device may have seen some of the open documents' comments.
      for (const id of this.tracked.keys()) if (this.records.has(id)) void this.readRecord(id);
    } catch {
      // Offline: what was known stays.
    }
  }

  /** Starts asking, every so often and when the app comes back into view, whether anything changed elsewhere. */
  start(): void {
    if (this.lookTimer) return;
    this.lookTimer = setInterval(() => {
      if (document.visibilityState === 'visible') void this.look();
    }, LOOK_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.look();
    });
    window.addEventListener('focus', () => void this.look());
    // Leaving the page (a reload, another document in its place): what is waiting goes now.
    window.addEventListener('pagehide', () => void this.flush());
  }

  /** Asks whether the account's documents or the marks changed (cheap), and reads again what did. */
  async look(): Promise<void> {
    if (!this.host.active()) return;
    try {
      const response = await send('/api/changes');
      if (!response.ok) return;
      const now = (await response.json()) as { changes: number; seen: number };
      const before = this.last;
      this.last = now;
      // The first answer has nothing to compare with, but the library was listed before it and may have missed a save made
      // since (an agent's, another device's): read it again once, or that save would show only after the next change.
      if (!before) {
        this.host.changed();
        return;
      }
      if (now.changes !== before.changes) this.host.changed();
      if (now.seen !== before.seen) await this.load();
    } catch {
      // Offline: asked again later.
    }
  }

  /** Marks cloud documents seen up to these versions (never back). */
  markRead(docs: Iterable<{ id: string; version: number }>): void {
    let changed = false;
    for (const { id, version } of docs) {
      if (!this.host.active() || !(version > 0)) continue;
      // Held unread for comments not seen yet: read once they are (`settle`), or by hand (`markReadByHand`).
      if (this.held.has(id)) continue;
      const known = this.shown.marks[id];
      // Already seen this far: nothing to tell the account.
      if (known !== undefined && known > 0 && known >= version) continue;
      if (known === undefined && version <= this.shown.before && !this.pendingUnread.has(id)) continue;
      this.pendingUnread.delete(id);
      this.pendingRead.set(id, Math.max(this.pendingRead.get(id) ?? 0, version));
      changed = true;
    }
    if (changed) this.queue();
  }

  /**
   * The person's own save reached the account as `doc`, from `base`. Seen, if they had seen what it was based on: a save merged with a
   * change made elsewhere (an agent's, in the vault folder) is based on that change, which stays unread until they look.
   */
  ownSave(doc: { id: string; updatedAt: number }, base: number | undefined): void {
    if (base !== undefined && isUnreadVersion(this.shown, doc.id, base)) return;
    this.markRead([{ id: doc.id, version: doc.updatedAt }]);
  }

  /** Tracks the updates of a document or folder, or stops. */
  setTracked(id: string, tracked: boolean): void {
    if (!this.host.active()) return;
    this.pendingMuted.set(id, !tracked);
    this.queue();
  }

  /** Documents made again under a new id (a move the vault couldn't follow): each new one is read if the old one was, and tracked or not as it was. */
  carryOver(pairs: readonly { from: string; fromVersion: number; to: string; toVersion: number }[]): void {
    for (const p of pairs) if (this.shown.muted?.includes(p.from)) this.setTracked(p.to, false);
    this.markRead(pairs.filter((p) => !isUnreadVersion(this.shown, p.from, p.fromVersion)).map((p) => ({ id: p.to, version: p.toVersion })));
  }

  /** Marks cloud documents unread until they are next seen. */
  markUnread(ids: Iterable<string>): void {
    if (!this.host.active()) return;
    for (const id of ids) {
      this.pendingRead.delete(id);
      this.pendingUnread.add(id);
    }
    this.queue();
  }

  /** Marks everything there is now as seen. */
  markAllRead(): void {
    if (!this.host.active()) return;
    // The account forgets every comment record (they fall back on the new baseline); the open documents' comments are seen too.
    const me = this.host.me?.();
    for (const [id, record] of this.records) {
      this.pendingComments.delete(id);
      record.keys.clear();
      record.recorded = false;
      const comments = (this.tracked.get(id) ?? []).filter((c) => !isOwnComment(c.author, me));
      if (comments.length) this.keep(id, record, comments.map(commentKey));
    }
    this.held.clear();
    this.pendingAll = true;
    this.pendingRead.clear();
    this.pendingUnread.clear();
    this.queue();
  }

  private queue(): void {
    this.update();
    // Sent within SEND_DELAY_MS of the first mark, not of the last: marks made one after another must not put it off for good.
    this.sendTimer ??= setTimeout(() => void this.flush(), SEND_DELAY_MS);
  }

  /** Sends the marks made here. One that doesn't arrive (offline) stays, and goes with the next. */
  async flush(): Promise<void> {
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    if (!this.pendingAll && !this.pendingRead.size && !this.pendingUnread.size && !this.pendingMuted.size) return this.flushComments();
    const all = this.pendingAll;
    const read = [...this.pendingRead].slice(0, MAX_PER_REQUEST).map(([id, version]) => ({ id, version }));
    const unread = [...this.pendingUnread].slice(0, MAX_PER_REQUEST);
    const switched = [...this.pendingMuted].slice(0, MAX_PER_REQUEST);
    const mute = switched.flatMap(([id, off]) => (off ? [id] : []));
    const unmute = switched.flatMap(([id, off]) => (off ? [] : [id]));
    try {
      // Kept alive, so marks sent as the page goes (a reload, pagehide) still arrive.
      const response = await send('/api/seen', {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(all && { all: true }), ...(read.length && { read }), ...(unread.length && { unread }), ...(mute.length && { mute }), ...(unmute.length && { unmute }) }),
      });
      if (!response.ok) return;
      this.kept = (await response.json()) as SeenState;
      // The comments seen after the marks (after Mark All as Read, which forgets every comment record, not before).
      this.pendingAll = false;
      await this.flushComments();
      for (const { id, version } of read) if (this.pendingRead.get(id) === version) this.pendingRead.delete(id);
      for (const id of unread) this.pendingUnread.delete(id);
      for (const [id, off] of switched) if (this.pendingMuted.get(id) === off) this.pendingMuted.delete(id);
      // What the account answered is the last word on marks: another device's look needn't read them again.
      if (this.last) this.last = { ...this.last, seen: this.kept.stamp };
      this.update();
      if (this.pendingRead.size || this.pendingUnread.size || this.pendingMuted.size) this.queue();
    } catch {
      // Offline: kept for the next.
    }
  }

  // --- Comments ---------------------------------------------------------------------------------

  /**
   * An open document's comments, each time they are read or change. Reads the account's record of them (once), records the ones that
   * count as seen without having been looked at (so they stay seen), and keeps the document unread, on every device, while any is new.
   */
  trackComments(docId: string, comments: readonly CommentRef[]): void {
    if (!this.host.active() || this.host.encrypted?.(docId)) return;
    this.tracked.set(docId, comments);
    const record = this.records.get(docId);
    if (!record) {
      // Nothing to look up for a document with no one else's comments.
      if (comments.some((c) => !isOwnComment(c.author, this.host.me?.()))) void this.readRecord(docId);
      return;
    }
    this.settle(docId, record);
  }

  /** The ids of the comments not seen yet. Changes nothing, so it can be asked while drawing. Empty until the account's record is read. */
  unreadComments(docId: string, comments: readonly CommentRef[]): Set<string> {
    const record = this.records.get(docId);
    if (!record || !this.firstMarks || this.host.encrypted?.(docId)) return new Set();
    return new Set(comments.filter((c) => !this.isCommentSeen(docId, c, record)).map((c) => c.id));
  }

  /** The person looked at these comments (opened their thread, hovered their marker). */
  markCommentsSeen(docId: string, comments: readonly CommentRef[]): void {
    const record = this.records.get(docId);
    if (!record || !this.host.active()) return;
    const me = this.host.me?.();
    const fresh = comments.filter((c) => !isOwnComment(c.author, me)).map(commentKey).filter((key) => !record.keys.has(key));
    if (!fresh.length) return;
    this.keep(docId, record, fresh);
    this.settle(docId, record);
    this.queue();
  }

  /** Mark as Read by hand on documents: their open comments too. */
  markReadByHand(docs: Iterable<{ id: string; version: number }>): void {
    const list = [...docs];
    for (const { id } of list) {
      const comments = this.tracked.get(id);
      const record = this.records.get(id);
      this.held.delete(id);
      if (comments && record) {
        const me = this.host.me?.();
        const fresh = comments.filter((c) => !isOwnComment(c.author, me)).map(commentKey).filter((key) => !record.keys.has(key));
        if (fresh.length) this.keep(id, record, fresh);
      }
    }
    this.markRead(list);
  }

  private isCommentSeen(docId: string, c: CommentRef, record: CommentRecord): boolean {
    const prior = this.firstMarks?.[docId];
    return commentSeen(c, record, prior, this.host.version?.(docId), this.shown.before, this.host.me?.());
  }

  private async readRecord(docId: string): Promise<void> {
    const loading = this.loadingRecords.get(docId);
    if (loading) return loading;
    const read = (async () => {
      try {
        const response = await send(`/api/seen/comments?doc=${encodeURIComponent(docId)}`);
        if (!response.ok) return;
        const answer = (await response.json()) as { kept: boolean; recorded: boolean; keys: string[] };
        if (!answer.kept) return;
        const record: CommentRecord = { recorded: answer.recorded, keys: new Set(answer.keys) };
        // What this device recorded and hasn't sent yet stays.
        for (const key of this.pendingComments.get(docId) ?? []) record.keys.add(key);
        this.records.set(docId, record);
        this.settle(docId, record);
        this.update();
      } catch {
        // Offline: asked again with the next change.
      } finally {
        this.loadingRecords.delete(docId);
      }
    })();
    this.loadingRecords.set(docId, read);
    return read;
  }

  /** Records what counts as seen without a look, and holds the document unread while anything is new (or lets it go). */
  private settle(docId: string, record: CommentRecord): void {
    // Not before the account's marks are known: what was seen before this visit decides.
    if (!this.firstMarks) return;
    const comments = this.tracked.get(docId) ?? [];
    const me = this.host.me?.();
    const quietly: string[] = [];
    let unseen = 0;
    for (const c of comments) {
      if (isOwnComment(c.author, me)) continue;
      const key = commentKey(c);
      if (record.keys.has(key)) continue;
      if (this.isCommentSeen(docId, c, record)) quietly.push(key);
      else unseen++;
    }
    if (quietly.length || !record.recorded) this.keep(docId, record, quietly);
    if (unseen) {
      this.held.add(docId);
      // Unless it is unread already: on another device, it may have been marked read since.
      const mark = this.shown.marks[docId];
      if (mark === undefined || mark > 0) this.markUnread([docId]);
      else if (quietly.length) this.queue();
    } else if (!unseen && this.held.delete(docId)) {
      const version = this.host.version?.(docId);
      if (version) this.markRead([{ id: docId, version }]);
    } else if (quietly.length) this.queue();
  }

  private keep(docId: string, record: CommentRecord, keys: readonly string[]): void {
    record.recorded = true;
    const pending = this.pendingComments.get(docId) ?? new Set<string>();
    for (const key of keys) {
      record.keys.add(key);
      pending.add(key);
    }
    this.pendingComments.set(docId, pending);
  }

  private async flushComments(): Promise<void> {
    for (const [doc, keys] of [...this.pendingComments]) {
      const list = [...keys].slice(0, MAX_PER_REQUEST);
      try {
        const response = await send('/api/seen/comments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc, keys: list }) });
        if (!response.ok) continue;
        for (const key of list) keys.delete(key);
        if (!keys.size) this.pendingComments.delete(doc);
      } catch {
        // Offline: kept for the next.
      }
    }
  }

  /** Signed out, or another account: starts again. */
  reset(): void {
    this.firstMarks = null;
    this.records.clear();
    this.tracked.clear();
    this.held.clear();
    this.pendingComments.clear();
    this.kept = NOTHING_KEPT;
    this.pendingRead.clear();
    this.pendingUnread.clear();
    this.pendingMuted.clear();
    this.pendingAll = false;
    this.last = null;
    this.update();
  }
}
