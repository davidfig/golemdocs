// This computer lending its models to the account's other sessions through the relay (docs/ai-relay.md): it offers its providers
// (names only), and answers each call through its own shell, as if the chat were its own. Only the calls in `CallRequest` are run:
// nothing a remote sends can set a model up, change one, or reach Ollama's setup.

import type { RelayProvider, RelayServerMessage } from '@golemdocs/ops';
import { LlmError, toBase64, type LlmBridge } from '../../desktop/bridge.ts';
import { RelayConnection, type RelayConnect } from './connection.ts';
import { Joiner, pieces, type CallMessage, type CallRequest } from './protocol.ts';

/** The most calls one remote may have running on this computer at once. */
export const MAX_CALLS = 8;

export interface HostOptions {
  /** This computer's lasting id, and the name its models are shown under. */
  device: string;
  name: string;
  bridge: LlmBridge;
  connect?: RelayConnect;
  retryMs?: readonly number[];
}

export class RelayHost {
  private readonly connection: RelayConnection;
  private readonly joiner = new Joiner();
  /** The calls running, by `<remote> <call>`, each with the id the shell knows it by. */
  private readonly running = new Map<string, string>();
  private name: string;

  constructor(private readonly o: HostOptions) {
    this.name = o.name;
    this.connection = new RelayConnection('host', { open: () => void this.offer(), message: (m) => this.message(m), closed: () => this.stopAll() }, o.connect, o.retryMs);
  }

  /** Offers the models again (they changed in Options › AI, or this computer's name did). */
  async offer(name = this.name): Promise<void> {
    this.name = name;
    let providers: RelayProvider[] = [];
    try {
      providers = (await this.o.bridge.providers()).map((p) => ({ id: p.id, kind: p.kind, label: p.label }));
    } catch {
      // A shell that can't list them offers none.
    }
    this.connection.send({ type: 'offer', device: this.o.device, name: this.name.slice(0, 100), providers });
  }

  /** Stops lending: the calls running end, and the relay is let go. */
  close(): void {
    this.stopAll();
    this.connection.close();
  }

  private message(m: RelayServerMessage): void {
    if (m.type === 'remote-gone') {
      this.joiner.drop((key) => key.startsWith(`${m.remote} `));
      for (const key of [...this.running.keys()]) if (key.startsWith(`${m.remote} `)) this.cancel(key);
      return;
    }
    if (m.type !== 'from-remote') return;
    const key = `${m.remote} ${m.call}`;
    let call: CallMessage | null;
    try {
      call = this.joiner.add(key, m.data, m.last);
    } catch {
      return this.answer(m.remote, m.call, { kind: 'fail', status: 0, message: 'bad call' });
    }
    if (!call) return;
    if (call.kind === 'cancel') return this.cancel(key);
    if (call.kind !== 'call') return;
    if (this.running.has(key)) return;
    const mine = [...this.running.keys()].filter((k) => k.startsWith(`${m.remote} `)).length;
    if (mine >= MAX_CALLS) return this.answer(m.remote, m.call, { kind: 'fail', status: 0, message: 'This computer is busy with other requests from this device.' });
    void this.run(m.remote, m.call, key, call.request);
  }

  private async run(remote: string, call: string, key: string, request: CallRequest): Promise<void> {
    const id = `relay-${crypto.randomUUID()}`;
    this.running.set(key, id);
    const { bridge } = this.o;
    try {
      let value: unknown;
      if (request?.op === 'models' && typeof request.provider === 'string') value = await bridge.models(request.provider);
      else if (request?.op === 'stream' && typeof request.provider === 'string' && typeof request.body === 'string') {
        value = await bridge.stream(request.provider, request.body, id, (text) => this.answer(remote, call, { kind: 'line', text }));
      } else if (request?.op === 'fetch' && typeof request.url === 'string') {
        const page = await bridge.fetch(request.url, id);
        value = { status: page.status, url: page.url, contentType: page.contentType, body: toBase64(page.bytes), truncated: page.truncated };
      } else throw new LlmError(0, 'not a call this computer answers');
      if (this.running.get(key) === id) this.answer(remote, call, { kind: 'done', value });
    } catch (error) {
      if (this.running.get(key) === id) this.answer(remote, call, { kind: 'fail', status: error instanceof LlmError ? error.status : 0, message: error instanceof LlmError ? error.body : String((error as Error)?.message ?? error) });
    } finally {
      if (this.running.get(key) === id) this.running.delete(key);
    }
  }

  private cancel(key: string): void {
    const id = this.running.get(key);
    if (!id) return;
    this.running.delete(key);
    void this.o.bridge.cancel(id).catch(() => undefined);
  }

  private stopAll(): void {
    for (const key of [...this.running.keys()]) this.cancel(key);
  }

  private answer(remote: string, call: string, message: CallMessage): void {
    for (const piece of pieces(message)) this.connection.send({ type: 'to-remote', remote, call, ...piece });
  }
}
