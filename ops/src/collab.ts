// SPDX-License-Identifier: MIT
// Collaboration: a central, ordered log of transactions, with clients editing optimistically.
//
// The server holds the log and a version (its length). A client applies its own edits at
// once and submits them with the version they were made against; the server accepts a
// submission only if that version is still current, appends it, and broadcasts it to every
// client (the submitter's copy is its acknowledgment). A client whose submission lost the race
// gets the other transactions first: it undoes its pending edits, applies the remote ones,
// reapplies its own mapped through them (rebasing), and submits again.
//
// The server never needs to understand operations. Every client ends up applying the same
// log to the same starting document, and application is deterministic, so they converge.

import type { Paragraph } from '@golemdocs/docx';
import type { Engine, Exact, Step } from './engine.ts';
import { Mapping, mapOperation } from './mapping.ts';
import type { Operation, Transaction } from './types.ts';

/** Client to server. */
export type ClientMessage = {
  type: 'submit';
  /** Server version the transactions apply to. */
  version: number;
  transactions: Transaction[];
};

/** Server to clients: transactions appended to the log, the first becoming `version` + 1. */
export type ServerMessage = {
  type: 'transactions';
  version: number;
  transactions: Transaction[];
};

/** What receiving remote transactions did to the local document. */
export interface RemoteChange {
  /** Maps from the local document before to after (undo pending, remote, pending rebased). */
  mapping: Mapping;
  /** Maps [remoteFrom, remoteTo) of `mapping` are the remote transactions themselves. */
  remoteFrom: number;
  remoteTo: number;
  changed: Set<Paragraph>;
  structural: boolean;
  /** Styles or list definitions changed. */
  styles: boolean;
  /** Some of the pending transactions are external ones: the undo history has moved through those already, so it is at the document as it was. */
  external: boolean;
  /** New inverses of pending transactions (for undo history). */
  rebased: { tx: string; inverse: Operation[] }[];
}

interface Pending {
  tx: Transaction;
  /** What takes back each operation, as applied: exactly, or everyone's documents would come apart from here on. */
  inverses: Exact[][];
  /** Replaces something: rebased, if there is nothing left to remove, the rest doesn't go in either (see `commit`). */
  swap: boolean;
  /** Not in the undo history: what undoes the edits before it moves through it (see `receive`). */
  external: boolean;
}

/** What a transaction is, for CollabClient.commit. */
export interface CommitOptions {
  /**
   * Its first `delete` or `removeBlocks` removes what the rest replace. Two clients that make the same replacement at the same moment
   * then leave one: whoever's comes second finds nothing to remove, and puts nothing in.
   */
  swap?: boolean;
  /** Undo doesn't take it back (Replica.external). */
  external?: boolean;
}

/** Which operation of a swap removes what it replaces (-1: not a swap). */
const removalIn = (p: Pending): number => (p.swap ? p.tx.ops.findIndex((op) => op.type === 'delete' || op.type === 'removeBlocks') : -1);

export class CollabClient {
  private pending: Pending[] = [];
  /** How many pending transactions (from the front) are submitted and unanswered. */
  private inflight = 0;

  constructor(
    private readonly engine: Engine,
    private readonly send: (message: ClientMessage) => void,
    /** Server version the local document is at. */
    public version: number,
    /** See History.bound. */
    private readonly bound: () => ReadonlySet<string> = () => new Set(),
  ) {}

  /** Transactions not yet in the server's log. */
  get unconfirmed(): number {
    return this.pending.length;
  }

  /** The unconfirmed transactions, as they'd be submitted (for inspection and tests). */
  get pendingTransactions(): readonly Transaction[] {
    return this.pending.map((p) => p.tx);
  }

  /** A local transaction, already applied. */
  commit(tx: Transaction, steps: Step[], { swap = false, external = false }: CommitOptions = {}): void {
    this.pending.push({ tx, inverses: steps.map((s) => s.restore ?? s.inverse), swap, external });
    this.flush();
  }

  /**
   * After reconnecting (and catching up): what was in flight may never have arrived, so send it
   * again. The server skips transactions it already has.
   */
  resubmit(): void {
    this.inflight = 0;
    this.flush();
  }

  /** Submits pending transactions if none are awaiting an answer. */
  flush(): void {
    if (this.inflight > 0 || this.pending.length === 0) return;
    this.inflight = this.pending.length;
    this.send({ type: 'submit', version: this.version, transactions: this.pending.map((p) => p.tx) });
  }

