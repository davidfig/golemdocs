// Which comments' text is marked on the page, and which share a marker in its margin.

interface MarkableComment {
  id: string;
  parentId?: string;
  resolved?: boolean;
}

/** A function giving each comment's thread: its first comment (itself, for a first comment or a reply whose thread is gone). */
export function threadRoots<C extends MarkableComment>(comments: readonly C[]): (c: C) => C {
  const byId = new Map(comments.map((c) => [c.id, c]));
  return (c: C): C => {
    let at = c;
    for (let hops = 0; at.parentId && byId.has(at.parentId) && hops < 100; hops++) at = byId.get(at.parentId)!;
    return at;
  };
}

/** The comments whose text is marked: every open thread, and a resolved one only while it is the active one (the caret is in its text). */
export function commentsToMark<C extends MarkableComment>(comments: readonly C[], active: string | null): C[] {
  const root = threadRoots(comments);
  return comments.filter((c) => {
    const thread = root(c);
    return !thread.resolved || thread.id === active;
  });
}

/** How a rectangle over commented text is drawn: pale, or stronger for the thread being looked at, which also gets a line under it. */
export type CommentMarkStyle = 'pale' | 'strong' | 'line';

/** Thickness of the line under the thread being looked at, in points. */
const UNDERLINE = 1.5;

/**
 * The rectangles that mark commented text (page id, x, y, width, height each, as the layout worker sends them), each with the
 * thread it belongs to (`threads`, one per rectangle): the thread being looked at (`emphasized`: the one the caret is in, or whose
 * marker the pointer is on) stronger, with a line under each of its rectangles, so it stands out from the comments around it.
 */
export function commentMarkRects(rects: Float64Array, threads: readonly string[] | undefined, emphasized: string | null): { page: number; rect: number[]; style: CommentMarkStyle }[] {
  const out: { page: number; rect: number[]; style: CommentMarkStyle }[] = [];
  for (let i = 0, k = 0; i + 4 < rects.length; i += 5, k++) {
    const [page, x, y, width, height] = [rects[i], rects[i + 1], rects[i + 2], rects[i + 3], rects[i + 4]];
    const strong = emphasized !== null && threads?.[k] === emphasized;
    out.push({ page, rect: [x, y, width, height], style: strong ? 'strong' : 'pale' });
    if (strong) out.push({ page, rect: [x, y + height - UNDERLINE, width, UNDERLINE], style: 'line' });
  }
  return out;
}

interface PlacedComment extends MarkableComment {
  /** The page its text starts on (null: not on a page laid out), and the top of its text there, in points. */
  page: number | null;
  y: number;
}

/** One comment marker (ui/commentMarkers.ts): the open threads that start on one line of a page. */
export interface MarkerGroup<C extends PlacedComment = PlacedComment> {
  page: number;
  /** The top of the first thread's text, in points on the page. */
  y: number;
  threads: { root: C; replies: C[] }[];
}

/** Threads whose text starts within this many points of each other share a marker (they are on the same line). */
const SAME_LINE = 4;

/** The open threads, one marker per line, in page order: a resolved thread has no marker, as its text is no longer highlighted. */
export function markerGroups<C extends PlacedComment>(comments: readonly C[]): MarkerGroup<C>[] {
  const ids = new Set(comments.map((c) => c.id));
  const roots = comments.filter((c) => (!c.parentId || !ids.has(c.parentId)) && !c.resolved && c.page !== null);
  roots.sort((a, b) => a.page! - b.page! || a.y - b.y);
  const groups: MarkerGroup<C>[] = [];
  for (const root of roots) {
    const thread = { root, replies: comments.filter((c) => c.parentId === root.id) };
    const last = groups[groups.length - 1];
    if (last && last.page === root.page && root.y - last.y < SAME_LINE) last.threads.push(thread);
    else groups.push({ page: root.page!, y: root.y, threads: [thread] });
  }
  return groups;
}
