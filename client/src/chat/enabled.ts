// Whether the AI features are on (docs/ai-chat.md), and the way to the models. In the desktop app that is its own shell, which calls
// them; in a browser, signed in, it is the account's relay to a computer of the person's that lends its models (docs/ai-relay.md). For
// now it also needs the "AI chat" switch in Admin › Debug (debug.ts), so it can live on main and be used for a while before anyone else
// sees it. Every place that shows or runs AI goes through here rather than asking llmBridge itself.

import { debugFlags } from '../debug.ts';
import { llmBridge, type LlmBridge } from '../desktop/bridge.ts';
import { RelayHost } from './relay/host.ts';
import { computerName, deviceId, lendOn } from './relay/lend.ts';
import { RelayRemote } from './relay/remote.ts';

/** Sent on `window` when the models change (set up in Options › AI, or a lending computer came or went), so a chat reads them again. */
export const PROVIDERS_CHANGED = 'golem-llm-providers';

let signedIn = false;
/** The browser's way to the models through the relay, made the first time a chat asks for it. */
let remote: RelayRemote | null = null;
/** This computer lending its models, while the person has it do so. */
let host: RelayHost | null = null;

/** The way to the models, or null when the AI features are off (the switch is off, or a browser not signed in). */
export function aiBridge(): LlmBridge | null {
  if (!debugFlags().ai) return null;
  const shell = llmBridge();
  if (shell) return shell;
  if (!signedIn) return null;
  return (remote ??= new RelayRemote({ changed: () => window.dispatchEvent(new Event(PROVIDERS_CHANGED)) }));
}

/** Whether the AI features show at all. Doesn't connect to anything. */
export function aiOn(): boolean {
  return debugFlags().ai && (llmBridge() !== null || signedIn);
}

/** The shell's way to the models, where models are set up (Options › AI): the desktop app only. */
export function aiShell(): LlmBridge | null {
  return debugFlags().ai ? llmBridge() : null;
}

/** Whether the chat's models come through the relay rather than this app's own shell. */
export function aiIsRemote(): boolean {
  return aiShell() === null && aiOn();
}

/**
 * Brings the relay in line with what is true now: run when the person signs in or out (`account`), when the AI switch changes, and
 * when lending is turned on or off.
 */
export function updateRelay(account?: { signedIn: boolean }): void {
  if (account) signedIn = account.signedIn;
  if (!aiIsRemote() && remote) {
    remote.close();
    remote = null;
  }
  const shell = signedIn ? aiShell() : null;
  if (shell && lendOn()) host ??= new RelayHost({ device: deviceId(), name: computerName(), bridge: shell });
  else if (host) {
    host.close();
    host = null;
  }
}

/** This computer's models or its name changed: offered again, when it lends them. */
export function offerModelsAgain(): void {
  void host?.offer(computerName());
}

if (typeof window !== 'undefined') window.addEventListener(PROVIDERS_CHANGED, offerModelsAgain);
