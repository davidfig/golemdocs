// A document's collaboration room: who is here, and who processes the edits (the protocol and its
// modes are described in @golemdocs/ops multiplayer.ts). This is the room without Cloudflare in it:
// storage, files, connections and the alarm clock are handed in, so it can be tested in Node. The
// Durable Object in room.ts supplies the real ones.
//
// While solo the room holds no document state at all. While shared it holds the ordered log of
// transactions (persisted, so it survives the object being evicted) and turns it into .docx files:
// on a timer while people keep editing, and for good when the epoch ends.

import { isObjectOp, isOperation, isTextOp, ROOM_CLOSE, ROOM_POLICY, type Holder, type MultiplayerClientMessage, type MultiplayerServerMessage, type Person, type RoomKind, type RoomMode, type RoomRole } from '@golemdocs/ops';
import type { Transaction } from '@golemdocs/ops';
import { applyLog } from './snapshot.ts';

export interface RoomMeta {
  epoch: number;
  mode: RoomMode;
  /** How many of the log's transactions are already in the .docx. */
  snapshotVersion: number;
  /** When a handoff gives up, or null. */
  handoffDeadline: number | null;
  /** The latest that may be put off to while the document is on its way (see `handing`), or null. */
  handoffLimit: number | null;
  /** The document handed over is being written to the account right now: what comes next waits for it. */
  handoffWriting: boolean;
  /** Anything was heard of the document on its way: whoever is handing it over is slow, not gone. */
  handoffHeard: boolean;
  /** The client asked to upload its document during a handoff. */
  flusher: string | null;
  /** When a shared room down to fewer than two people starts winding down, or null. */
  settleAt: number | null;
  /** When the log is next written to the .docx, or null if it's all written. */
  snapshotDue: number | null;
  /** What the changes are (set by whoever joins an empty room). */
  kind: RoomKind;
  /** A watched room (see ROOM_POLICY): the session holding its document, or null. */
  holder: Holder | null;
  /** A watcher taking over: who, and when the holder's time to save what it has runs out. */
  takeOver: { by: string; deadline: number } | null;
  /** The holder's connection went: when someone else may hold the document (it may only be reconnecting). */
  holderGone: number | null;
}

export const INITIAL_META: RoomMeta = { epoch: 0, mode: 'solo', snapshotVersion: 0, handoffDeadline: null, handoffLimit: null, handoffWriting: false, handoffHeard: false, flusher: null, settleAt: null, snapshotDue: null, kind: 'doc', holder: null, takeOver: null, holderGone: null };

export interface RoomStore {
  meta(): RoomMeta;
  setMeta(patch: Partial<RoomMeta>): void;
  length(): number;
  slice(from: number): Transaction[];
  has(id: string): boolean;
  append(transactions: Transaction[]): void;
  clear(): void;
}

export interface RoomFiles {
  read(): Promise<Uint8Array | null>;
  /** Stores the new .docx (and updates the catalogue). Returns false if the document no longer exists. */
  write(bytes: Uint8Array): Promise<boolean>;
  /** The account's version of the document (its `updated_at`), or null if it can't be told. */
  version?(): Promise<number | null>;
  /** A picture people editing together added, by the hash of its bytes (null if there is none). */
  media(hash: string): Promise<Uint8Array | null>;
  /** Forgets the pictures: they are in the .docx now. */
  clearMedia(): Promise<void>;
}

export interface RoomHost {
  now(): number;
  /** Wakes the room at this time (null: no wake-up needed). */
  alarm(at: number | null): void;
  log(message: string, error?: unknown): void;
}

export interface PeerState {
  userId: string;
  role: RoomRole;
  /** Set by `hello`; a connection without it isn't in the room yet. */
  client: string | null;
  name: string;
  /** From the user's account, never from the client. */
  picture: string | null;
  color: number;
  selection: Person['selection'];
  /** Latest mouse position; transient, so not persisted with the connection. */
  pointer?: Person['pointer'];
  /** Shared mode: has said what version it's at, so gets the live transactions. */
  synced: boolean;
}

