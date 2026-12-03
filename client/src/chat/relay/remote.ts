// The chat's way to a model in a browser (docs/ai-relay.md): an `LlmBridge` whose calls go through the account's relay to one of the
// person's computers that lends its models. The chat uses it as it uses the shell's; only setting models up is not here (that is done
// on the computer).

import type { RelayHost, RelayServerMessage } from '@golemdocs/ops';
import { t } from '../../i18n/index.ts';
import { fromBase64, LlmError, type LlmBridge, type LlmProvider, type WebPage } from '../../desktop/bridge.ts';
import { RelayConnection, type RelayConnect } from './connection.ts';
import { Joiner, pieces, type CallMessage, type CallRequest } from './protocol.ts';

/** How long `providers` waits to hear from the relay before saying there are none. */
const FIRST_WORD_MS = 5000;

interface Pending {
  device: string;
  line?: (text: string) => void;
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

/** A remote provider's id: the host's device, then its own id. */
const SEP = ':';
const split = (provider: string): { device: string; id: string } => {
  const at = provider.indexOf(SEP);
  return at < 0 ? { device: '', id: provider } : { device: provider.slice(0, at), id: provider.slice(at + 1) };
};

export interface RemoteOptions {
  connect?: RelayConnect;
  retryMs?: readonly number[];
  /** Hears when the computers lending their models change (the chat reads its models again). */
  changed?: () => void;
  /** This computer's own device id, when it may lend its models too: it never lists itself (its models are its own already). */
  exclude?: string;
}

export class RelayRemote implements LlmBridge {
  /** A remote never sets models up: Options › AI is the computer's. */
  readonly remote = true;
  private hostList: RelayHost[] = [];
  private heard = false;
  private readonly waiting = new Set<() => void>();
  private readonly pending = new Map<string, Pending>();
  private readonly joiner = new Joiner();
  private readonly connection: RelayConnection;

  constructor(private readonly o: RemoteOptions = {}) {
    this.connection = new RelayConnection('remote', { open: () => undefined, message: (m) => this.message(m), closed: () => this.lost() }, o.connect, o.retryMs);
  }

  /** The computers lending their models now. */
  get hosts(): readonly RelayHost[] {
    return this.hostList;
  }

  /** The models of the computers lending them, waiting up to `waitMs` to first hear from the relay. */
  async providers(waitMs = FIRST_WORD_MS): Promise<LlmProvider[]> {
    if (!this.heard) await new Promise<void>((resolve) => {
      const done = () => {
        this.waiting.delete(done);
        resolve();
      };
      this.waiting.add(done);
      setTimeout(done, waitMs);
    });
    return this.hostList.flatMap((host) =>
      host.providers.map((p) => ({ id: host.device + SEP + p.id, kind: p.kind, label: t('chat.relay.onComputer', { model: p.label, computer: host.name }), baseUrl: '', hasKey: false })),
    );
  }

  save(): Promise<LlmProvider> {
    return Promise.reject(new LlmError(0, t('chat.relay.setUpOnComputer')));
  }

  remove(): Promise<void> {
    return Promise.reject(new LlmError(0, t('chat.relay.setUpOnComputer')));
  }

  models(provider: string): Promise<unknown> {
    const { device, id } = split(provider);
    return this.call(device, crypto.randomUUID(), { op: 'models', provider: id });
  }

  async stream(provider: string, body: string, id: string, line: (text: string) => void): Promise<number> {
    const { device, id: own } = split(provider);
    return (await this.call(device, id, { op: 'stream', provider: own, body }, line)) as number;
  }

  async cancel(id: string): Promise<void> {
    const call = this.pending.get(id);
    if (!call) return;
    this.pending.delete(id);
    this.sendTo(call.device, id, { kind: 'cancel' });
    call.reject(new LlmError(0, 'cancelled'));
  }

  async fetch(url: string, id: string): Promise<WebPage> {
    // Any computer lending its models fetches for the chat: the first one there.
    const device = this.hostList[0]?.device ?? '';
    const page = (await this.call(device, id, { op: 'fetch', url })) as { status: number; url: string; contentType: string; body: string; truncated: boolean };
    return { status: page.status, url: page.url, contentType: page.contentType, bytes: fromBase64(page.body), truncated: page.truncated };
  }

  readonly ollama = {
    status: async () => ({ installed: false, version: null, memory: 0 }),
    call: () => Promise.reject(new LlmError(0, t('chat.relay.setUpOnComputer'))),
    pull: () => Promise.reject(new LlmError(0, t('chat.relay.setUpOnComputer'))),
    openDownload: () => Promise.reject(new LlmError(0, t('chat.relay.setUpOnComputer'))),
  } as unknown as LlmBridge['ollama'];

  /** Lets go of the relay (signed out, or AI turned off). */
  close(): void {
    this.connection.close();
    this.lost();
  }

  private call(device: string, id: string, request: CallRequest, line?: (text: string) => void): Promise<unknown> {
    if (!this.hostList.some((h) => h.device === device)) return Promise.reject(new LlmError(0, t('chat.relay.computerGone')));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { device, line, resolve, reject });
      if (!this.sendTo(device, id, { kind: 'call', request })) {
        this.pending.delete(id);
        reject(new LlmError(0, t('chat.relay.computerGone')));
      }
    });
  }

  private sendTo(device: string, call: string, message: CallMessage): boolean {
    for (const piece of pieces(message)) if (!this.connection.send({ type: 'to-host', device, call, ...piece })) return false;
    return true;
  }

  private message(m: RelayServerMessage): void {
    if (m.type === 'hosts') {
      const before = JSON.stringify(this.hostList);
      this.hostList = m.hosts.filter((h) => h.device !== this.o.exclude);
      this.heard = true;
      for (const done of [...this.waiting]) done();
      // A call to a computer that went ends now rather than waiting for an answer that won't come.
      for (const [id, call] of [...this.pending]) {
        if (this.hostList.some((h) => h.device === call.device)) continue;
        this.pending.delete(id);
        call.reject(new LlmError(0, t('chat.relay.computerGone')));
      }
      if (JSON.stringify(this.hostList) !== before) this.o.changed?.();
      return;
    }
    if (m.type !== 'from-host') return;
    const call = this.pending.get(m.call);
    if (!call || call.device !== m.device) return;
    let message: CallMessage | null;
    try {
      message = this.joiner.add(m.call, m.data, m.last);
    } catch {
      this.pending.delete(m.call);
      return call.reject(new LlmError(0, 'bad answer'));
    }
    if (!message) return;
    if (message.kind === 'line') return call.line?.(message.text);
    this.pending.delete(m.call);
    if (message.kind === 'done') call.resolve(message.value);
    else if (message.kind === 'fail') call.reject(new LlmError(message.status, message.message));
  }

  /** The relay dropped: every call ends (the chat says so, and the person can try again once it is back). */
  private lost(): void {
    for (const [id, call] of [...this.pending]) {
      this.pending.delete(id);
      call.reject(new LlmError(0, t('chat.relay.computerGone')));
    }
    this.joiner.drop(() => true);
  }
}
