// A command of a feature that is switched off (AI, behind its switch) doesn't exist anywhere: it isn't listed (so the Keyboard
// Shortcuts and Customize Toolbars lists and the shortcut keys leave it out), isn't shown and doesn't run (src/ui/commands.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_STATE, type ChromeHost } from '../src/ui/actions.ts';
import { CommandRegistry } from '../src/ui/commands.ts';

function setup() {
  const ran: string[] = [];
  const host = { supports: () => true, perform: () => {}, notify: () => {}, focusEditor: () => {} } as unknown as ChromeHost;
  const r = new CommandRegistry({ host, state: () => DEFAULT_STATE, showUnimplemented: true });
  let on = false;
  r.add({ id: 'view.chatPanel', label: 'Chat', shortcut: 'Mod+Shift+K', feature: () => on, run: () => void ran.push('chat') });
  r.add({ id: 'file.new', label: 'New', run: () => void ran.push('new') });
  return { r, ran, turn: (value: boolean) => void (on = value) };
}

test('while its feature is off, a command is not listed, not available and not run', () => {
  const { r, ran } = setup();
  assert.deepEqual([...r.all()].map((c) => c.id), ['file.new']);
  assert.equal(r.isAvailable(r.get('view.chatPanel')), false);
  assert.equal(r.execute('view.chatPanel'), false);
  assert.deepEqual(ran, []);
});

test('once its feature is on, the command is there like any other', () => {
  const { r, ran, turn } = setup();
  turn(true);
  assert.deepEqual([...r.all()].map((c) => c.id), ['view.chatPanel', 'file.new']);
  assert.equal(r.isAvailable(r.get('view.chatPanel')), true);
  assert.equal(r.execute('view.chatPanel'), true);
  assert.deepEqual(ran, ['chat']);
});