export interface Peer {
  state: PeerState;
  send(message: MultiplayerServerMessage): void;
  close(code: number, reason: string): void;
  /** Stores `state` where it survives the object being evicted. */
  persist(): void;
}

export interface RoomTimings {
  /** How long a first person gets to upload their document when a second arrives. */
  handoffMs: number;
  /** The longest they get in all, while it is seen to be on its way (a big one, a slow connection). */
  handoffMaxMs?: number;
  /** How long after an edit the .docx is rewritten. */
  snapshotMs: number;
  /** How long a shared room waits for someone to come back (a dropped connection) before winding down. */
  graceMs: number;
}

export const DEFAULT_TIMINGS: RoomTimings = { handoffMs: 15_000, snapshotMs: 5_000, graceMs: 30_000 };

const HANDOFF_MAX_MS = 30_000;
/** How long the room waits for the document handed over to be written, once that has begun. */
const HANDOFF_WRITE_MS = 20_000;

const MAX_SUBMIT_TRANSACTIONS = 500;
/** Messages older clients may still send that the room no longer acts on. */
const LEGACY_MESSAGES = new Set(['lease', 'release']);
const MAX_OPS_PER_TRANSACTION = 5000;
/** The most a text transaction may be as JSON, characters. */
const MAX_TEXT_TRANSACTION_CHARS = 1024 * 1024;
/** A text file is written out less often than a document: it is written whole, and can be megabytes. */
const TEXT_SNAPSHOT_FACTOR = 3;