  /** Handles a server message; returns what changed locally, if anything did. */
  receive(message: ServerMessage): RemoteChange | null {
    let txs = message.transactions;
    if (message.version > this.version) throw new Error(`missed transactions ${this.version + 1}..${message.version}`);
    if (message.version < this.version) txs = txs.slice(this.version - message.version);

    // Our own, accepted.
    let i = 0;
    while (i < txs.length && this.inflight > 0 && txs[i].id === this.pending[0].tx.id) {
      this.pending.shift();
      this.inflight--;
      this.version++;
      i++;
    }
    const remote = txs.slice(i);
    if (remote.length === 0) {
      this.flush();
      return null;
    }
    // Someone else's came first, so what we had in flight was rejected: rebase and resubmit.
    this.inflight = 0;

    const engine = this.engine;
    const mapping = new Mapping();
    const changed = new Set<Paragraph>();
    let structural = false;
    let styles = false;
    const note = (applied: ReturnType<Engine['apply']>) => {
      for (const p of applied.changed) changed.add(p);
      structural ||= applied.structural;
      styles ||= applied.styles;
      mapping.appendAll(applied.maps);
    };

    // 1. Undo pending operations, last first.
    const steps = this.pending.flatMap((p) => {
      const removal = removalIn(p);
      return p.tx.ops.map((op, k) => ({ op, inverse: p.inverses[k], replaced: removal > 0 && k === removal }));
    });
    const inverseAt: number[] = new Array(steps.length);
    const inverseMaps: number[] = new Array(steps.length);
    for (let s = steps.length - 1; s >= 0; s--) {
      inverseAt[s] = mapping.length;
      const applied = engine.apply(steps[s].inverse);
      inverseMaps[s] = applied.maps.length;
      // (What was replaced is back. What took its place is behind it, so a position right here was before it, and stays there.)
      if (steps[s].replaced) applied.maps = applied.maps.map((m) => (m.kind === 'insert' ? { ...m, behind: true } : m));
      note(applied);
    }

    // 2. The remote transactions, in log order.
    const remoteFrom = mapping.length;
    for (const tx of remote) {
      note(engine.apply(tx.ops));
      this.version++;
    }
    const remoteTo = mapping.length;

    // 3. Pending operations again, each mapped through everything since it was first applied.
    let s = 0;
    const bound = this.bound();
    const rebased: RemoteChange['rebased'] = [];
    const redone: { from: number; to: number }[] = [];
    this.pending = this.pending.map((p) => {
      const began = mapping.length;
      const ops: Operation[] = [];
      const inverses: Exact[][] = [];
      const forHistory: Operation[][] = [];
      const removal = removalIn(p);
      // What goes in before the removal goes right behind what is removed, wherever that is now.
      const removed = removal > 0 ? mapOperation(p.tx.ops[removal], mapping, inverseAt[s + removal - 1])[0] : undefined;
      let gone = removal > 0 && !removed;
      for (const [k, op] of p.tx.ops.entries()) {
        if (gone) {
          s++;
          continue;
        }
        const from = s === 0 ? remoteFrom : inverseAt[s - 1];
        const mapped = k < removal && op.type === 'insertContent' && removed?.type === 'delete' ? [{ ...op, paragraph: removed.paragraph, offset: removed.to }] : mapOperation(op, mapping, from, mapping.length, bound);
        const applied = engine.apply(mapped);
        // Positions inside this operation's own content survive the round trip.
        if (mapped.length === 1 && inverseMaps[s] === 1 && applied.maps.length === 1) {
          const back = mapping.maps[inverseAt[s]];
          // (One that does nothing now put nothing back. Its paragraphs may be there all the same, by another's edit, or this one's before it.)
          if (applied.inverse.length) mapping.mirror(inverseAt[s], mapping.length);
          else if (back.kind === 'remove') mapping.mirror(inverseAt[s], mapping.length, new Set(back.ids.filter((id) => !engine.index.paragraph(id))));
        }
        note(applied);
        ops.push(...mapped);
        inverses.push(...applied.steps.map((step) => step.restore ?? step.inverse));
        forHistory.push(...applied.steps.map((step) => step.inverse));
        if (k === removal && applied.inverse.length === 0) gone = true;
        s++;
      }
      const inverse: Operation[] = [];
      for (let k = forHistory.length - 1; k >= 0; k--) inverse.push(...forHistory[k]);
      rebased.push({ tx: p.tx.id, inverse });
      redone.push({ from: began, to: mapping.length });
      return { ...p, tx: { ...p.tx, ops: gone ? [] : ops }, inverses: gone ? [] : inverses };
    });
    // Undo comes to an edit with the later ones taken back, but not the external ones: what undoes it moves through those.
    for (const [k, p] of this.pending.entries()) {
      if (!p.external) continue;
      const { from, to } = redone[k];
      if (to > from) for (const r of rebased.slice(0, k)) r.inverse = r.inverse.flatMap((op) => mapOperation(op, mapping, from, to, bound));
    }

    this.flush();
    return { mapping, remoteFrom, remoteTo, changed, structural, styles, rebased, external: this.pending.some((p) => p.external) };
  }
}

/** Where a client stands when it joins. */
export interface Welcome {
  version: number;
  /** The whole log (a real server would send a snapshot plus the log since it). */
  transactions: Transaction[];
}

/**
 * The server side, in memory: the reference for a networked server (which adds transport,
 * persistence and snapshots, and can apply the log with Engine to keep a current document).
 */
export class CollabServer {
  readonly log: Transaction[] = [];
  private readonly ids = new Set<string>();
  private readonly clients = new Set<(message: ServerMessage) => void>();

  get version(): number {
    return this.log.length;
  }

  connect(send: (message: ServerMessage) => void): { welcome: Welcome; submit: (message: ClientMessage) => boolean; disconnect: () => void } {
    this.clients.add(send);
    return {
      welcome: { version: 0, transactions: [...this.log] },
      submit: (message) => this.submit(message),
      disconnect: () => this.clients.delete(send),
    };
  }

  /** Appends a submission if it was made against the current version. */
  submit(message: ClientMessage): boolean {
    if (message.version !== this.version) return false;
    // A resubmission of something already in the log (after a reconnect) isn't applied twice.
    const fresh = message.transactions.filter((tx) => !this.ids.has(tx.id));
    if (fresh.length === 0) return true;
    const version = this.version;
    for (const tx of fresh) {
      this.log.push(tx);
      this.ids.add(tx.id);
    }
    const broadcast: ServerMessage = { type: 'transactions', version, transactions: fresh };
    for (const client of this.clients) client(broadcast);
    return true;
  }
}
