// A pane's channel to the layout worker (layout/layoutClient.ts): Flow's settings are each document's, so a pane with no document
// in the worker (a text file or a workbook, laid out by their own editors) must not send them unnamed, which the worker takes as
// every document's: another pane's document would be laid out again at this pane's width and zoom.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LayoutChannel, LayoutConnection } from '../src/layout/layoutClient.ts';
import type { ToWorker } from '../src/layout/protocol.ts';

function connection(): { conn: LayoutConnection; sent: ToWorker[] } {
  const sent: ToWorker[] = [];
  const worker = { postMessage: (m: ToWorker) => sent.push(m), onmessage: null, onerror: null } as unknown as Worker;
  return { conn: new LayoutConnection(() => {}, { startWorker: () => worker }), sent };
}

const reflows = (sent: ToWorker[]) => sent.filter((m) => m.type === 'reflow') as Extract<ToWorker, { type: 'reflow' }>[];

test('a pane with nothing open in the worker keeps its Flow width for the next document, rather than sending it to every one', () => {
  const { conn, sent } = connection();
  const empty = new LayoutChannel(conn);
  empty.setReflow(300, null, true);
  assert.deepEqual(reflows(sent), [], 'nothing sent while nothing is open here');
  // A document opened in the pane then gets the pane's settings, by name.
  empty.open({ kind: 'welcome' } as never, {} as never);
  const sentNow = reflows(sent);
  assert.equal(sentNow.length, 1);
  assert.ok(sentNow[0].doc !== undefined && sentNow[0].doc > 0, 'named');
  assert.equal(sentNow[0].width, 300);
  // And from then on its changes are named too.
  empty.setReflow(400);
  assert.equal(reflows(sent).at(-1)!.doc, sentNow[0].doc);
  assert.equal(reflows(sent).at(-1)!.width, 400);
});
