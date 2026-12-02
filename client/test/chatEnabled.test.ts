// The AI features are behind the "AI chat" switch in Admin › Debug until they are released (docs/ai-chat.md, Rules).

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { aiBridge, aiOn } from '../src/chat/enabled.ts';
import { setDebugFlag } from '../src/debug.ts';

const g = globalThis as Record<string, unknown>;
const desktop = () => (g.__TAURI__ = { core: { invoke: async () => [] } });

afterEach(() => {
  delete g.__TAURI__;
  setDebugFlag('ai', false);
});

test('AI is off in the desktop app until the switch is on', () => {
  desktop();
  assert.equal(aiBridge(), null);
  assert.equal(aiOn(), false);
  setDebugFlag('ai', true);
  assert.notEqual(aiBridge(), null);
  assert.equal(aiOn(), true);
});

test('the switch does nothing without the desktop shell', () => {
  setDebugFlag('ai', true);
  assert.equal(aiBridge(), null);
  assert.equal(aiOn(), false);
});
