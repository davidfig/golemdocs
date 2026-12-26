// The desktop shell's window settings that the page depends on, which no browser test can reach.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test("the desktop shell leaves drags to the page: Tauri's own drag handler keeps every drag from reaching WKWebView, so nothing could be dragged or dropped", () => {
  const config = JSON.parse(readFileSync(new URL('../../desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.ok(config.app.windows.length > 0);
  for (const window of config.app.windows) assert.equal(window.dragDropEnabled, false);
});

test('the window’s place is saved on the main thread only: a save on another that meets a move freezes the app for good', () => {
  const source = readFileSync(new URL('../../desktop/src-tauri/src/window_state.rs', import.meta.url), 'utf8');
  const wiring = source.slice(source.indexOf('pub fn save_on_change'), source.indexOf('fn save_when_still'));
  assert.match(wiring, /move \|save\| \{\s*let _ = app\.run_on_main_thread\(save\);\s*\}/);
  assert.equal(wiring.match(/\.save_window_state\(/g)?.length, 1);
});
