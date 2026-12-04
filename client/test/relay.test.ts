// The AI relay from the page's side (chat/relay/, docs/ai-relay.md): a computer lending its models (RelayHost) and a browser using
// them (RelayRemote), connected through the relay's own rules (server/src/relayCore.ts) over fake sockets.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PIECE_CHARS, type RelayServerMessage } from '@golemdocs/ops';
import { RelayCore, type RelayPeer } from '../../server/src/relayCore.ts';
import { LlmError, type LlmBridge, type LlmProvider, type WebPage } from '../src/desktop/bridge.ts';
import { MAX_CALLS, RelayHost } from '../src/chat/relay/host.ts';
import { RelayRemote } from '../src/chat/relay/remote.ts';
import { withRelay } from '../src/chat/relay/combined.ts';
import { Joiner, pieces, type CallMessage } from '../src/chat/relay/protocol.ts';
import type { RelayConnect, RelaySocket } from '../src/chat/relay/connection.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** One account's relay, and sockets to it that deliver as a real one does (later, not at once). */
function relay() {
  const core = new RelayCore();
  let remotes = 0;
  const sockets: FakeSocket[] = [];
  class FakeSocket implements RelaySocket {
    readyState = 0;
    readonly peer: RelayPeer;
    private readonly listeners: Record<string, ((event: never) => void)[]> = {};
    constructor(role: 'host' | 'remote') {
      this.peer = {
        state: role === 'host' ? { role, device: null, name: '', providers: [] } : { role, remote: `r${++remotes}` },
        send: (m: RelayServerMessage) => void setTimeout(() => this.emit('message', { data: JSON.stringify(m) })),
        close: (code: number) => this.drop(code),
        persist: () => {},
      };
      setTimeout(() => {
        this.readyState = 1;
        core.add(this.peer);
        this.emit('open', {});
      });
    }
    addEventListener(type: string, listener: (event: never) => void): void {
      (this.listeners[type] ??= []).push(listener);
    }
    send(data: string): void {
      core.message(this.peer, data);
    }
    close(): void {
      this.drop(1000);
    }
    drop(code: number): void {
      if (this.readyState === 3) return;
      this.readyState = 3;
      core.disconnect(this.peer);
      setTimeout(() => this.emit('close', { code }));
    }
    private emit(type: string, event: unknown): void {
      if (type !== 'close' && this.readyState === 3) return;
      for (const listener of this.listeners[type] ?? []) listener(event as never);
    }
  }
  const connect: RelayConnect = (role) => {
    const socket = new FakeSocket(role);
    sockets.push(socket);
    return socket;
  };
  return { core, connect, sockets };
}

const JAN: LlmProvider = { id: 'p1', kind: 'openai', label: 'Jan', baseUrl: 'http://localhost:1337/v1', hasKey: true };

/** A shell's way to the models, recording what it was asked. */
function shell(overrides: Partial<LlmBridge> = {}) {
  const calls: { stream: string[]; cancelled: string[] } = { stream: [], cancelled: [] };
  const bridge: LlmBridge = {
    providers: async () => [JAN],
    save: () => Promise.reject(new Error('no')),
    remove: () => Promise.reject(new Error('no')),
    models: async (provider) => ({ data: [{ id: `${provider}-model` }] }),
    stream: async (_provider, body, _id, line) => {
      calls.stream.push(body);
      line('data: one');
      line('data: two');
      return 200;
    },
    cancel: async (id) => void calls.cancelled.push(id),
    fetch: async (url): Promise<WebPage> => ({ status: 200, url, contentType: 'text/plain', bytes: new Uint8Array([0, 1, 254, 255]), truncated: false }),
    ollama: null as unknown as LlmBridge['ollama'],
    ...overrides,
  };
  return { bridge, calls };
}

async function pair(bridge: LlmBridge) {
  const net = relay();
  const host = new RelayHost({ device: 'mac', name: 'Studio Mac', bridge, connect: net.connect, retryMs: [5] });
  let changes = 0;
  const remote = new RelayRemote({ connect: net.connect, retryMs: [5], changed: () => changes++ });
  await tick();
  await tick();
  return { net, host, remote, changes: () => changes };
}

