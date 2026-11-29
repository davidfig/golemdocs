// Each provider's context window, as set in Tools › Options › AI. Kept on this computer only, like the providers themselves (the
// shell keeps those): the same address may be a different server, or the same model loaded with another window, elsewhere.

import { DEFAULT_CONTEXT, MIN_CONTEXT } from './context.ts';
import type { ProviderKind } from './providers.ts';

const KEY = 'golem.chat.context';

function read(): Record<string, number> {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return value && typeof value === 'object' ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** The provider's context window in tokens: what was set, or the default for its kind. */
export function contextSize(provider: { id: string; kind: ProviderKind }): number {
  const n = read()[provider.id];
  return typeof n === 'number' && n >= MIN_CONTEXT ? n : DEFAULT_CONTEXT[provider.kind];
}

/** Whether the provider has a window set, rather than its kind's default. */
export function contextSet(id: string): boolean {
  return typeof read()[id] === 'number';
}

/** Sets a provider's window; `null` goes back to the default. */
export function setContextSize(id: string, tokens: number | null): void {
  const all = read();
  if (tokens === null) delete all[id];
  else all[id] = Math.max(MIN_CONTEXT, Math.round(tokens));
  localStorage.setItem(KEY, JSON.stringify(all));
}
