// The chat's way to the models in the desktop app, signed in (docs/ai-relay.md): this computer's own, through its shell, and after
// them those of the account's other computers that lend theirs, through the relay. A relayed model's id is `<device>:<provider>`; a
// shell's has no `:` (llm.rs), so each call goes by its id. Setting models up, Ollama and the chat's web fetches stay this computer's.

import { LlmError, type LlmBridge, type LlmProvider } from '../../desktop/bridge.ts';
import { t } from '../../i18n/index.ts';
import type { RelayRemote } from './remote.ts';

/**
 * How long the model list waits to first hear from the relay, so a chat that used another computer's model finds it again. Shorter
 * than a browser's wait: this computer's own models are there anyway, and the list is read again when the other computers come.
 */
const FIRST_WORD_MS = 1500;

const relayed = (provider: string): boolean => provider.includes(':');

export function withRelay(shell: LlmBridge, relay: Pick<RelayRemote, 'providers' | 'models' | 'stream' | 'cancel'>): LlmBridge {
  /** The calls running through the relay, so a cancel goes the same way. */
  const viaRelay = new Set<string>();
  return {
    providers: async (): Promise<LlmProvider[]> => {
      // Either side may fail on its own (a shell too old for models, a relay out of reach): the other's models are still listed.
      const [own, others] = await Promise.allSettled([shell.providers(), relay.providers(FIRST_WORD_MS)]);
      if (own.status === 'rejected' && others.status === 'rejected') throw own.reason;
      return [...(own.status === 'fulfilled' ? own.value : []), ...(others.status === 'fulfilled' ? others.value : [])];
    },
    save: (input) => (input.id && relayed(input.id) ? Promise.reject(new LlmError(0, t('chat.relay.setUpOnComputer'))) : shell.save(input)),
    remove: (id) => (relayed(id) ? Promise.reject(new LlmError(0, t('chat.relay.setUpOnComputer'))) : shell.remove(id)),
    models: (provider) => (relayed(provider) ? relay.models(provider) : shell.models(provider)),
    stream: async (provider, body, id, line) => {
      if (!relayed(provider)) return shell.stream(provider, body, id, line);
      viaRelay.add(id);
      try {
        return await relay.stream(provider, body, id, line);
      } finally {
        viaRelay.delete(id);
      }
    },
    cancel: (id) => (viaRelay.has(id) ? relay.cancel(id) : shell.cancel(id)),
    fetch: (url, id) => shell.fetch(url, id),
    ollama: shell.ollama,
  };
}
