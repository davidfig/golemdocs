// A connection to the account's AI relay (docs/ai-relay.md), as a host or a remote, that connects again on its own when it drops.

import { RELAY_CLOSE, type RelayClientMessage, type RelayServerMessage } from '@golemdocs/ops';

/** What a connection needs of a WebSocket (a fake one in the tests). */
export interface RelaySocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number): void;
  addEventListener(type: 'open' | 'close', listener: (event: { code?: number }) => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export type RelayConnect = (role: 'host' | 'remote') => RelaySocket;

/** The relay of the signed-in account, at this page's own server. */
export const connectRelay: RelayConnect = (role) =>
  new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/relay?role=${role}`) as unknown as RelaySocket;

const OPEN = 1;
/** How long to wait before each attempt to connect again; the last is used from then on. */
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000];

export interface RelayHandlers {
  /** Connected (again): a host offers its models, a remote waits to hear the hosts. */
  open(): void;
  message(message: RelayServerMessage): void;
  /** The connection dropped; it is tried again unless it was let go for good. */
  closed(): void;
}

export class RelayConnection {
  private socket: RelaySocket | null = null;
  private attempts = 0;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly role: 'host' | 'remote',
    private readonly handlers: RelayHandlers,
    private readonly connect: RelayConnect = connectRelay,
    private readonly retryMs: readonly number[] = RETRY_MS,
  ) {
    this.open();
  }

  get connected(): boolean {
    return this.socket?.readyState === OPEN;
  }

  /** Sends a message; false when not connected (the caller's call fails, or waits for `open`). */
  send(message: RelayClientMessage): boolean {
    if (!this.connected) return false;
    try {
      this.socket!.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  /** Lets go of the relay for good. */
  close(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.socket?.close(1000);
    this.socket = null;
  }

  private open(): void {
    if (this.stopped) return;
    let socket: RelaySocket;
    try {
      socket = this.connect(this.role);
    } catch {
      return this.retry();
    }
    this.socket = socket;
    socket.addEventListener('open', () => {
      this.attempts = 0;
      this.handlers.open();
    });
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return;
      let message: RelayServerMessage;
      try {
        message = JSON.parse(event.data) as RelayServerMessage;
      } catch {
        return;
      }
      this.handlers.message(message);
    });
    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.handlers.closed();
      // Another window of this computer is the host now, or the relay refused what was sent: not tried again.
      if (event.code === RELAY_CLOSE.replaced || event.code === RELAY_CLOSE.badMessage) return void (this.stopped = true);
      this.retry();
    });
  }

  private retry(): void {
    if (this.stopped) return;
    const delay = this.retryMs[Math.min(this.attempts++, this.retryMs.length - 1)]!;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.open();
    }, delay);
  }
}
