// The AI relay's rules (docs/ai-relay.md), apart from the Durable Object that runs them (relay.ts) so they can be tested alone.
// One relay per account: its hosts (computers lending their models) and its remotes (sessions using them). It keeps the list of
// hosts and passes envelopes between a remote and a host; it never reads what is in them.

import { MAX_RELAY_MESSAGE_CHARS, MAX_RELAY_PROVIDERS, RELAY_CLOSE, type RelayClientMessage, type RelayHost, type RelayProvider, type RelayServerMessage } from '@golemdocs/ops';

/** What the relay keeps of a connection (in its socket's attachment, so it outlasts the object being evicted). */
export type RelayPeerState = { role: 'remote'; remote: string } | { role: 'host'; device: string | null; name: string; providers: RelayProvider[] };

export interface RelayPeer {
  state: RelayPeerState;
  send(message: RelayServerMessage): void;
  close(code: number, reason: string): void;
  /** Keeps `state` with the connection. */
  persist(): void;
}

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const KINDS = new Set(['anthropic', 'openai']);
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;

/** The providers in an offer, or null when it isn't one. */
function providersOf(value: unknown): RelayProvider[] | null {
  if (!Array.isArray(value) || value.length > MAX_RELAY_PROVIDERS) return null;
  const out: RelayProvider[] = [];
  for (const p of value as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object' || !text(p.id, 100) || !p.id || !KINDS.has(p.kind as string) || !text(p.label, 100)) return null;
    out.push({ id: p.id, kind: p.kind as RelayProvider['kind'], label: p.label });
  }
  return out;
}

export class RelayCore {
  private readonly peers = new Set<RelayPeer>();

  /** A new connection, as a host or a remote. A remote is told the hosts there are. */
  add(peer: RelayPeer): void {
    this.peers.add(peer);
    if (peer.state.role === 'remote') peer.send({ type: 'hosts', hosts: this.hosts() });
  }

  /**
   * A connection that was already open, taken back after the object was evicted: nobody is told (they were told when it came), since
   * telling a remote the hosts before every host is back would make it think one went.
   */
  restore(peer: RelayPeer): void {
    this.peers.add(peer);
  }

  /** The hosts that have said who they are. */
  hosts(): RelayHost[] {
    const out: RelayHost[] = [];
    for (const peer of this.peers) {
      const s = peer.state;
      if (s.role === 'host' && s.device) out.push({ device: s.device, name: s.name, providers: s.providers });
    }
    return out;
  }

  /** A message from a connection. Anything it can't send (or doesn't understand) closes it. */
  message(peer: RelayPeer, data: string): void {
    if (data.length > MAX_RELAY_MESSAGE_CHARS) return this.refuse(peer, 'message too long');
    let message: RelayClientMessage;
    try {
      message = JSON.parse(data) as RelayClientMessage;
    } catch {
      return this.refuse(peer, 'bad message');
    }
    const s = peer.state;
    if (message?.type === 'offer' && s.role === 'host') {
      const providers = providersOf(message.providers);
      if (!text(message.device, 100) || !ID.test(message.device) || !text(message.name, 100) || !providers) return this.refuse(peer, 'bad offer');
      // The same computer again (a reload, a second window): the earlier connection is let go.
      for (const other of this.peers) {
        if (other !== peer && other.state.role === 'host' && other.state.device === message.device) {
          this.peers.delete(other);
          other.close(RELAY_CLOSE.replaced, 'replaced');
        }
      }
      peer.state = { role: 'host', device: message.device, name: message.name, providers };
      peer.persist();
      return this.tellRemotes();
    }
    if (message?.type === 'to-host' && s.role === 'remote') {
      if (!this.envelope(message)) return this.refuse(peer, 'bad message');
      const host = this.host(message.device);
      // A host that just went: the remote hears of it in `hosts`, and fails the call itself.
      host?.send({ type: 'from-remote', remote: s.remote, call: message.call, data: message.data, last: message.last });
      return;
    }
    if (message?.type === 'to-remote' && s.role === 'host' && s.device) {
      if (!this.envelope(message) || !text(message.remote, 100)) return this.refuse(peer, 'bad message');
      this.remote(message.remote)?.send({ type: 'from-host', device: s.device, call: message.call, data: message.data, last: message.last });
      return;
    }
    this.refuse(peer, 'bad message');
  }

  /** A connection ended: a host's remotes are told it went, a remote's hosts that its calls end. */
  disconnect(peer: RelayPeer): void {
    if (!this.peers.delete(peer)) return;
    const s = peer.state;
    if (s.role === 'host' && s.device) this.tellRemotes();
    if (s.role === 'remote') for (const other of this.peers) if (other.state.role === 'host' && other.state.device) other.send({ type: 'remote-gone', remote: s.remote });
  }

  private envelope(m: { call: unknown; data: unknown; last: unknown }): boolean {
    return text(m.call, 100) && ID.test(m.call) && typeof m.data === 'string' && typeof m.last === 'boolean';
  }

  private host(device: unknown): RelayPeer | undefined {
    for (const peer of this.peers) if (peer.state.role === 'host' && peer.state.device === device) return peer;
    return undefined;
  }

  private remote(remote: string): RelayPeer | undefined {
    for (const peer of this.peers) if (peer.state.role === 'remote' && peer.state.remote === remote) return peer;
    return undefined;
  }

  private tellRemotes(): void {
    const hosts = this.hosts();
    for (const peer of this.peers) if (peer.state.role === 'remote') peer.send({ type: 'hosts', hosts });
  }

  /** Closes a connection that sent what it may not; what it was to the others (a host's models, a remote's calls) ends with it. */
  private refuse(peer: RelayPeer, reason: string): void {
    peer.close(RELAY_CLOSE.badMessage, reason);
    this.disconnect(peer);
  }
}
