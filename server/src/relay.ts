// The AI relay's Durable Object (docs/ai-relay.md): one per account, by its user id. Its rules are in relayCore.ts; this holds its
// WebSockets (with the hibernation API: the object may be evicted while they stay open, so each keeps its state in its attachment).
// It stores nothing.

import type { RelayServerMessage } from '@golemdocs/ops';
import type { DurableObjectState, Env, WebSocketHandle } from './cf.ts';
import { RelayCore, type RelayPeer, type RelayPeerState } from './relayCore.ts';

declare const WebSocketPair: new () => { 0: WebSocketHandle; 1: WebSocketHandle };

/** The most connections one account's relay takes at once (its computers and its open tabs). */
const MAX_PEERS = 50;

export class Relay {
  private readonly core = new RelayCore();
  private readonly peers = new Map<WebSocketHandle, RelayPeer>();

  constructor(
    private readonly ctx: DurableObjectState,
    _env: Env,
  ) {
    // After being evicted, the sockets that stayed open are still ours.
    for (const socket of ctx.getWebSockets()) this.core.restore(this.peer(socket));
  }

  private peer(socket: WebSocketHandle): RelayPeer {
    let peer = this.peers.get(socket);
    if (!peer) {
      const made: RelayPeer = {
        state: socket.deserializeAttachment() as RelayPeerState,
        send: (message: RelayServerMessage) => {
          try {
            socket.send(JSON.stringify(message));
          } catch {
            // Already closing; its close event will remove it.
          }
        },
        close: (code, reason) => {
          try {
            socket.close(code, reason.slice(0, 100));
          } catch {
            // Already closed.
          }
        },
        persist: () => socket.serializeAttachment(made.state),
      };
      peer = made;
      this.peers.set(socket, peer);
    }
    return peer;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('upgrade') !== 'websocket') return new Response('expected a WebSocket', { status: 426 });
    if (this.peers.size >= MAX_PEERS) return new Response('too many connections', { status: 503 });
    const role = new URL(request.url).searchParams.get('role');
    if (role !== 'host' && role !== 'remote') return new Response('no such role', { status: 400 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    const state: RelayPeerState = role === 'host' ? { role, device: null, name: '', providers: [] } : { role, remote: crypto.randomUUID() };
    server.serializeAttachment(state);
    this.core.add(this.peer(server));
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  async webSocketMessage(socket: WebSocketHandle, data: string | ArrayBuffer): Promise<void> {
    const peer = this.peer(socket);
    if (typeof data !== 'string') return this.core.message(peer, '');
    this.core.message(peer, data);
  }

  async webSocketClose(socket: WebSocketHandle): Promise<void> {
    this.forget(socket);
  }

  async webSocketError(socket: WebSocketHandle): Promise<void> {
    this.forget(socket);
  }

  private forget(socket: WebSocketHandle): void {
    const peer = this.peers.get(socket);
    this.peers.delete(socket);
    if (peer) this.core.disconnect(peer);
  }
}

/** Hands a signed-in session's WebSocket (`request`, its handshake) to its account's relay, as a host or a remote (`role`). */
export function joinRelay(env: Env, request: Request, userId: string, role: string): Promise<Response> | Response {
  if (!env.RELAYS) return new Response('the relay is not configured', { status: 503 });
  if (request.headers.get('upgrade') !== 'websocket') return new Response('expected a WebSocket', { status: 426 });
  return env.RELAYS.get(env.RELAYS.idFromName(userId)).fetch(new Request(`https://relay/?role=${encodeURIComponent(role)}`, { headers: request.headers }));
}
