// Go Back and Go Forward: the log of what each history entry of the tab shows (navHistory.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NavLog } from '../src/navHistory.ts';

/** A log of these entries (ids 1, 2, 3…), with the last as the current one; returns the log and the ids. */
function logOf(...docs: (string | null)[]): { log: NavLog; ids: number[] } {
  const log = new NavLog();
  const ids: number[] = [];
  let current: number | undefined;
  for (const doc of docs) {
    current = current === undefined ? log.replace(undefined, doc) : log.push(current, doc);
    ids.push(current);
  }
  return { log, ids };
}

test('Back goes to the documents before, nearest first; Forward to those after', () => {
  const { log, ids } = logOf('local:a', 'local:b', 'local:c');
  assert.deepEqual(log.targets(ids[2], -1), [{ delta: -1, doc: 'local:b' }, { delta: -2, doc: 'local:a' }]);
  assert.deepEqual(log.targets(ids[2], 1), []);
  assert.deepEqual(log.targets(ids[0], 1), [{ delta: 1, doc: 'local:b' }, { delta: 2, doc: 'local:c' }]);
  assert.deepEqual(log.targets(ids[0], -1), []);
});

test('the Documents screen’s steps and nothing open are stepped over, not stopped at', () => {
  const { log, ids } = logOf('local:a', null, null, 'none', 'local:b');
  assert.deepEqual(log.targets(ids[4], -1), [{ delta: -4, doc: 'local:a' }]);
  // On the Documents screen, Back goes to the document under it.
  assert.deepEqual(log.targets(ids[2], -1), [{ delta: -2, doc: 'local:a' }]);
});

test('a document is listed once per run of steps showing it, and never the one shown now', () => {
  const { log, ids } = logOf('local:a', 'local:b', 'local:b', 'local:a', 'local:a');
  assert.deepEqual(log.targets(ids[4], -1), [{ delta: -2, doc: 'local:b' }]);
  // Further back, the document shown now is skipped too.
  assert.deepEqual(log.targets(ids[2], -1), [{ delta: -2, doc: 'local:a' }]);
});

test('a new step drops the steps Forward had, as the browser does', () => {
  const { log, ids } = logOf('local:a', 'local:b', 'local:c');
  const id = log.push(ids[0], 'local:d');
  assert.deepEqual(log.entries.map((e) => e.doc), ['local:a', 'local:d']);
  assert.deepEqual(log.targets(id, -1), [{ delta: -1, doc: 'local:a' }]);
  assert.deepEqual(log.targets(id, 1), []);
});

test('replacing changes what the current step shows; a step the log doesn’t know starts it again', () => {
  const { log, ids } = logOf('local:a', 'blank');
  assert.equal(log.replace(ids[1], 'local:b'), ids[1]);
  assert.deepEqual(log.entries.map((e) => e.doc), ['local:a', 'local:b']);
  const fresh = log.replace(undefined, 'local:c');
  assert.deepEqual(log.entries, [{ id: fresh, doc: 'local:c' }]);
  assert.deepEqual(log.targets(undefined, -1), []);
});
