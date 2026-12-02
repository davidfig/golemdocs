// Whether the AI features are on (docs/ai-chat.md). They need the desktop shell, which calls the models, and for now also the
// "AI chat" switch in Admin › Debug (debug.ts), so they can live on main and be used for a while before anyone else sees them.
// Every place that shows or runs AI goes through here rather than asking llmBridge itself.

import { debugFlags } from '../debug.ts';
import { llmBridge, type LlmBridge } from '../desktop/bridge.ts';

/** The way to the models, or null when the AI features are off (no desktop shell, or the switch is off). */
export function aiBridge(): LlmBridge | null {
  return debugFlags().ai ? llmBridge() : null;
}

/** Whether the AI features show at all. */
export function aiOn(): boolean {
  return aiBridge() !== null;
}
