// The Mac's own full screen, which the page is only told about by the window's size.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillsScreen } from '../src/ui/fullScreen.ts';

const display = { width: 1920, height: 1080 };

test('a window as big as the screen fills it', () => {
  assert.equal(fillsScreen({ innerWidth: 1920, innerHeight: 1080 }, display), true);
});

test('a zoomed window leaves the menu bar showing, so it does not fill the screen', () => {
  assert.equal(fillsScreen({ innerWidth: 1920, innerHeight: 1050 }, display), false);
  assert.equal(fillsScreen({ innerWidth: 1280, innerHeight: 800 }, display), false);
});
