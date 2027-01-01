// The client's side of a multiplayer room (the protocol, and who processes edits when, is
// described in @golemdocs/ops multiplayer.ts). It knows nothing about documents or layout: what it
// needs from the open document is the RoomHost below, so it can be tested with a fake socket.
//
// Solo, the document is saved to the cloud as usual and this only reports who else is here. When a
// second person arrives the room asks us to upload the document (`handoff`) and from then on
// edits travel as transactions; when we're alone again the room hands saving back.
//
// A watched room (a PDF or a picture: see ROOM_POLICY) is never shared: one session holds the
// document and saves it as if alone, the others watch it (read-only) and open it again each time it
// is saved. Watching, we may take it over.

import { pageTask } from '../pageTasks.ts';
import {
  ROOM_CLOSE,
  ROOM_POLICY,
  type ClientMessage,
  type Holder,
  type MultiplayerClientMessage,
  type MultiplayerServerMessage,
  type Person,
  type Pointer,
  type RoomKind,
  type RoomRole,
  type Selection,
  type ServerMessage,
} from '@golemdocs/ops';

export interface SocketLike {
  send(data: string): void;
  close(code?: number): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
}

/** What the room needs from the open document. */
export interface RoomHost {
  /** The document as .docx bytes. */
  serialize(): Promise<Uint8Array>;
  /** Editing commands wait until this settles (the document is being handed over). */
  freeze(until: Promise<unknown>): void;
  /** Sends the document's edits to the room from now on; `version` is where the document is. */
  connect(send: (message: ClientMessage) => void, version: number): void;
  disconnect(): void;
  /** Applies transactions from the room. */
  receive(message: ServerMessage): void;
  /** Local edits the room hasn't confirmed, and the version the document is at (null: not connected). */
  sync(): { version: number; unconfirmed: number } | null;
  resubmit(): void;
  /** The room, who is in it, or what may be done changed. */
  changed(state: RoomState): void;
  /** People's carets moved (or people came or went). */
  people(people: Person[]): void;
  /** Someone's mouse pointer moved. */
  pointers(people: Person[]): void;
  /**
   * The room can't be reached while we're alone in it: the document goes on as if it had no room (and is saved as usual). `others`: it
   * can, but the others in it share another document than ours: it is to be joined again at once, and ours put into that.
   */
  lost(others?: boolean): void;
  /** A watched room: the holder saved the document (`updatedAt` is its new version); a watcher opens it again. Alone in a room edited together: a save went in (perhaps this session's own). */
  saved?(updatedAt: number): void;
  /** A watched room, to its holder: someone takes over; save what there is, then call `released()`. */
  release?(): void;
  /** A watched room, to its holder: someone started watching; save what there is now. */
  flush?(): void;
}

export type RoomState = {
  /** solo: saving to the cloud ourselves. shared: the room saves. offline: connection lost for good. */
  mode: 'solo' | 'shared' | 'offline';
  role: RoomRole;
  /** Everyone in the room, including us. */
  people: { client: string; name: string; picture: string | null; color: number; owner?: boolean }[];
  /** This connection's id (the `client` of its entry in `people`). */
  me: string;
  /** A watched room: who holds the document (`mine`: this account, on this device or another), or null. */
  holder: { client: string; name: string; mine: boolean } | null;
  /** A watched room held by another session: this one looks but does not edit. */
  watching: boolean;
  /** A watched room saved since what is open here was loaded: it looks but does not edit until the newer one is open (see `refreshed`). */
  catchingUp: boolean;
  /** Alone again: the account's version of the document as the room left it, which is what is open here. */
  left?: number;
};

export type RoomStart =
  /** Open the document as it is (from the cloud or this browser). */
  | { kind: 'own' }
  /** Open this document instead: the room's, at `version` of epoch `epoch`. */
  | { kind: 'room'; bytes: Uint8Array; epoch: number; version: number };

export interface RoomClientOptions {
  client: string;
  name: string;
  color: number;
  host: RoomHost;
  /** What the changes are: to the text (the default), or to the objects of a PDF. */
  kind?: RoomKind;
  connect(): SocketLike;
  /** The room's current document (`GET /api/rooms/:id/document`). */
  fetchDocument(): Promise<{ bytes: Uint8Array; epoch: number; version: number }>;
  /** Uploads the document to the cloud (PUT). */
  upload(bytes: Uint8Array): Promise<void>;
  /** `sharedMs`: how long to wait for someone else's document (as `joinMs` if not given). */
  timing?: { joinMs: number; sharedMs?: number; handoffMs: number; reconnectMs: number[] };
}

