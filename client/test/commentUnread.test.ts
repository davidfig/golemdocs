import assert from 'node:assert/strict';
import { test } from 'node:test';
import { memoryCommentRecord, NO_COMMENT_RECORD, stepThread } from '../src/ui/commentUnread.ts';

test('Next and Previous go through the unread threads first, then all of them', () => {
  const ids = ['a', 'b', 'c', 'd'];
  // Nothing unread: every thread in turn, wrapping.
  assert.equal(stepThread(ids, new Set(), null, 1), 'a');
  assert.equal(stepThread(ids, new Set(), null, -1), 'd');
  assert.equal(stepThread(ids, new Set(), 'd', 1), 'a');
  // b and d unread: only those, from wherever the current thread is.
  const unread = new Set(['b', 'd']);
  assert.equal(stepThread(ids, unread, null, 1), 'b');
  assert.equal(stepThread(ids, unread, 'a', 1), 'b');
  assert.equal(stepThread(ids, unread, 'b', 1), 'd');
  assert.equal(stepThread(ids, unread, 'c', 1), 'd');
  assert.equal(stepThread(ids, unread, 'c', -1), 'b');
  assert.equal(stepThread(ids, unread, 'd', 1), 'b');
  // Only the current one is unread: the others are stepped to as usual.
  assert.equal(stepThread(ids, new Set(['b']), 'b', 1), 'c');
  assert.equal(stepThread([], unread, null, 1), undefined);
});

test('the in-memory record: unread until seen, never one’s own, and it says when it changes', () => {
  const record = memoryCommentRecord(() => 'Dana');
  const comments = [
    { id: '1', author: 'Claude', date: '2026-12-05', text: 'On it.' },
    { id: '2', author: 'dana ', text: 'Thanks' },
  ];
  let changes = 0;
  record.subscribe(() => changes++);
  assert.deepEqual([...record.unreadComments('doc', comments)], ['1']);
  record.markCommentsSeen('doc', [comments[0]]);
  assert.equal(changes, 1);
  assert.deepEqual([...record.unreadComments('doc', comments)], []);
  // The reply edited in place ("On it." becomes the answer) is new again; another document keeps its own record.
  assert.deepEqual([...record.unreadComments('doc', [{ ...comments[0], text: 'Done: [[Plan]]' }])], ['1']);
  assert.deepEqual([...record.unreadComments('other', comments)], ['1']);
  record.markCommentsSeen('doc', [comments[0]]);
  assert.equal(changes, 1);
  assert.deepEqual([...NO_COMMENT_RECORD.unreadComments('doc', comments)], []);
});
