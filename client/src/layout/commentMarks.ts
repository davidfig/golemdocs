// Which comments' text is marked on the page.

interface MarkableComment {
  id: string;
  parentId?: string;
  resolved?: boolean;
}

/** The comments whose text is marked: every open thread, and a resolved one only while it is the active one (the caret is in its text). */
export function commentsToMark<C extends MarkableComment>(comments: readonly C[], active: string | null): C[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const root = (c: C): C => {
    let at = c;
    for (let hops = 0; at.parentId && byId.has(at.parentId) && hops < 100; hops++) at = byId.get(at.parentId)!;
    return at;
  };
  return comments.filter((c) => {
    const thread = root(c);
    return !thread.resolved || thread.id === active;
  });
}