/** How often the room is told that the document is still on its way. */
const HANDING_MS = 5000;
/** (The room gives the one it asks for their document half a minute, and a little while for it to be written.) */
const DEFAULT_TIMING = { joinMs: 20_000, sharedMs: 55_000, handoffMs: 12_000, reconnectMs: [500, 1000, 2000, 4000, 8000] };

export class RoomClient {
  private socket: SocketLike | null = null;
  private readonly timing: NonNullable<RoomClientOptions['timing']>;
  private role: RoomRole = 'viewer';
  private people: Person[] = [];
  private mode: RoomState['mode'] = 'solo';
  private epoch = 0;
  private left: number | undefined;
  /** Whether the host is sending transactions to the room. */
  private attached = false;
  private settling = false;
  private closedByUs = false;
  private attempts = 0;
  /** The document isn't open yet: what arrives now waits. */
  private opened = false;
  private backlog: MultiplayerServerMessage[] = [];
  private welcome: ((m: Extract<MultiplayerServerMessage, { type: 'welcome' }>) => void) | null = null;
  private whenShared: { resolve: (v: 'shared' | 'solo') => void } | null = null;
  /** The document is being given to the room: `given` once it was told so. */
  private handoff: { given: boolean; end: () => void } | null = null;
  /** What the room's changes are, and so whether it is watched (see ROOM_POLICY). */
  private kind: RoomKind = 'doc';
  /** This session's account, as the room knows it. */
  private user: string | null = null;
  private holder: Holder | null = null;
  /** A watched room: the newest save the room told of, and the newest one opened here (`refreshed`). */
  private latestSaved = 0;
  private loaded = 0;

  constructor(private readonly o: RoomClientOptions) {
    this.timing = o.timing ?? DEFAULT_TIMING;
  }

  get state(): RoomState {
    return {
      mode: this.mode,
      role: this.role,
      people: this.people.map(({ client, name, picture, color, owner }) => ({ client, name, picture, color, ...(owner && { owner }) })),
      me: this.o.client,
      holder: this.holder && { client: this.holder.client, name: this.holder.name, mine: this.holder.user === this.user },
      watching: this.watching,
      catchingUp: this.catchingUp,
      ...(this.mode === 'solo' && this.left !== undefined && { left: this.left }),
    };
  }

  /** A room whose document one session holds while the others watch. */
  get watched(): boolean {
    return ROOM_POLICY[this.kind] === 'watch';
  }

  /** Someone else holds the document: this session looks but does not edit. */
  get watching(): boolean {
    return this.watched && this.holder !== null && this.holder.client !== this.o.client;
  }

  /**
   * It was saved since what is open here was loaded: nothing may be changed until the newer one is open, even holding it now (the one
   * who held it saved just before letting go), or the change would be made to an older document.
   */
  get catchingUp(): boolean {
    return this.watched && this.latestSaved > this.loaded;
  }

  /** The document saved at `updatedAt` (or the newest save heard of) is open here now. */
  refreshed(updatedAt?: number): void {
    const loaded = Math.max(this.loaded, updatedAt ?? this.latestSaved);
    if (loaded === this.loaded) return;
    this.loaded = loaded;
    this.announce();
  }

  /** Whether this connection may change the document now: not a viewer, and not cut off. */
  get canEdit(): boolean {
    return this.role !== 'viewer' && this.mode !== 'offline';
  }

  /** The room has said who is here (joining may still wait for it to hand the document over from someone else). */
  answered = false;

  /**
   * Settles once what the room was changed by since the copy of it opened here is in (the answer to `sync`): until then that copy may lack
   * edits the room has, also this person's own from before a reload. False: they won't come (the room was lost, or left).
   */
  caughtUp: Promise<boolean> = Promise.resolve(true);
  private catchUp: ((inStep: boolean) => void) | null = null;

  /** The document is being handed to the room (someone arrived): it must stay as it is until that is done. */
  get handingOver(): boolean {
    return this.handoff !== null;
  }

  // --- Joining -------------------------------------------------------------------------

