// File › Page Setup: what is wrong with a setup, and which field to fix (src/ui/pageSetupDialog.ts `pageProblem`).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageProblem, type PageState } from '../src/ui/pageSetupDialog.ts';

const letter: PageState = { width: 12240, height: 15840, landscape: false, top: 1440, bottom: 1440, left: 1440, right: 1440, gutter: 0, header: 720, footer: 720 };
const inches = (n: number) => n * 1440;

test('a page that can be applied has no problem', () => {
  assert.equal(pageProblem(letter), null);
  assert.equal(pageProblem({ ...letter, top: 0, bottom: 0, left: 0, right: 0 }), null);
});

test('each problem names the field to fix', () => {
  assert.deepEqual(pageProblem({ ...letter, width: inches(0.5) }), { field: 'width', message: 'pageSetup.tooSmall' });
  assert.deepEqual(pageProblem({ ...letter, height: Number.NaN }), { field: 'height', message: 'pageSetup.tooSmall' });
  assert.deepEqual(pageProblem({ ...letter, top: inches(-2) }), { field: 'top', message: 'pageSetup.negative' });
  assert.deepEqual(pageProblem({ ...letter, footer: -1 }), { field: 'footer', message: 'pageSetup.negative' });
  // The larger of the two margins that leave no room is the one to make smaller.
  assert.deepEqual(pageProblem({ ...letter, left: inches(4.5), right: inches(4) }), { field: 'left', message: 'pageSetup.noRoomAcross' });
  assert.deepEqual(pageProblem({ ...letter, left: inches(1), right: inches(99) }), { field: 'right', message: 'pageSetup.noRoomAcross' });
  assert.deepEqual(pageProblem({ ...letter, top: inches(6), bottom: inches(5) }), { field: 'top', message: 'pageSetup.noRoomDown' });
});

test('a negative margin is reported before the room it leaves', () => {
  // The QA case: Top −2, Left and Right 99.
  assert.equal(pageProblem({ ...letter, top: inches(-2), left: inches(99), right: inches(99) })?.message, 'pageSetup.negative');
});