/** A pointer message's position, checked (null: no pointer; undefined: not a pointer at all). */
function cleanPointer(value: unknown): Person['pointer'] | undefined {
  if (value === null) return null;
  const p = value as Partial<NonNullable<Person['pointer']>> | undefined;
  if (!p || !Number.isInteger(p.page) || p.page! < 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return undefined;
  return { page: p.page!, x: p.x!, y: p.y! };
}

export class RoomCore {
  private readonly peers = new Set<Peer>();
  /** Snapshots and document reads take turns, so a read never sees a half-written pair. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: RoomStore,
    private readonly files: RoomFiles,
    private readonly host: RoomHost,
    private readonly timings: RoomTimings = DEFAULT_TIMINGS,
  ) {}

  private get meta(): RoomMeta {
    return this.store.meta();
  }

  private get members(): Peer[] {
    return [...this.peers].filter((p) => p.state.client !== null);
  }

  private people(): Person[] {
    return this.members.map((p) => ({ client: p.state.client!, name: p.state.name, picture: p.state.picture, color: p.state.color, selection: p.state.selection, pointer: p.state.pointer ?? null, ...(p.state.role === 'owner' && { owner: true }) }));
  }

  private broadcast(message: MultiplayerServerMessage, except?: Peer, only: (p: Peer) => boolean = () => true): void {
    for (const peer of this.members) if (peer !== except && only(peer)) peer.send(message);
  }

  private canEdit = (p: Peer): boolean => p.state.role !== 'viewer';

  /** Its document is held by one session at a time, and watched by the others (see ROOM_POLICY). */
  private get watched(): boolean {
    return ROOM_POLICY[this.meta.kind] === 'watch';
  }

  private reschedule(): void {
    const { handoffDeadline, snapshotDue, settleAt, takeOver, holderGone } = this.meta;
    const times = [handoffDeadline, snapshotDue, settleAt, takeOver?.deadline ?? null, holderGone].filter((t): t is number => t !== null);
    this.host.alarm(times.length ? Math.min(...times) : null);
  }

  // --- Connections ---------------------------------------------------------------------

  /** A new connection (or, after the object was evicted, one that was already open). */
  add(peer: Peer): void {
    this.peers.add(peer);
  }

  async message(peer: Peer, message: MultiplayerClientMessage): Promise<void> {
    // Older clients ask for, or let go of, a drawing's lease (one editor at a time, now gone): ignore them rather than close.
    if (LEGACY_MESSAGES.has((message as { type: string }).type)) return;
    if (peer.state.client === null && message.type !== 'hello') return peer.close(ROOM_CLOSE.badMessage, 'expected hello');
    switch (message.type) {
      case 'hello':
        return this.hello(peer, message);
      case 'presence':
        peer.state.selection = message.selection;
        peer.persist();
        return this.broadcast({ type: 'presence', client: peer.state.client!, selection: message.selection }, peer);
      case 'pointer': {
        const pointer = cleanPointer(message.pointer);
        if (pointer === undefined) return peer.close(ROOM_CLOSE.badMessage, 'bad pointer');
        peer.state.pointer = pointer;
        return this.broadcast({ type: 'pointer', client: peer.state.client!, pointer }, peer);
      }
      case 'flushed':
        return this.flushed(peer, message.epoch);
      case 'handing':
        if (message.epoch === this.meta.epoch && peer.state.client === this.meta.flusher) this.handing(peer.state.userId, false);
        return;
      case 'sync':
        return this.sync(peer, message.epoch, message.version);
      case 'submit':
        return this.submit(peer, message);
      case 'quiet':
        return this.quiet(peer, message.epoch, message.version);
      case 'takeOver':
        return this.takeOver(peer);
      case 'released':
        return this.released(peer);
      default:
        return peer.close(ROOM_CLOSE.badMessage, 'unknown message');
    }
  }

  /**
   * A connection ended. `code` is how its socket closed, when known: 1000 is a page leaving the room on purpose and staying where it
   * is (a pane closed, another file opened in it), so a watched room's holder is not waited for. Anything else may come back: a
   * dropped connection, or a page going away (1001 from the browser, `pageGone` from the page), which may be a reload.
   */
  async disconnect(peer: Peer, code?: number): Promise<void> {
    if (!this.peers.delete(peer) || peer.state.client === null) return;
    this.broadcast({ type: 'people', people: this.people() });
    if (this.watched) return this.departedWatched(peer, code === 1000);
    await this.afterDeparture();
  }

  // --- Joining and handing over --------------------------------------------------------

  private hello(peer: Peer, message: Extract<MultiplayerClientMessage, { type: 'hello' }>): void {
    if (peer.state.client !== null) return;
    // The same session again, back from a sleep or a network change before its old connection was heard to drop: the old one is a
    // ghost. Let it go quietly (no departure: the session is still here), or the session would count itself as a second person.
    const client = String(message.client).slice(0, 64);
    for (const ghost of this.members) {
      if (ghost === peer || ghost.state.client !== client || ghost.state.userId !== peer.state.userId) continue;
      this.peers.delete(ghost);
      ghost.close(ROOM_CLOSE.replaced, 'connected again');
    }
    Object.assign(peer.state, { client, name: String(message.name).slice(0, 80), color: Number(message.color) | 0, selection: null, pointer: null, synced: false });
    peer.persist();
    // The first to join an empty room says what its changes are (it is a property of the document, the same for everyone).
    if (this.meta.mode === 'solo' && this.members.length === 1) this.store.setMeta({ kind: message.kind === 'objects' || message.kind === 'layers' || message.kind === 'nodes' || message.kind === 'text' || message.kind === 'cells' || message.kind === 'slides' || message.kind === 'audio' ? message.kind : 'doc' });
    if (this.watched) this.arrived(peer);
    const meta = this.meta;
    peer.send({ type: 'welcome', role: peer.state.role, client: peer.state.client!, mode: meta.mode, epoch: meta.epoch, people: this.people(), kind: meta.kind, user: peer.state.userId, holder: meta.holder });
    this.broadcast({ type: 'people', people: this.people() }, peer);
    if (this.watched) return this.watcherArrived(peer);

    if (meta.mode === 'solo' && this.members.length >= 2) this.beginHandoff(peer);
    // The one asked for the document has let go of it, and comes to be given it like anyone else.
    if (meta.mode === 'handoff' && message.joins && client === meta.flusher) {
      this.store.setMeta({ flusher: null });
      if (!meta.handoffWriting) void this.goOnWithout().catch((error) => this.host.log('going on without the document failed', error));
    }
    if (meta.mode === 'shared' && meta.settleAt !== null && this.members.length >= 2) {
      this.store.setMeta({ settleAt: null });
      this.reschedule();
    }
  }

  // --- Watched rooms: one session holds the document -----------------------------------

  private present(client: string | undefined): boolean {
    return client !== undefined && this.members.some((p) => p.state.client === client);
  }

  /** The first session that may edit, in the order they joined. */
  private nextHolder(): Peer | null {
    return this.members.find((p) => this.canEdit(p)) ?? null;
  }

  private setHolder(peer: Peer | null, except?: Peer): void {
    const holder = peer ? { client: peer.state.client!, name: peer.state.name, user: peer.state.userId } : null;
    this.store.setMeta({ holder, takeOver: null, holderGone: null });
    this.reschedule();
    this.broadcast({ type: 'holder', holder }, except);
  }

  /**
   * Someone joined a watched room (before they are welcomed): they hold its document if nobody does, or if they are the account of a
   * holder whose connection has gone (the page was reloaded: it is theirs, not someone else's to wait for).
   */
  private arrived(peer: Peer): void {
    if (!this.canEdit(peer)) return;
    const { holder, holderGone } = this.meta;
    if (holder?.client === peer.state.client) {
      // The holder's own connection, back.
      if (holderGone !== null) {
        this.store.setMeta({ holderGone: null });
        this.reschedule();
      }
      return;
    }
    if (holder === null || (!this.present(holder.client) && holder.user === peer.state.userId)) this.setHolder(peer, peer);
  }

  /** Someone started watching (they were welcomed): the holder saves what it has now, so they see it rather than an older copy. */
  private watcherArrived(peer: Peer): void {
    const holder = this.meta.holder;
    if (holder && holder.client !== peer.state.client) this.members.find((p) => p.state.client === holder.client)?.send({ type: 'flush' });
  }

  /** A watcher asks to hold the document: at once if its holder is gone, otherwise once the holder has saved what it has. */
  private takeOver(peer: Peer): void {
    const meta = this.meta;
    if (!this.watched || !this.canEdit(peer) || meta.holder?.client === peer.state.client) return;
    const holder = this.members.find((p) => p.state.client === meta.holder?.client);
    if (!holder) return this.setHolder(peer);
    if (meta.takeOver) return; // someone else is taking over already
    this.store.setMeta({ takeOver: { by: peer.state.client!, deadline: this.host.now() + this.timings.handoffMs } });
    this.reschedule();
    holder.send({ type: 'release' });
  }

  private released(peer: Peer): void {
    const { holder, takeOver } = this.meta;
    if (!this.watched || !takeOver || holder?.client !== peer.state.client) return;
    this.handOver(takeOver.by);
  }

  /** The one taking over holds the document now (if they left meanwhile, it stays with the holder, if still here). */
  private handOver(to: string): void {
    const next = this.members.find((p) => p.state.client === to && this.canEdit(p)) ?? this.members.find((p) => p.state.client === this.meta.holder?.client) ?? this.nextHolder();
    this.setHolder(next);
  }

  /** Someone left a watched room (on purpose, when `deliberate`: it is not coming back on that connection). */
  private departedWatched(peer: Peer, deliberate = false): void {
    const meta = this.meta;
    if (meta.takeOver?.by === peer.state.client) {
      this.store.setMeta({ takeOver: null });
      this.reschedule();
    }
    if (meta.holder?.client !== peer.state.client) return;
    // Nobody left to watch: nothing to wait for. Someone taking over: theirs now (what the holder had not saved went with it).
    if (this.members.length === 0) return this.setHolder(null);
    if (meta.takeOver && meta.takeOver.by !== peer.state.client) return this.handOver(meta.takeOver.by);
    // Gone on purpose, and not coming back (the page closed its pane, or opened another file there): the next session holds it now,
    // the same person's first (their other window or device) and otherwise anyone who may edit.
    if (deliberate) {
      const own = this.members.find((p) => p.state.userId === peer.state.userId && this.canEdit(p));
      return this.setHolder(own ?? this.nextHolder());
    }
    // It may only be reconnecting: it keeps the document for a while.
    this.store.setMeta({ holderGone: this.host.now() + this.timings.graceMs });
    this.reschedule();
    if (this.timings.graceMs === 0) this.setHolder(this.nextHolder());
  }

  /**
   * A save of the document went in: whoever watches opens it again. A document edited together is saved this way only while nobody
   * shares it (the room writes it then): whoever has it open alone hears of it, and puts the new version in unless it was their own
   * save or they have edits of their own to send (an ai app's change in a vault folder on another computer, say).
   */
  async saved(updatedAt: number): Promise<void> {
    if (!this.watched) {
      if (this.meta.mode === 'solo') this.broadcast({ type: 'saved', updatedAt });
      // The one who handed it over has gone, and it is in now.
      if (this.meta.mode === 'handoff' && this.meta.handoffWriting && !this.present(this.meta.flusher ?? undefined)) await this.goOnWithout();
      return;
    }
    const holder = this.meta.holder?.client;
    this.broadcast({ type: 'saved', updatedAt }, undefined, (p) => p.state.client !== holder);
  }

  /** A second person arrived while one was saving on their own: get that person's document first. */
  private beginHandoff(joiner: Peer): void {
    const flusher = this.members.find((p) => p !== joiner && this.canEdit(p));
    if (!flusher) return this.beginShared(); // the person already here can't have unsaved edits
    const now = this.host.now();
    this.store.setMeta({ mode: 'handoff', flusher: flusher.state.client, handoffDeadline: now + this.timings.handoffMs, handoffLimit: now + (this.timings.handoffMaxMs ?? HANDOFF_MAX_MS), handoffWriting: false, handoffHeard: false });
    this.reschedule();
    flusher.send({ type: 'handoff', epoch: this.meta.epoch, waits: true });
  }

  /**
   * The document the room waits for is said to be on its way, or has reached the server, in a save of `userId`'s (its body may still be coming), or (`writing`) is about
   * to be written: it is waited for a while longer, never for ever. Once written it can't be taken back, so until then nobody starts
   * from what the account has.
   */
  handing(userId: string, writing: boolean): void {
    if (this.handingOver !== userId) return;
    const { handoffDeadline, handoffLimit } = this.meta;
    const now = this.host.now();
    const limit = handoffLimit ?? now;
    const until = writing ? Math.min(limit + HANDOFF_WRITE_MS, now + HANDOFF_WRITE_MS) : Math.min(limit, now + this.timings.handoffMs);
    this.store.setMeta({ handoffDeadline: Math.max(handoffDeadline ?? 0, until), handoffHeard: true, ...(writing && { handoffWriting: true }) });
    this.reschedule();
  }

  private flushed(peer: Peer, epoch: number): void {
    const meta = this.meta;
    if (meta.mode !== 'handoff' || epoch !== meta.epoch || peer.state.client !== meta.flusher) return;
    this.beginShared();
  }

  private beginShared(): void {
    // A new epoch: its log starts empty on top of whatever .docx is in the cloud now.
    this.store.clear();
    // (The others may have left by now: it winds down, unless someone comes.)
    const settleAt = this.members.length < 2 ? this.host.now() + this.timings.graceMs : null;
    this.store.setMeta({ mode: 'shared', snapshotVersion: 0, handoffDeadline: null, handoffLimit: null, handoffWriting: false, handoffHeard: false, flusher: null, settleAt, snapshotDue: null });
    for (const peer of this.members) peer.state.synced = false;
    this.reschedule();
    this.broadcast({ type: 'shared', epoch: this.meta.epoch });
  }

  private sync(peer: Peer, epoch: number, version: number): void {
    const meta = this.meta;
    if (meta.mode !== 'shared' || epoch !== meta.epoch || !Number.isInteger(version) || version < 0 || version > this.store.length()) {
      return peer.close(ROOM_CLOSE.stale, 'out of date');
    }
    peer.state.synced = true;
    peer.persist();
    peer.send({ type: 'transactions', epoch, version, transactions: this.store.slice(version) });
  }

  // --- Editing -------------------------------------------------------------------------

  private submit(peer: Peer, message: Extract<MultiplayerClientMessage, { type: 'submit' }>): void {
    const meta = this.meta;
    if (!this.canEdit(peer)) return peer.close(ROOM_CLOSE.badMessage, 'read-only');
    if (meta.mode !== 'shared' || message.epoch !== meta.epoch || !peer.state.synced) return;
    if (!Array.isArray(message.transactions) || message.transactions.length > MAX_SUBMIT_TRANSACTIONS) return peer.close(ROOM_CLOSE.badMessage, 'too many transactions');
    const valid = meta.kind === 'doc' ? isOperation : meta.kind === 'text' ? isTextOp : isObjectOp;
    if (!message.transactions.every((tx) => typeof tx?.id === 'string' && Array.isArray(tx.ops) && tx.ops.length <= MAX_OPS_PER_TRANSACTION && tx.ops.every(valid))) return peer.close(ROOM_CLOSE.badMessage, 'bad transaction');
    // A log row holds one transaction, and a Durable Object's rows are limited (2 MB): a text change is sent in pieces well below it.
    if (meta.kind === 'text' && message.transactions.some((tx) => JSON.stringify(tx).length > MAX_TEXT_TRANSACTION_CHARS)) return peer.close(ROOM_CLOSE.badMessage, 'transaction too large');
    // Made against an old version: the client will get the newer transactions and try again.
    if (message.version !== this.store.length()) return;
    // A resubmission of something already logged (after a reconnect) isn't applied twice, and
    // neither is an id repeated within one submission (the log's ids are unique).
    const seen = new Set<string>();
    const fresh = message.transactions.filter((tx) => !seen.has(tx.id) && !this.store.has(tx.id) && !!seen.add(tx.id));
    if (fresh.length === 0) return;
    const version = this.store.length();
    this.store.append(fresh);
    this.broadcast({ type: 'transactions', epoch: meta.epoch, version, transactions: fresh }, undefined, (p) => p.state.synced);
    if (meta.snapshotDue === null) {
      this.store.setMeta({ snapshotDue: this.host.now() + this.timings.snapshotMs * (meta.kind === 'text' ? TEXT_SNAPSHOT_FACTOR : 1) });
      this.reschedule();
    }
  }

  // --- Going back to solo --------------------------------------------------------------

  /** Someone left: if the room is down to one person, start winding the epoch down. */
  private async afterDeparture(): Promise<void> {
    const meta = this.meta;
    if (meta.mode === 'handoff') {
      // If the person we were waiting for is gone, so is their document: go on without it. (Unless it is being written this moment.)
      if (this.present(meta.flusher ?? undefined) || (meta.handoffWriting && this.members.length > 0)) return;
      return this.goOnWithout();
    }
    if (meta.mode !== 'shared' || this.members.length >= 2) return;
    // Someone may only have lost their connection: give them the chance to come back.
    this.store.setMeta({ settleAt: this.host.now() + this.timings.graceMs });
    this.reschedule();
    if (this.timings.graceMs === 0) await this.beginSettle();
  }

  /**
   * The one handing the document over is gone, or `late`: the others start from what the account has. Late but heard of (`handing`), it
   * comes back in a moment to a room that has the document, also with one left in it, and puts in what it has: asked of the other in its
   * turn, two with slow connections would hand it back and forth without end. Never heard of, it is offline with a connection that only
   * looks open: one left is alone at once, as if it had closed, and may save (encrypt the document, say).
   */
  private async goOnWithout(late = false): Promise<void> {
    const { epoch, flusher, handoffHeard } = this.meta;
    if (this.members.length < (late && handoffHeard ? 1 : 2)) return this.finishEpoch();
    const sharable = await this.sharable();
    const now = this.meta;
    if (now.mode !== 'handoff' || now.epoch !== epoch || now.flusher !== flusher) return; // settled meanwhile
    if (sharable) return this.beginShared();
    // A file no page has saved yet, as it was uploaded (Markdown, say): only a page can make the document of it that is shared. Each has it to
    // itself, and with several of them one is asked for it.
    await this.finishEpoch();
    const [, joiner] = this.members;
    if (joiner && this.clientsMaySave && !this.handingOver) this.beginHandoff(joiner);
  }

  /** Whether the account's file is one the room can start from: a text file is as it is, a document only in the app's own form (a ZIP). */
  private async sharable(): Promise<boolean> {
    if (this.meta.kind === 'text') return true;
    const bytes = await this.files.read().catch(() => null);
    return !!bytes && bytes[0] === 0x50 && bytes[1] === 0x4b;
  }

  /** Down to one person (or none) for a while: write the file and hand saving back. */
  private async beginSettle(): Promise<void> {
    this.store.setMeta({ settleAt: null });
    if (this.meta.mode !== 'shared' || this.members.length >= 2) return;
    const [last] = this.members;
    if (!last || !this.canEdit(last)) return this.finishEpoch();
    last.send({ type: 'settle', epoch: this.meta.epoch });
  }

  private async quiet(peer: Peer, epoch: number, version: number): Promise<void> {
    const meta = this.meta;
    if (meta.mode !== 'shared' || epoch !== meta.epoch || this.members.length !== 1 || version !== this.store.length()) return;
    if (!this.canEdit(peer)) return;
    await this.finishEpoch();
  }

  /** Writes the whole log into the .docx, forgets it, and (if someone is left) hands saving back to them. */
  private async finishEpoch(): Promise<void> {
    const meta = this.meta;
    const wasShared = meta.mode === 'shared';
    if (wasShared && !(await this.snapshot())) {
      // The .docx couldn't be written: keep the log rather than lose it, and try again later.
      this.store.setMeta({ snapshotDue: this.host.now() + this.timings.snapshotMs * 3 });
      this.reschedule();
      return;
    }
    // While nobody else may save: said with `solo`, so that whoever is left goes over that version and no later one.
    const updatedAt = wasShared ? await this.files.version?.().catch(() => null) : null;
    // People may have arrived while the snapshot was being written.
    if (this.members.length >= 2 && wasShared) return;
    // The pictures added meanwhile are in the .docx now (the snapshot wrote them in).
    if (wasShared) await this.files.clearMedia().catch((error) => this.host.log('forgetting the pictures failed', error));
    // Typed on meanwhile: not over yet. (They say it again once that is confirmed.)
    if (wasShared && this.store.length() > this.meta.snapshotVersion) return;
    this.store.clear();
    const epoch = meta.epoch + 1;
    this.store.setMeta({ mode: 'solo', epoch, snapshotVersion: 0, handoffDeadline: null, handoffLimit: null, handoffWriting: false, handoffHeard: false, flusher: null, settleAt: null, snapshotDue: null });
    this.reschedule();
    for (const peer of this.members) {
      peer.state.synced = false;
      peer.send({ type: 'solo', epoch, ...(updatedAt != null && { updatedAt }) });
    }
  }

  // --- The .docx -----------------------------------------------------------------------

  /** Writes the log into the .docx if there is anything new. Returns false if that failed. */
  private snapshot(): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const { snapshotVersion } = this.meta;
      const version = this.store.length();
      if (version === snapshotVersion) {
        this.store.setMeta({ snapshotDue: null });
        return true;
      }
      try {
        const base = await this.files.read();
        if (!base) return true; // the document was deleted
        const bytes = await applyLog(base, this.store.slice(snapshotVersion).slice(0, version - snapshotVersion), (hash) => this.files.media(hash), this.meta.kind);
        await this.files.write(bytes);
        this.store.setMeta({ snapshotVersion: version, snapshotDue: version === this.store.length() ? null : this.meta.snapshotDue });
        return true;
      } catch (error) {
        this.host.log('room snapshot failed', error);
        return false;
      }
    };
    const result = this.queue.then(run, run);
    this.queue = result;
    return result;
  }

  /** The alarm went off: give up on a handoff, and/or write the .docx. */
  async tick(): Promise<void> {
    const meta = this.meta;
    const now = this.host.now();
    if (meta.mode === 'handoff' && meta.handoffDeadline !== null && now >= meta.handoffDeadline) {
      const late = this.members.find((p) => p.state.client === meta.flusher);
      if (!late) await this.goOnWithout();
      else {
        this.peers.delete(late);
        late.close(ROOM_CLOSE.handoffFailed, 'no document upload');
        this.broadcast({ type: 'people', people: this.people() });
        await this.goOnWithout(true);
      }
    }
    // A watched room: the holder took too long to save what it had, or did not come back.
    const { takeOver, holderGone, holder } = this.meta;
    if (takeOver && now >= takeOver.deadline) this.handOver(takeOver.by);
    else if (holderGone !== null && now >= holderGone) {
      if (this.present(holder?.client)) this.store.setMeta({ holderGone: null });
      else this.setHolder(this.nextHolder());
    }
    if (this.meta.mode === 'shared' && this.meta.settleAt !== null && now >= this.meta.settleAt) await this.beginSettle();
    if (this.meta.mode === 'shared' && this.meta.snapshotDue !== null && now >= this.meta.snapshotDue) {
      this.store.setMeta({ snapshotDue: null });
      if (!(await this.snapshot())) this.store.setMeta({ snapshotDue: now + this.timings.snapshotMs * 3 });
    }
    this.reschedule();
  }

  /** The current document and the log version it is at (shared mode: what joiners start from). */
  async document(): Promise<{ bytes: Uint8Array; epoch: number; version: number } | null> {
    const run = async () => {
      const bytes = await this.files.read();
      const meta = this.meta;
      return bytes ? { bytes, epoch: meta.epoch, version: meta.mode === 'shared' ? meta.snapshotVersion : 0 } : null;
    };
    const result = this.queue.then(run, run);
    this.queue = result;
    return result;
  }

  /** Whether clients may upload the .docx themselves. Not while the room is the writer. */
  get clientsMaySave(): boolean {
    return this.meta.mode !== 'shared';
  }

  /** While the room is handed the document: the account of the session it is waiting for, whose upload is what everyone goes on from. */
  get handingOver(): string | null {
    const { mode, flusher } = this.meta;
    return mode === 'handoff' ? (this.members.find((p) => p.state.client === flusher)?.state.userId ?? null) : null;
  }

  // --- Administration ------------------------------------------------------------------

  /** Disconnects a user's connections (their access was withdrawn). */
  kick(userId: string): void {
    for (const peer of [...this.peers]) if (peer.state.userId === userId) peer.close(ROOM_CLOSE.revoked, 'access withdrawn');
  }

  /** A user's role changed: close their connections so they come back with the new one. */
  rejoin(userId: string): void {
    for (const peer of [...this.peers]) if (peer.state.userId === userId) peer.close(ROOM_CLOSE.stale, 'role changed');
  }

  /** The document was deleted: everyone out, and forget the log. */
  end(): void {
    for (const peer of [...this.peers]) peer.close(ROOM_CLOSE.revoked, 'document deleted');
    this.store.clear();
    this.store.setMeta({ ...INITIAL_META, epoch: this.meta.epoch + 1 });
    this.reschedule();
  }
}