test('pieces cut a long message, and the joiner puts each call back together even when calls interleave', () => {
  const long: CallMessage = { kind: 'line', text: 'x'.repeat(25) };
  const a = pieces(long, 10);
  assert.ok(a.length > 2);
  assert.deepEqual(a.map((p) => p.last), [...a.slice(1).map(() => false), true]);
  const b = pieces({ kind: 'cancel' }, 10);
  const joiner = new Joiner();
  assert.equal(joiner.add('a', a[0]!.data, false), null);
  for (const p of b.slice(0, -1)) assert.equal(joiner.add('b', p.data, false), null);
  assert.deepEqual(joiner.add('b', b.at(-1)!.data, true), { kind: 'cancel' });
  for (const p of a.slice(1, -1)) joiner.add('a', p.data, false);
  assert.deepEqual(joiner.add('a', a.at(-1)!.data, true), long);
  assert.throws(() => joiner.add('c', 'not json', true));
});

test('a browser sees the models a computer lends, by name only, and chats with one', async () => {
  const { bridge, calls } = shell();
  const { remote, host, changes } = await pair(bridge);
  const providers = await remote.providers();
  assert.deepEqual(providers, [{ id: 'mac:p1', kind: 'openai', label: 'Jan on Studio Mac', baseUrl: '', hasKey: false }]);
  assert.equal(changes(), 1);
  assert.deepEqual(await remote.models('mac:p1'), { data: [{ id: 'p1-model' }] });

  // A body longer than one envelope arrives whole.
  const body = JSON.stringify({ messages: [{ role: 'user', content: 'é'.repeat(PIECE_CHARS + 10) }] });
  const lines: string[] = [];
  assert.equal(await remote.stream('mac:p1', body, 'call-1', (line) => lines.push(line)), 200);
  assert.deepEqual(lines, ['data: one', 'data: two']);
  assert.deepEqual(calls.stream, [body]);

  const page = await remote.fetch('https://example.com/', 'fetch-1');
  assert.deepEqual([...page.bytes], [0, 1, 254, 255]);
  assert.equal(page.url, 'https://example.com/');
  host.close();
  remote.close();
});

test('a model’s failure reaches the browser with its status; nothing can set a model up from there', async () => {
  const { bridge } = shell({ stream: () => Promise.reject(new LlmError(401, 'bad key')) });
  const { remote, host } = await pair(bridge);
  await remote.providers();
  await assert.rejects(remote.stream('mac:p1', '{}', 'c', () => {}), (error: unknown) => error instanceof LlmError && error.status === 401 && error.body === 'bad key');
  await assert.rejects(remote.save());
  await assert.rejects(remote.remove());
  assert.equal((await remote.ollama.status()).installed, false);
  host.close();
  remote.close();
});

test('a call the host doesn’t answer (anything but models, stream and fetch) fails there', async () => {
  const { bridge } = shell();
  const net = relay();
  const host = new RelayHost({ device: 'mac', name: 'Mac', bridge, connect: net.connect });
  const raw = net.connect('remote');
  const inbox: RelayServerMessage[] = [];
  raw.addEventListener('message', (event) => void inbox.push(JSON.parse(event.data as string)));
  await tick();
  await tick();
  for (const piece of pieces({ kind: 'call', request: { op: 'save', provider: 'p1' } as never })) raw.send(JSON.stringify({ type: 'to-host', device: 'mac', call: 'x', ...piece }));
  await tick();
  await tick();
  const answer = inbox.find((m) => m.type === 'from-host');
  assert.ok(answer && answer.type === 'from-host');
  assert.equal((JSON.parse(answer.data) as CallMessage).kind, 'fail');
  host.close();
  raw.close();
});

test('stopping a reply in the browser stops it on the computer', async () => {
  let release = () => {};
  const { bridge, calls } = shell({ stream: (_p, _b, _id, line) => (line('data: start'), new Promise<number>((resolve) => (release = () => resolve(200)))) });
  const { remote, host } = await pair(bridge);
  await remote.providers();
  const lines: string[] = [];
  const reply = remote.stream('mac:p1', '{}', 'c1', (line) => lines.push(line));
  await tick();
  await tick();
  assert.deepEqual(lines, ['data: start']);
  await remote.cancel('c1');
  await assert.rejects(reply, LlmError);
  await tick();
  assert.equal(calls.cancelled.length, 1);
  assert.match(calls.cancelled[0]!, /^relay-/);
  release();
  host.close();
  remote.close();
});

test('when the computer goes, its calls end at once and its models are gone', async () => {
  const { bridge } = shell({ stream: () => new Promise<number>(() => {}) });
  const { remote, host, changes } = await pair(bridge);
  await remote.providers();
  const reply = remote.stream('mac:p1', '{}', 'c1', () => {});
  await tick();
  host.close();
  await assert.rejects(reply, (error: unknown) => error instanceof LlmError && /can’t be reached/.test(error.body));
  await tick();
  assert.deepEqual(await remote.providers(), []);
  assert.equal(changes(), 2);
  await assert.rejects(remote.models('mac:p1'), LlmError);
  remote.close();
});

