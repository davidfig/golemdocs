import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentsToMark } from '../src/layout/commentMarks.ts';

test('a resolved thread is not marked on the page, unless it is the active one', () => {
  const comments = [{ id: 'a', resolved: true }, { id: 'a1', parentId: 'a' }, { id: 'b' }, { id: 'b1', parentId: 'b' }];
  assert.deepEqual(commentsToMark(comments, null).map((c) => c.id), ['b', 'b1']);
  assert.deepEqual(commentsToMark(comments, 'a').map((c) => c.id), ['a', 'a1', 'b', 'b1']);
});