  /** Connects, and works out where the document to open comes from. Rejects if there is no room to join. */
  async join(): Promise<RoomStart> {
    const welcome = await this.open(true);
    this.answered = true;
    this.role = welcome.role;
    this.epoch = welcome.epoch;
    this.people = welcome.people;
    this.welcomed(welcome);
    // Alone and saving: open our own copy. Otherwise the room has the current document. A watched room's document is always the one
    // saved to the account (its holder saves it as if alone).
    if (this.watched || (welcome.mode === 'solo' && welcome.people.length <= 1)) return { kind: 'own' };
    if (welcome.mode !== 'shared') {
      const outcome = await this.waitForShared();
      if (outcome === 'solo') return { kind: 'own' };
    }
    const doc = await this.o.fetchDocument();
    this.epoch = doc.epoch;
    this.mode = 'shared';
    return { kind: 'room', bytes: doc.bytes, epoch: doc.epoch, version: doc.version };
  }

  /** Connects and says who we are (`joins`: to open the document from there, not after a drop). */
  private open(joins = false): Promise<Extract<MultiplayerServerMessage, { type: 'welcome' }>> {
    return new Promise((resolve, reject) => {
      const socket = this.o.connect();
      this.socket = socket;
      const answered = (m: Extract<MultiplayerServerMessage, { type: 'welcome' }>): void => {
        clearTimeout(timer);
        resolve(m);
      };
      const timer = setTimeout(() => {
        if (this.welcome === answered) this.welcome = null;
        if (this.socket === socket) this.socket = null;
        reject(new Error('the room did not answer'));
        socket.close();
      }, this.timing.joinMs);
      this.welcome = answered;
      socket.onopen = () => this.send({ type: 'hello', client: this.o.client, name: this.o.name, color: this.o.color, ...(this.o.kind && this.o.kind !== 'doc' && { kind: this.o.kind }), ...(joins && { joins }) });
      // A socket given up on (it timed out, or we left) can still deliver or close late, even after
      // its replacement opened: only the current one speaks for the room.
      socket.onmessage = (event) => {
        pageTask('room');
        if (this.socket === socket) this.onMessage(JSON.parse(String(event.data)) as MultiplayerServerMessage);
      };
      socket.onclose = (event) => {
        clearTimeout(timer);
        if (this.welcome === answered) {
          this.welcome = null;
          reject(new Error(`could not join the room (${event.code})`));
        } else if (this.socket === socket) this.onClose(event.code);
      };
    });
  }

