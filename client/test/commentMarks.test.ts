import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentMarkRects, commentsToMark, markerGroups, threadRoots } from '../src/layout/commentMarks.ts';

test('a resolved thread is not marked on the page, unless it is the active one', () => {
  const comments = [{ id: 'a', resolved: true }, { id: 'a1', parentId: 'a' }, { id: 'b' }, { id: 'b1', parentId: 'b' }];
  assert.deepEqual(commentsToMark(comments, null).map((c) => c.id), ['b', 'b1']);
  assert.deepEqual(commentsToMark(comments, 'a').map((c) => c.id), ['a', 'a1', 'b', 'b1']);
});

test('comment markers: one per line, open threads only, in page order, with their replies', () => {
  const comments = [
    { id: 'c', page: 2, y: 100 },
    { id: 'a', page: 1, y: 300 },
    { id: 'a1', parentId: 'a', page: 1, y: 300 },
    { id: 'b', page: 1, y: 302 }, // the same line as a
    { id: 'd', page: 1, y: 50, resolved: true },
    { id: 'e', page: null, y: 0 },
  ];
  const groups = markerGroups(comments);
  assert.deepEqual(
    groups.map((g) => [g.page, g.y, g.threads.map((th) => [th.root.id, ...th.replies.map((r) => r.id)])]),
    [
      [1, 300, [['a', 'a1'], ['b']]],
      [2, 100, [['c']]],
    ],
  );
});

test('the thread being looked at is drawn stronger, with a line under it; the others stay pale', () => {
  const rects = Float64Array.from([1, 10, 20, 30, 12, 1, 50, 20, 40, 12, 2, 0, 0, 5, 10]);
  const threads = ['a', 'b', 'a'];
  assert.deepEqual(
    commentMarkRects(rects, threads, null).map((r) => r.style),
    ['pale', 'pale', 'pale'],
  );
  const marks = commentMarkRects(rects, threads, 'a');
  assert.deepEqual(
    marks.map((r) => [r.page, r.style]),
    [
      [1, 'strong'],
      [1, 'line'],
      [1, 'pale'],
      [2, 'strong'],
      [2, 'line'],
    ],
  );
  assert.deepEqual(marks[1].rect, [10, 30.5, 30, 1.5]);
  // Rectangles sent without their threads (a PDF, an older worker) are all pale.
  assert.deepEqual(commentMarkRects(rects, undefined, 'a').map((r) => r.style), ['pale', 'pale', 'pale']);
});

test('threadRoots finds a reply’s first comment', () => {
  const comments = [{ id: 'a' }, { id: 'a1', parentId: 'a' }, { id: 'a2', parentId: 'a1' }, { id: 'x', parentId: 'gone' }];
  const root = threadRoots(comments);
  assert.deepEqual(comments.map((c) => root(c).id), ['a', 'a', 'a', 'x']);
});
