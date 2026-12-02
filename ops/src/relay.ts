// SPDX-License-Identifier: MIT
// The AI relay's own messages (docs/ai-relay.md): a computer offering its models (a host), and the account's other sessions
// (remotes) reaching them. The relay routes envelopes between the two; what is inside them (`data`) is the chat's own call layer,
// which the relay never reads.

/** A model provider as a host offers it: what a remote shows, never a key or an address. */
export interface RelayProvider {
  id: string;
  kind: 'anthropic' | 'openai';
  label: string;
}

/** A computer lending its models. `device`: its own lasting id, so a chat keeps its model across reconnects. */
export interface RelayHost {
  device: string;
  name: string;
  providers: RelayProvider[];
}

export type RelayClientMessage =
  /** A host: who it is and what it offers (again whenever that changes). */
  | { type: 'offer'; device: string; name: string; providers: RelayProvider[] }
  /** A remote: a piece of a call for a host. */
  | { type: 'to-host'; device: string; call: string; data: string; last: boolean }
  /** A host: a piece of an answer for a remote. */
  | { type: 'to-remote'; remote: string; call: string; data: string; last: boolean };

export type RelayServerMessage =
  /** To a remote: the hosts there are now. */
  | { type: 'hosts'; hosts: RelayHost[] }
  /** To a host: a piece of a call, from a remote (`remote`: which one, for the answer). */
  | { type: 'from-remote'; remote: string; call: string; data: string; last: boolean }
  /** To a remote: a piece of an answer, from a host. */
  | { type: 'from-host'; device: string; call: string; data: string; last: boolean }
  /** To a host: a remote went away; its calls end. */
  | { type: 'remote-gone'; remote: string };

/** The longest message the relay takes, in characters. Calls and answers longer than a piece are sent as several. */
export const MAX_RELAY_MESSAGE_CHARS = 300_000;

/** How much of a call or an answer goes in one envelope. */
export const PIECE_CHARS = 256_000;

/** The most models one host may offer. */
export const MAX_RELAY_PROVIDERS = 50;

/** WebSocket close codes the relay uses. */
export const RELAY_CLOSE = {
  /** Not a message the relay understands, or one too long. */
  badMessage: 4004,
  /** The same device connected again as a host: this connection is let go. */
  replaced: 4005,
} as const;