  private waitForShared(): Promise<'shared' | 'solo'> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the room did not finish handing over the document')), this.timing.sharedMs ?? this.timing.joinMs);
      this.whenShared = {
        resolve: (v) => {
          clearTimeout(timer);
          this.whenShared = null;
          resolve(v);
        },
      };
    });
  }

  /** The document is open (from `join`'s answer): start sending, and process what arrived meanwhile. */
  ready(start: RoomStart): void {
    this.opened = true;
    if (start.kind === 'room' && this.mode === 'offline') {
      // Lost for good before the document was open (its pane was waiting, say): it isn't joined after all.
      this.caughtUp = Promise.resolve(false);
      this.backlog = [];
      return this.announce();
    }
    if (start.kind === 'room') {
      this.caughtUp = new Promise((resolve) => (this.catchUp = resolve));
      this.attach(start.version);
      this.send({ type: 'sync', epoch: start.epoch, version: start.version });
    }
    const backlog = this.backlog;
    this.backlog = [];
    for (const message of backlog) this.handle(message);
    this.announce();
  }

  private attach(version: number): void {
    this.attached = true;
    this.mode = 'shared';
    // (Someone who may only look changes nothing for the others: an embed hidden here stays an edit of this copy's own.)
    this.o.host.connect((message) => this.role !== 'viewer' && this.send({ ...message, epoch: this.epoch }), version);
  }

  // --- Messages ------------------------------------------------------------------------

  private send(message: MultiplayerClientMessage): void {
    try {
      this.socket?.send(JSON.stringify(message));
    } catch {
      // The socket is closing; its close event starts a reconnect.
    }
  }

  private onMessage(message: MultiplayerServerMessage): void {
    if (message.type === 'welcome' && this.welcome) {
      const resolve = this.welcome;
      this.welcome = null;
      return resolve(message);
    }
    if (message.type === 'welcome') return; // only the first answers a hello
    // Deciding where the document comes from comes first; the rest waits for the document.
    if (this.whenShared && (message.type === 'shared' || message.type === 'solo')) return this.whenShared.resolve(message.type);
    if (!this.opened) {
      if (message.type === 'people') this.people = message.people;
      else this.backlog.push(message);
      return;
    }
    this.handle(message);
  }

  private handle(message: MultiplayerServerMessage): void {
    const host = this.o.host;
    switch (message.type) {
      case 'people':
        this.people = message.people;
        host.people(this.people);
        this.announce();
        break;
      case 'presence': {
        const person = this.people.find((p) => p.client === message.client);
        if (person) person.selection = message.selection;
        host.people(this.people);
        break;
      }
      case 'pointer': {
        const person = this.people.find((p) => p.client === message.client);
        if (person) person.pointer = message.pointer;
        host.pointers(this.people);
        break;
      }
      case 'handoff':
        this.epoch = message.epoch;
        this.startHandoff(!!message.waits);
        break;
      case 'shared':
        this.epoch = message.epoch;
        if (this.attached) break;
        // It starts from our document only if we said it was there, and nothing was typed since. (Someone who may only look has nothing of
        // their own.) Otherwise the others have another: ours has to be put into that.
        if (this.handoff?.given || (!this.handoff && this.role === 'viewer')) this.attachAfterHandoff();
        else this.standAside();
        break;
      case 'transactions':
        if (message.epoch !== this.epoch || !this.attached) break;
        host.receive(message);
        if (this.catchUp) {
          this.catchUp(true);
          this.catchUp = null;
          host.people(this.people); // where the carets were as we came, now that the text they are in is here
        }
        if (this.reconnected) {
          this.reconnected = false;
          host.resubmit();
        }
        this.checkQuiet();
        break;
      case 'settle':
        this.settling = true;
        this.checkQuiet();
        break;
      case 'solo':
        this.epoch = message.epoch;
        this.settling = false;
        this.left = message.updatedAt;
        this.endHandoff();
        this.catchUp?.(false);
        if (this.attached) host.disconnect();
        this.attached = false;
        this.mode = 'solo';
        this.announce();
        break;
      case 'holder':
        this.holder = message.holder;
        this.announce();
        break;
      case 'saved':
        // A document edited together, open here alone: saved by someone else (or by this session: the page tells which).
        if (!this.watched) {
          if (this.mode === 'solo') host.saved?.(message.updatedAt);
          break;
        }
        // Not sent to whoever held it then: this one opens it again, even if it holds it by now.
        if (message.updatedAt <= this.latestSaved) break;
        this.latestSaved = message.updatedAt;
        this.announce();
        host.saved?.(message.updatedAt);
        break;
      case 'release':
        if (this.holder?.client === this.o.client) host.release?.();
        break;
      case 'flush':
        if (this.holder?.client === this.o.client) host.flush?.();
        break;
    }
  }

  /** What the welcome says about a watched room: what it is, who we are, and who holds its document. */
  private welcomed(welcome: Extract<MultiplayerServerMessage, { type: 'welcome' }>): void {
    this.kind = welcome.kind;
    this.user = welcome.user ?? null;
    this.holder = welcome.holder ?? null;
  }

  // --- A watched room ------------------------------------------------------------------

  /** Asks to hold the document (watching): the room asks the holder to save what it has first. */
  takeOver(): void {
    if (this.watching && this.role !== 'viewer') this.send({ type: 'takeOver' });
  }

  /** In answer to `release`: what we had is saved, and someone else may hold the document. */
  released(): void {
    if (this.holder?.client === this.o.client) this.send({ type: 'released' });
  }

  /** We are alone or someone new is here, and must give the room our document before anyone else can edit. */
  private startHandoff(waits: boolean): void {
    if (this.handoff || this.attached) return;
    const { epoch } = this;
    let end!: () => void;
    const ended = new Promise<void>((resolve) => (end = resolve));
    const handoff = { given: false, end };
    this.handoff = handoff;
    // (A big document, or a slow connection: the room waits longer for one it is told is coming.)
    const telling = setInterval(() => waits && !handoff.given && this.send({ type: 'handing', epoch }), HANDING_MS);
    const give = async (): Promise<void> => {
      const bytes = await this.o.host.serialize();
      await this.o.upload(bytes);
      // Not told once it is over (the connection was lost, say): the room has gone on without it.
      if (this.handoff !== handoff) return;
      handoff.given = true;
      this.send({ type: 'flushed', epoch });
      // Nothing may be edited until the room says it now takes edits (`shared`), or gives up.
      setTimeout(end, this.timing.handoffMs);
    };
    give().catch((error) => {
      console.error('handoff failed', error);
      end();
    });
    const done = ended.then(() => {
      clearInterval(telling);
      if (this.handoff === handoff) this.handoff = null;
    });
    this.o.host.freeze(done);
  }

  /** Our document isn't what the room goes on from: editing goes on here, as alone. */
  private endHandoff(): void {
    const { handoff } = this;
    this.handoff = null;
    handoff?.end();
  }

  /** `shared` arrived: our document is the room's starting point (version 0). */
  private attachAfterHandoff(): void {
    this.attach(0);
    this.send({ type: 'sync', epoch: this.epoch, version: 0 });
    this.endHandoff();
    this.announce();
  }

  /**
   * The others share a document that isn't ours: the room is let go of, as if it could not be reached. The page joins it again, is given
   * the room's document, and puts what was typed here into it.
   */
  private standAside(): void {
    this.lose(true);
    this.socket?.close(1000);
    this.socket = null;
  }

  /** When the room is winding down and everything we sent has been confirmed, say so. */
  private checkQuiet(): void {
    if (!this.settling || !this.attached) return;
    const sync = this.o.host.sync();
    if (sync && (sync.unconfirmed === 0 || this.role === 'viewer')) this.send({ type: 'quiet', epoch: this.epoch, version: sync.version });
  }

  presence(selection: Selection | null): void {
    if (this.attached || this.mode === 'solo') this.send({ type: 'presence', selection });
  }

  pointer(pointer: Pointer | null): void {
    if (this.attached || this.mode === 'solo') this.send({ type: 'pointer', pointer });
  }

  private announce(): void {
    this.o.host.changed(this.state);
  }

  // --- Losing the connection -----------------------------------------------------------

  private reconnected = false;

  private onClose(code: number): void {
    this.socket = null;
    if (this.closedByUs) return;
    // The room goes on without our document, or already has it: it says which once we are back. Meanwhile nothing waits for it.
    this.endHandoff();
    // Refused for good: our view is stale, or we were let go.
    const final = code === ROOM_CLOSE.revoked || code === ROOM_CLOSE.badMessage;
    if (final) return this.giveUp();
    // This session connected again on another socket (the room let this one go as a ghost): nothing to do.
    if (code === ROOM_CLOSE.replaced) return;
    if (this.attempts >= this.timing.reconnectMs.length) return this.alone() ? this.lose() : this.giveUp();
    const delay = this.timing.reconnectMs[this.attempts++]!;
    setTimeout(() => void this.reconnect(), delay);
  }

  private async reconnect(): Promise<void> {
    if (this.closedByUs) return;
    try {
      const wasAttached = this.attached;
      const wasAlone = this.alone();
      const epoch = this.epoch;
      const welcome = await this.open();
      this.attempts = 0;
      this.role = welcome.role;
      this.people = welcome.people;
      this.welcomed(welcome);
      // What we have is only good to continue with if the room is where we left it. (A watched room is never shared: whoever holds
      // its document now, what we have is the document as saved, or our own edits to save.)
      // Our own earlier connection may still be listed (the room had not heard it drop): it is not someone else.
      const others = welcome.people.filter((p) => p.client !== this.o.client).length;
      if (wasAttached ? welcome.mode === 'shared' && welcome.epoch === epoch : welcome.mode === 'solo' && (this.watched || others === 0)) {
        if (wasAttached) {
          this.reconnected = true;
          this.send({ type: 'sync', epoch, version: this.o.host.sync()!.version });
        }
        this.announce();
      } else if (wasAlone) {
        // Alone, someone arrived while we were away: what we have is ours to save, so the room is let go of (as if it could not be
        // reached) rather than the document made read-only. The next save joins it again, handing our document over as usual.
        this.standAside();
      } else this.giveUp();
    } catch {
      this.onClose(0);
    }
  }

  /** Saving the document ourselves, with nobody else's edits to keep in step with (watching, someone else saves it). */
  private alone(): boolean {
    return this.mode === 'solo' && !this.attached && !this.handoff && !this.watching && !this.catchingUp;
  }

  /** Alone, the room only ever said who else is here: without it the document is edited and saved as if it had none. */
  private lose(others = false): void {
    this.closedByUs = true;
    this.endHandoff();
    this.o.host.lost(others);
  }

  /** The room can't be rejoined: keep what is on screen, but stop editing it. */
  private giveUp(): void {
    this.endHandoff();
    this.catchUp?.(false);
    if (this.attached) this.o.host.disconnect();
    this.attached = false;
    this.mode = 'offline';
    this.announce();
  }

  /** Leaves the room: on purpose (1000), or, with `pageGone`, because the page is going away and may be back in a moment. */
  leave(pageGone = false): void {
    this.closedByUs = true;
    this.endHandoff();
    this.catchUp?.(false);
    this.socket?.close(pageGone ? ROOM_CLOSE.pageGone : 1000);
    this.socket = null;
  }
}