test(`one browser may run at most ${MAX_CALLS} calls at once on a computer`, async () => {
  const { bridge } = shell({ stream: () => new Promise<number>(() => {}) });
  const { remote, host } = await pair(bridge);
  await remote.providers();
  const running = Array.from({ length: MAX_CALLS }, (_, i) => remote.stream('mac:p1', '{}', `c${i}`, () => {}));
  for (const call of running) call.catch(() => {});
  await tick();
  await assert.rejects(remote.stream('mac:p1', '{}', 'one-more', () => {}), /busy/);
  host.close();
  remote.close();
});

test('the computer offers its models again when they change, and the browser hears of it', async () => {
  let providers = [JAN];
  const { bridge } = shell({ providers: async () => providers });
  const { remote, host, changes } = await pair(bridge);
  await remote.providers();
  providers = [JAN, { ...JAN, id: 'p2', kind: 'anthropic', label: 'Claude' }];
  await host.offer('Office Mac');
  await tick();
  assert.deepEqual((await remote.providers()).map((p) => p.label), ['Jan on Office Mac', 'Claude on Office Mac']);
  assert.equal(changes(), 2);
  host.close();
  remote.close();
});

test('the desktop app lists its own models, then the other computers’, never itself, and sends each call its own way', async () => {
  const lender = shell();
  const net = relay();
  const office = new RelayHost({ device: 'mac', name: 'Studio Mac', bridge: lender.bridge, connect: net.connect, retryMs: [5] });
  // This computer lends its models too; its own remote leaves them out.
  const local = shell({ providers: async () => [{ ...JAN, id: 'p9', label: 'Ollama' }] });
  const self = new RelayHost({ device: 'laptop', name: 'Laptop', bridge: local.bridge, connect: net.connect, retryMs: [5] });
  const remote = new RelayRemote({ connect: net.connect, retryMs: [5], exclude: 'laptop' });
  const both = withRelay(local.bridge, remote);
  await tick();
  await tick();
  assert.deepEqual((await both.providers()).map((p) => [p.id, p.label]), [['p9', 'Ollama'], ['mac:p1', 'Jan on Studio Mac']]);

  assert.equal(await both.stream('p9', 'here', 'a', () => {}), 200);
  assert.equal(await both.stream('mac:p1', 'there', 'b', () => {}), 200);
  assert.deepEqual(local.calls.stream, ['here']);
  assert.deepEqual(lender.calls.stream, ['there']);
  assert.deepEqual(await both.models('mac:p1'), { data: [{ id: 'p1-model' }] });
  assert.deepEqual(await both.models('p9'), { data: [{ id: 'p9-model' }] });
  await assert.rejects(both.remove('mac:p1'), LlmError);
  await both.cancel('a');
  assert.deepEqual(local.calls.cancelled, ['a']);
  office.close();
  self.close();
  remote.close();
});

test('stopping a relayed reply in the desktop app stops it on the computer that runs it', async () => {
  const lender = shell({ stream: () => new Promise<number>(() => {}) });
  const { remote, host } = await pair(lender.bridge);
  const local = shell();
  const both = withRelay(local.bridge, remote);
  await both.providers();
  const reply = both.stream('mac:p1', '{}', 'c1', () => {});
  await tick();
  await both.cancel('c1');
  await assert.rejects(reply, LlmError);
  await tick();
  assert.equal(lender.calls.cancelled.length, 1);
  assert.deepEqual(local.calls.cancelled, []);
  host.close();
  remote.close();
});

test('with the relay out of reach, the desktop app still lists its own models', async () => {
  const silent: RelayConnect = () => ({ readyState: 0, addEventListener: () => {}, send: () => {}, close: () => {} }) as unknown as RelaySocket;
  const remote = new RelayRemote({ connect: silent, retryMs: [1000] });
  const local = shell();
  const started = Date.now();
  assert.deepEqual((await withRelay(local.bridge, remote).providers()).map((p) => p.id), ['p1']);
  assert.ok(Date.now() - started < 3000);
  remote.close();
});

test('with a shell that cannot list its own models, the desktop app still lists the other computers’', async () => {
  const lender = shell();
  const { remote, host } = await pair(lender.bridge);
  const broken = shell({ providers: () => Promise.reject(new Error('shell too old')) });
  assert.deepEqual((await withRelay(broken.bridge, remote).providers()).map((p) => p.id), ['mac:p1']);
  host.close();
  remote.close();
});
