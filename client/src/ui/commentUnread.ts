// Unread comments: which comments the person hasn't seen yet, shown as a dot on a comment's margin marker, a "New" badge on it in
// the Comments pane and in the hover card, and a count in the pane's title (see docs/unread.md). The record of what was seen is the
// account's (`UnreadStore` in unread.ts: trackComments, unreadComments, markCommentsSeen, subscribe), behind `CommentSeenSource` so
// the comments' UI depends on nothing more than this. A comment counts as seen when its thread has been open in the Comments pane,
// or its hover card has shown, for `SEEN_AFTER_MS`; opening the document alone doesn't. Free of the DOM.

/** A comment as the record knows it: matched by author, date and text (its id is only echoed back). */
export interface CommentRef {
  id: string;
  author: string;
  date?: string;
  text: string;
}

/** The account's record of the comments seen, per document (account document id). */
export interface CommentSeenSource {
  /** Says what the open document's comments are now (loads its record the first time). */
  trackComments(docId: string, comments: readonly CommentRef[]): void;
  /** The ids of those not seen yet: no side effects, called while drawing. */
  unreadComments(docId: string, comments: readonly CommentRef[]): Set<string>;
  markCommentsSeen(docId: string, comments: readonly CommentRef[]): void;
  /** Called when what is seen changes (here or on another device). */
  subscribe(listener: () => void): () => void;
}

/** No record (signed out, or before the account keeps one): nothing is unread. */
export const NO_COMMENT_RECORD: CommentSeenSource = {
  trackComments: () => undefined,
  unreadComments: () => new Set(),
  markCommentsSeen: () => undefined,
  subscribe: () => () => undefined,
};

/** How long a thread must stay open in the pane, or its hover card up, to count as seen: long enough to have been read, not just passed over. */
export const SEEN_AFTER_MS = 1000;

/**
 * A record kept in memory, for development and the end-to-end tests until the account's is wired in: every comment is unread until
 * marked seen, except those written by `me`.
 */
export function memoryCommentRecord(me: () => string | null = () => null): CommentSeenSource {
  const seen = new Set<string>();
  const listeners = new Set<() => void>();
  const key = (docId: string, c: CommentRef) => `${docId}\n${c.author}\n${c.date ?? ''}\n${c.text}`;
  const own = (c: CommentRef) => {
    const name = me();
    return !!name && c.author.trim().toLowerCase() === name.trim().toLowerCase();
  };
  return {
    trackComments: () => undefined,
    unreadComments: (docId, comments) => new Set(comments.filter((c) => !own(c) && !seen.has(key(docId, c))).map((c) => c.id)),
    markCommentsSeen: (docId, comments) => {
      const before = seen.size;
      for (const c of comments) seen.add(key(docId, c));
      if (seen.size !== before) for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The thread Next (`by` 1) or Previous (-1) goes to from `at`, among `ids` in the document's order: while any is unread, only the
 * unread ones (so the new comments are gone through first), then all of them. Undefined when there are none.
 */
export function stepThread(ids: readonly string[], unread: ReadonlySet<string>, at: string | null, by: 1 | -1): string | undefined {
  if (!ids.length) return undefined;
  const pool = ids.some((id) => unread.has(id)) ? ids.filter((id) => unread.has(id) || id === at) : ids;
  const here = at ? pool.indexOf(at) : -1;
  if (here < 0) {
    // From outside the list: the first one after where the caret's thread is in the document (or the first, or the last).
    const from = at ? ids.indexOf(at) : -1;
    if (from >= 0) {
      const after = by > 0 ? pool.find((id) => ids.indexOf(id) > from) : [...pool].reverse().find((id) => ids.indexOf(id) < from);
      if (after) return after;
    }
    return by > 0 ? pool[0] : pool[pool.length - 1];
  }
  const next = pool[(here + by + pool.length) % pool.length];
  // Only the thread itself is left unread-or-current: step through all of them instead.
  return next === at && pool.length === 1 ? ids[(ids.indexOf(at!) + by + ids.length) % ids.length] : next;
}
