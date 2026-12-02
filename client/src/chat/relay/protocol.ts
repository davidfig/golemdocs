// The AI relay's call layer (docs/ai-relay.md): what a remote asks a host and what the host answers, carried inside the relay's
// envelopes (`@golemdocs/ops`'s relay.ts), which the relay passes along without reading. A message longer than an envelope may be is
// cut into pieces and joined again on the other side.

import { PIECE_CHARS } from '@golemdocs/ops';

/** What a remote may ask a host: only what a chat needs to talk to a model (see the table in docs/ai-relay.md). */
export type CallRequest = { op: 'models'; provider: string } | { op: 'stream'; provider: string; body: string } | { op: 'fetch'; url: string };

export type CallMessage =
  /** Remote → host: start a call. */
  | { kind: 'call'; request: CallRequest }
  /** Remote → host: stop it. */
  | { kind: 'cancel' }
  /** Host → remote: a line of a streamed answer. */
  | { kind: 'line'; text: string }
  /** Host → remote: the call's result (a stream's HTTP status, the models, a fetched page). */
  | { kind: 'done'; value: unknown }
  /** Host → remote: the call failed. `status`: the model's HTTP status (0: no answer, or stopped), as `LlmError` has it. */
  | { kind: 'fail'; status: number; message: string };

/** A message as the pieces it is sent in, each at most `size` characters. */
export function pieces(message: CallMessage, size = PIECE_CHARS): { data: string; last: boolean }[] {
  const text = JSON.stringify(message);
  const out: { data: string; last: boolean }[] = [];
  for (let at = 0; at < text.length; at += size) out.push({ data: text.slice(at, at + size), last: at + size >= text.length });
  return out.length ? out : [{ data: text, last: true }];
}

/** Joins the pieces of each call's messages as they come (a call's pieces come in order; different calls' may interleave). */
export class Joiner {
  private readonly partial = new Map<string, string[]>();

  /** Takes a piece of `key`'s message: the message once its last piece is in, null before. Throws on one that isn't a message. */
  add(key: string, data: string, last: boolean): CallMessage | null {
    const parts = this.partial.get(key) ?? [];
    parts.push(data);
    if (!last) {
      this.partial.set(key, parts);
      return null;
    }
    this.partial.delete(key);
    const message = JSON.parse(parts.join('')) as CallMessage;
    if (!message || typeof message.kind !== 'string') throw new Error('not a call message');
    return message;
  }

  /** Forgets what was gathered of the keys `which` picks (their sender went). */
  drop(which: (key: string) => boolean): void {
    for (const key of [...this.partial.keys()]) if (which(key)) this.partial.delete(key);
  }
}
