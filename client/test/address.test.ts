// The address module's memory of what was open: the document each pane but the first had open on this device (docs/panes-stage-4.md, step 10).

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { paneDoc, rememberPaneDoc } from '../src/address.ts';

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
});

test('each pane keeps its own document, and forgetting one leaves the others', () => {
  rememberPaneDoc('p1', 'local:a');
  rememberPaneDoc('p2', 'welcome');
  assert.equal(paneDoc('p1'), 'local:a');
  assert.equal(paneDoc('p2'), 'welcome');
  assert.equal(paneDoc('p3'), null);
  rememberPaneDoc('p1', 'local:b');
  assert.equal(paneDoc('p1'), 'local:b');
  rememberPaneDoc('p1', null);
  assert.equal(paneDoc('p1'), null);
  assert.equal(paneDoc('p2'), 'welcome');
});

test('with no pane left to remember, nothing is kept', () => {
  rememberPaneDoc('p1', 'local:a');
  rememberPaneDoc('p1', null);
  assert.equal(store.size, 0);
});

test('a damaged memory is read as nothing remembered', () => {
  store.set('golemdocs.paneDocs', '{not json');
  assert.equal(paneDoc('p1'), null);
  store.set('golemdocs.paneDocs', JSON.stringify({ p1: 3, p2: 'local:c' }));
  assert.equal(paneDoc('p1'), null);
  assert.equal(paneDoc('p2'), 'local:c');
  rememberPaneDoc('p3', 'welcome');
  assert.deepEqual(JSON.parse(store.get('golemdocs.paneDocs')!), { p2: 'local:c', p3: 'welcome' });
});
