// The view (Print Layout or Flow) remembered for each kind of file (src/ui/viewMode.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LEGACY_VIEW_KEY, readViewModes, savedViewMode, saveViewMode, VIEWS_KEY } from '../src/ui/viewMode.ts';

/** A Storage stand-in. */
function memory(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

test('with nothing saved, Markdown and text open in Flow and a Word document in Print Layout', () => {
  const store = memory();
  assert.equal(savedViewMode('md', store, false), 'flow');
  assert.equal(savedViewMode('txt', store, false), 'flow');
  assert.equal(savedViewMode('docx', store, false), 'print');
  assert.equal(savedViewMode('pdf', store, false), 'print');
});

test('a phone-sized screen with nothing saved starts every kind in Flow', () => {
  assert.equal(savedViewMode('docx', memory(), true), 'flow');
});

test('a view chosen for one kind is kept for that kind only', () => {
  const store = memory();
  saveViewMode('md', 'print', store);
  saveViewMode('docx', 'flow', store);
  assert.equal(savedViewMode('md', store, false), 'print');
  assert.equal(savedViewMode('docx', store, false), 'flow');
  assert.equal(savedViewMode('odt', store, false), 'print');
  assert.deepEqual(readViewModes(store), { md: 'print', docx: 'flow' });
});

test('the single view saved before is the default for paged kinds, but not for kinds without pages', () => {
  const store = memory({ [LEGACY_VIEW_KEY]: 'flow' });
  assert.equal(savedViewMode('docx', store, false), 'flow');
  assert.equal(savedViewMode('md', store, false), 'flow');
  const printed = memory({ [LEGACY_VIEW_KEY]: 'print' });
  assert.equal(savedViewMode('docx', printed, true), 'print');
  assert.equal(savedViewMode('md', printed, false), 'flow');
  // 'normal' is Flow's earlier name.
  assert.equal(savedViewMode('docx', memory({ [LEGACY_VIEW_KEY]: 'normal' }), false), 'flow');
});

test('a damaged or unknown saved value is ignored', () => {
  assert.equal(savedViewMode('docx', memory({ [VIEWS_KEY]: '{not json' }), false), 'print');
  assert.deepEqual(readViewModes(memory({ [VIEWS_KEY]: '{"docx":"grid","md":"normal"}' })), { md: 'flow' });
  assert.deepEqual(readViewModes(memory({ [VIEWS_KEY]: '["print"]' })), {});
  assert.equal(savedViewMode('docx', null, false), 'print');
});
