import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DocumentView } from '../src/session/documentView.ts';

test('the zoom Flow is read at goes to the next document, but not one too small to read', () => {
  const view = new DocumentView({ clientWidth: 1000, clientHeight: 800 } as HTMLElement);
  assert.equal(view.flowZoom, 1);
  view.readFlowAt(1.5);
  assert.equal(view.flowZoom, 1.5);
  view.readFlowAt(0.02);
  assert.equal(view.flowZoom, 1.5);
});
