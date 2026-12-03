// Whether the AI features are on (docs/ai-chat.md), and the way to the models. In the desktop app that is its own shell, which calls
// them; signed in, it is also the account's relay to the person's other computers that lend their models (docs/ai-relay.md), which is
// a browser's only way to them. For now it also needs the "AI chat" switch in Admin › Debug (debug.ts), so it can live on main and be
// used for a while before anyone else sees it. Every place that shows or runs AI goes through here rather than asking llmBridge itself.

import { debugFlags } from '../debug.ts';
import { llmBridge, type LlmBridge } from '../desktop/bridge.ts';
import { RelayHost } from './relay/host.ts';
import { computerName, deviceId, lendOn } from './relay/lend.ts';
import { RelayRemote } from './relay/remote.ts';
import { withRelay } from './relay/combined.ts';

/** Sent on `window` when the models change (set up in Options › AI, or a lending computer came or went), so a chat reads them again. */
export const PROVIDERS_CHANGED = 'golem-llm-providers';

let signedIn = false;
/** The way to the other computers' models through the relay, made the first time a chat asks for it. */
let remote: RelayRemote | null = null;
/** This computer lending its models, while the person has it do so. */
let host: RelayHost | null = null;

/** The desktop app's own models and the other computers' together, made with `remote`. */
let both: LlmBridge | null = null;

/**
 * The way to the models, or null when the AI features are off (the switch is off, or a browser not signed in). Signed in, it reaches
 * the models the account's other computers lend, in the desktop app as well as in a browser.
 */
export function aiBridge(): LlmBridge | null {
  if (!debugFlags().ai) return null;
  const shell = llmBridge();
  if (!signedIn) return shell;
  remote ??= new RelayRemote({ exclude: shell ? deviceId() : undefined, changed: () => window.dispatchEvent(new Event(PROVIDERS_CHANGED)) });
  return shell ? (both ??= withRelay(shell, remote)) : remote;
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
  if (!(debugFlags().ai && signedIn) && remote) {
    remote.close();
    remote = null;
    both = null;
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
