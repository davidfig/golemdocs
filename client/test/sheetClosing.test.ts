import assert from 'node:assert/strict';
import { test } from 'node:test';
import { finishSaves, type ClosingWorker } from '../src/sheet/closing.ts';

function fakeWorker(): ClosingWorker & { terminated: boolean } {
  const w = { onmessage: null, onerror: null, terminated: false, terminate: () => void (w.terminated = true) } as ClosingWorker & { terminated: boolean };
  return w;
}

test('a closed workbook with no saves under way stops its worker at once', () => {
  const w = fakeWorker();
  finishSaves(w, new Map());
  assert.equal(w.terminated, true);
});

test('a save asked for before the workbook closed is let finish, then the worker stops', () => {
  const w = fakeWorker();
  const got: unknown[] = [];
  finishSaves(w, new Map([[7, (m: unknown) => void got.push(m)]]));
  assert.equal(w.terminated, false);
  w.onmessage!({ data: { t: 'tiles', id: 3 } } as MessageEvent); // not a save: ignored
  assert.deepEqual(got, []);
  w.onmessage!({ data: { t: 'saved', id: 7 } } as MessageEvent);
  assert.deepEqual(got, [{ t: 'saved', id: 7 }]);
  assert.equal(w.terminated, true);
});

test('a save that takes too long is given up on', async () => {
  const w = fakeWorker();
  const got: { t: string }[] = [];
  finishSaves(w, new Map([[1, (m: { t: string }) => void got.push(m)]]), 20);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(got[0]?.t, 'error');
  assert.equal(w.terminated, true);
});
