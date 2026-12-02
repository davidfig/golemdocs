// The AI relay's rules (relayCore.ts, docs/ai-relay.md): who is told of which hosts, and how envelopes pass between a remote and a
// host of the same account, and nothing else.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_RELAY_MESSAGE_CHARS, RELAY_CLOSE, type RelayServerMessage } from '@golemdocs/ops';
import { RelayCore, type RelayPeer, type RelayPeerState } from '../src/relayCore.ts';

type Fake = RelayPeer & { inbox: RelayServerMessage[]; closed: number | null };

function peer(state: RelayPeerState): Fake {
  const p: Fake = {
    state,
    inbox: [],
    closed: null,
    send: (m) => void p.inbox.push(m),
    close: (code) => void (p.closed = code),
    persist: () => {},
  };
  return p;
}

const host = () => peer({ role: 'host', device: null, name: '', providers: [] });
const remote = (id: string) => peer({ role: 'remote', remote: id });
const send = (core: RelayCore, p: Fake, message: unknown) => core.message(p, JSON.stringify(message));
const JAN = { id: 'p1', kind: 'openai', label: 'Jan' } as const;
const offer = (device: string, providers: unknown[] = [JAN]) => ({ type: 'offer', device, name: `${device}'s Mac`, providers });

test('a remote is told the hosts on joining, and again when one offers its models or goes', () => {
  const core = new RelayCore();
  const r = remote('r1');
  core.add(r);
  assert.deepEqual(r.inbox, [{ type: 'hosts', hosts: [] }]);
  const h = host();
  core.add(h);
  // A host that hasn't said who it is isn't listed.
  assert.equal(r.inbox.length, 1);
  send(core, h, offer('mac'));
  assert.deepEqual(r.inbox.at(-1), { type: 'hosts', hosts: [{ device: 'mac', name: "mac's Mac", providers: [JAN] }] });
  core.disconnect(h);
  assert.deepEqual(r.inbox.at(-1), { type: 'hosts', hosts: [] });
});

test('an envelope goes from a remote to the host it names, and the answer back to that remote only', () => {
  const core = new RelayCore();
  const [a, b, h] = [remote('a'), remote('b'), host()];
  for (const p of [a, b, h]) core.add(p);
  send(core, h, offer('mac'));
  send(core, a, { type: 'to-host', device: 'mac', call: 'c1', data: '{"x":1}', last: true });
  assert.deepEqual(h.inbox.at(-1), { type: 'from-remote', remote: 'a', call: 'c1', data: '{"x":1}', last: true });
  send(core, h, { type: 'to-remote', remote: 'a', call: 'c1', data: 'part', last: false });
  assert.deepEqual(a.inbox.at(-1), { type: 'from-host', device: 'mac', call: 'c1', data: 'part', last: false });
  assert.equal(b.inbox.filter((m) => m.type === 'from-host').length, 0);
});

test('a call to a host that isn’t there goes nowhere, and the remote stays connected', () => {
  const core = new RelayCore();
  const r = remote('r');
  core.add(r);
  send(core, r, { type: 'to-host', device: 'gone', call: 'c1', data: '{}', last: true });
  assert.equal(r.closed, null);
});

test('when a remote goes, each host is told so its calls end', () => {
  const core = new RelayCore();
  const [r, h] = [remote('r'), host()];
  core.add(r);
  core.add(h);
  send(core, h, offer('mac'));
  core.disconnect(r);
  assert.deepEqual(h.inbox.at(-1), { type: 'remote-gone', remote: 'r' });
});

test('the same computer connecting again replaces its earlier connection', () => {
  const core = new RelayCore();
  const [old, again, r] = [host(), host(), remote('r')];
  for (const p of [old, again, r]) core.add(p);
  send(core, old, offer('mac'));
  send(core, again, offer('mac', []));
  assert.equal(old.closed, RELAY_CLOSE.replaced);
  assert.deepEqual(core.hosts(), [{ device: 'mac', name: "mac's Mac", providers: [] }]);
});

test('a session may only do what its role does: a remote can’t offer models, a host can’t call another host', () => {
  const core = new RelayCore();
  const r = remote('r');
  core.add(r);
  send(core, r, offer('fake'));
  assert.equal(r.closed, RELAY_CLOSE.badMessage);
  assert.deepEqual(core.hosts(), []);

  const [h, other] = [host(), host()];
  core.add(h);
  core.add(other);
  send(core, other, offer('other'));
  send(core, h, offer('mac'));
  send(core, h, { type: 'to-host', device: 'other', call: 'c', data: '', last: true });
  assert.equal(h.closed, RELAY_CLOSE.badMessage);
  assert.equal(other.inbox.length, 0);
});

test('a host must say who it is before it answers anyone', () => {
  const core = new RelayCore();
  const [h, r] = [host(), remote('r')];
  core.add(h);
  core.add(r);
  send(core, h, { type: 'to-remote', remote: 'r', call: 'c', data: 'x', last: true });
  assert.equal(h.closed, RELAY_CLOSE.badMessage);
  assert.equal(r.inbox.filter((m) => m.type === 'from-host').length, 0);
});

test('offers with too many models, a key-shaped field, a bad id or a bad kind are refused; extra fields are dropped', () => {
  for (const bad of [
    offer('mac', Array.from({ length: 51 }, (_, i) => ({ id: `p${i}`, kind: 'openai', label: 'x' }))),
    offer('mac', [{ id: 'p', kind: 'other', label: 'x' }]),
    offer('bad device!', []),
    { type: 'offer', device: 'mac', name: 'x'.repeat(101), providers: [] },
  ]) {
    const core = new RelayCore();
    const h = host();
    core.add(h);
    send(core, h, bad);
    assert.equal(h.closed, RELAY_CLOSE.badMessage, JSON.stringify(bad).slice(0, 80));
  }
  const core = new RelayCore();
  const h = host();
  core.add(h);
  send(core, h, offer('mac', [{ ...JAN, key: 'sk-secret', baseUrl: 'http://x' }]));
  assert.deepEqual(core.hosts()[0]!.providers, [JAN]);
});

test('a message too long, or not JSON, closes the connection', () => {
  const core = new RelayCore();
  const r = remote('r');
  core.add(r);
  core.message(r, 'x'.repeat(MAX_RELAY_MESSAGE_CHARS + 1));
  assert.equal(r.closed, RELAY_CLOSE.badMessage);
  const again = remote('s');
  core.add(again);
  core.message(again, 'not json');
  assert.equal(again.closed, RELAY_CLOSE.badMessage);
});

test('connections taken back after the relay was evicted tell nobody anything, whatever order they come back in', () => {
  const core = new RelayCore();
  const r = remote('r');
  const h = peer({ role: 'host', device: 'mac', name: 'Mac', providers: [JAN] });
  core.restore(r);
  core.restore(h);
  assert.deepEqual(r.inbox, []);
  assert.deepEqual(core.hosts(), [{ device: 'mac', name: 'Mac', providers: [JAN] }]);
  send(core, r, { type: 'to-host', device: 'mac', call: 'c1', data: '{}', last: true });
  assert.equal(h.inbox.at(-1)?.type, 'from-remote');
});
