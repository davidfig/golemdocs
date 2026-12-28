import { packColor, RECT_INSTANCE_BYTES } from '@golemdocs/layout';
import { commentMarkRects, type CommentMarkStyle } from '../layout/commentMarks.ts';
import type { SelectionUpdate } from '../layout/protocol.ts';
import { RectBatch } from './shapes/rectBatch.ts';
import type { GpuPage } from './gpuPage.ts';
import { forcedColors } from '../ui/accessibilityOptions.ts';
import { CARET, CHANGED, changeAlpha, dashRects, REMOTE_ALPHA, REMOTE_FLAG as FLAG, REMOTE_WIDTH, REMOVED_MARK, SELECTION, SQUIGGLE_COLORS, squiggleRects, wedgeRects } from './overlayColors.ts';

/** Commented text, under the selection; the thread being looked at (the caret is in it, or the pointer on its marker) stronger, with a line under it. */
const COMMENTED = packColor(0xffc83d, 0.35);
const COMMENTED_STRONG = packColor(0xffb000, 0.6);
const COMMENTED_LINE = packColor(0xd98a00);
const COMMENT_COLORS: Record<CommentMarkStyle, number> = { pale: COMMENTED, strong: COMMENTED_STRONG, line: COMMENTED_LINE };


/** Rect instances, each with its own color. */
function coloredRects(list: { rect: number[]; color: number }[]): RectBatch {
  const buffer = new ArrayBuffer(list.length * RECT_INSTANCE_BYTES);
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  list.forEach(({ rect, color }, i) => {
    f32.set(rect, i * 5);
    u32[i * 5 + 4] = color;
  });
  return new RectBatch(buffer, list.length);
}

/** Rect instances from x, y, width, height tuples. */
function rects(list: number[][], color: number): RectBatch {
  const buffer = new ArrayBuffer(list.length * RECT_INSTANCE_BYTES);
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  list.forEach(([x, y, w, h], i) => {
    f32.set([x, y, w, h], i * 5);
    u32[i * 5 + 4] = color;
  });
  return new RectBatch(buffer, list.length);
}

/** The selection highlight (behind text) and the caret (over it), per page. */
export class SelectionLayer {
  private highlights = new Map<number, RectBatch>();
  /** Other people's carets, per page. */
  private remote = new Map<number, RectBatch>();
  /** Squiggles under mistakes (check-as-you-type), per page. */
  private squiggles = new Map<number, RectBatch>();
  private caretBatch: RectBatch | null = null;
  caretPage: number | null = null;
  caret: SelectionUpdate['caret'] = null;
  focus: SelectionUpdate['focus'] = null;
  /** The selection as positions in the text, or null when it is outside the body. */
  at: SelectionUpdate['at'] = null;
  /** Other people's carets, as last received. */
  others: SelectionUpdate['remote'] = [];
  text = '';
  /** Something is selected, not just a caret: a picture or an equation on its own counts, though it has no text. */
  selected = false;
  /** Highlights over what a change made outside the app put in (page, x, y, width, height each), and when it came (performance.now()). */
  private changes: Float64Array | null = null;
  private changedAt = 0;
  /** The highlights are of what changed since the person last looked: not faded. */
  private still = false;
  private changeBatches: RectBatch[] = [];
  /** Where text is gone (page, x, y, height each), and their triangles per page. */
  private removed: Float64Array | null = null;
  private removedBatches = new Map<number, RectBatch>();
  /** How many places are marked as gone (for the end-to-end tests: the canvas can't be read). */
  removedCount = 0;

  /** The highlights over new text among the changes shown: [page, x, y, width, height] each (tests read them). */
  get addedRects(): number[][] {
    const all = this.changes ?? [];
    return Array.from({ length: all.length / 5 }, (_, i) => [...all.slice(i * 5, i * 5 + 5)]);
  }

  /** Caret width in points (Tools › Options › Accessibility); the rect shader keeps it at least one device pixel wide. */
  private caretWidth = 0.01;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** Draws the caret this wide (points) from now on, the one showing included. */
  setCaretWidth(width: number): void {
    if (width === this.caretWidth) return;
    this.caretWidth = width;
    const c = this.caret;
    if (!c || !this.caretBatch) return;
    this.caretBatch.dispose(this.gl);
    this.caretBatch = rects([[c.x - width / 2, c.y, width, c.height]], CARET);
  }

  update(selection: SelectionUpdate): void {
    this.clearSelection();
    this.highlightsFrom = selection;
    this.buildHighlights();
    this.updateSquiggles(selection.spellMarks);
    this.changes = selection.changes?.rects.length ? selection.changes.rects : null;
    this.still = !!selection.changes?.still;
    if (selection.changes) this.changedAt = performance.now() - selection.changes.age;
    this.updateRemoved(selection.changes?.removed);
    this.caret = selection.caret;
    this.focus = selection.focus;
    this.at = selection.at ?? null;
    this.text = selection.text;
    this.selected = selection.selected ?? selection.text.length > 0;
    this.others = selection.remote;
    // Other people's carets: a bar in their color with a small flag on top.
    const remoteByPage = new Map<number, { rect: number[]; color: number }[]>();
    for (const c of selection.remote) {
      let list = remoteByPage.get(c.page);
      if (!list) remoteByPage.set(c.page, (list = []));
      const color = packColor(c.color);
      list.push({ rect: [c.x - REMOTE_WIDTH / 2, c.y, REMOTE_WIDTH, c.height], color });
      list.push({ rect: [c.x - REMOTE_WIDTH / 2, c.y - FLAG, FLAG * 1.6, FLAG], color });
    }
    for (const [page, list] of remoteByPage) this.remote.set(page, coloredRects(list));
    if (selection.caret) {
      const c = selection.caret;
      this.caretBatch = rects([[c.x - this.caretWidth / 2, c.y, this.caretWidth, c.height]], CARET);
      this.caretPage = c.page;
    }
  }

  /** The update the highlights were built from, to build them again when the comment being looked at changes. */
  private highlightsFrom: SelectionUpdate | null = null;
  /** The thread whose marker the pointer is on (commentMarkers.ts), and the one open in the Comments pane: looked at, though the caret is elsewhere. */
  private readonly lookedAt = { pointed: null as string | null, open: null as string | null };

  /**
   * Draws this thread's text stronger while the pointer is on its marker (`pointed`) or it is open in the Comments pane (`open`);
   * null when neither any more. The pointer's thread comes first, then the open one, then the one the caret is in. Whether anything changed.
   */
  lookAtComment(why: 'pointed' | 'open', id: string | null): boolean {
    if (id === this.lookedAt[why]) return false;
    this.lookedAt[why] = id;
    if (!this.highlightsFrom) return false;
    for (const batch of this.highlights.values()) batch.dispose(this.gl);
    this.highlights.clear();
    this.buildHighlights();
    return true;
  }

  /** The highlights behind the text: commented text, other people's selections, then this person's own. */
  private buildHighlights(): void {
    const selection = this.highlightsFrom!;
    const byPage = new Map<number, { rect: number[]; color: number }[]>();
    const push = (page: number, rect: number[], color: number) => {
      let list = byPage.get(page);
      if (!list) byPage.set(page, (list = []));
      list.push({ rect, color });
    };
    const add = (r: Float64Array, color: number) => {
      for (let i = 0; i < r.length; i += 5) push(r[i], [r[i + 1], r[i + 2], r[i + 3], r[i + 4]], color);
    };
    const looked = this.lookedAt.pointed ?? this.lookedAt.open ?? selection.activeComment;
    let strong = 0;
    for (const mark of commentMarkRects(selection.commentRects, selection.commentThreads, looked)) {
      push(mark.page, mark.rect, COMMENT_COLORS[mark.style]);
      if (mark.style === 'strong') strong++;
    }
    this.commentMarkCount = selection.commentRects.length / 5;
    this.strongCommentMarkCount = strong;
    // Other people's selections, behind the text in their colors, and behind this user's own.
    for (const person of selection.remoteRects) add(Float64Array.from(person.rects), packColor(person.color, REMOTE_ALPHA));
    add(selection.rects, SELECTION);
    for (const [page, list] of byPage) this.highlights.set(page, coloredRects(list));
  }

  /** How many rectangles mark the text of the thread being looked at (for the end-to-end tests). */
  strongCommentMarkCount = 0;

  /** How many squiggles are drawn (for the end-to-end tests: the canvas can't be read). */
  squiggleCount = 0;
  /** How many rectangles mark commented text (for the end-to-end tests, likewise). */
  commentMarkCount = 0;

  /** The marks the squiggles were last built from: an update that brings the same ones leaves them as they are. */
  private builtFrom: Float64Array | undefined;

  private updateSquiggles(marks: Float64Array | undefined): void {
    const same = this.builtFrom && marks && this.builtFrom.length === marks.length && this.builtFrom.every((v, i) => v === marks[i]);
    if (same || (!this.builtFrom?.length && !marks?.length && this.squiggles.size === 0)) return;
    this.builtFrom = marks;
    this.squiggleCount = marks ? marks.length / 6 : 0;
    for (const batch of this.squiggles.values()) batch.dispose(this.gl);
    this.squiggles.clear();
    if (!marks) return;
    const byPage = new Map<number, { rect: number[]; color: number }[]>();
    for (let i = 0; i < marks.length; i += 6) {
      let list = byPage.get(marks[i]);
      if (!list) byPage.set(marks[i], (list = []));
      const [x, y, width, height] = [marks[i + 1], marks[i + 2], marks[i + 3], marks[i + 4]];
      const color = SQUIGGLE_COLORS[marks[i + 5]] ?? SQUIGGLE_COLORS[0];
      // Grammar is dashed rather than wavy, so the two differ for someone who cannot tell red from green.
      for (const rect of marks[i + 5] === 1 ? dashRects(x, y, width, height) : squiggleRects(x, y, width, height)) list.push({ rect, color });
    }
    for (const [page, list] of byPage) this.squiggles.set(page, coloredRects(list));
  }

  /** Squiggle batches for visible pages, positioned at their pages. */
  squigglesFor(pages: readonly GpuPage[]): RectBatch[] {
    const out: RectBatch[] = [];
    if (this.squiggles.size === 0) return out;
    for (const page of pages) {
      const batch = this.squiggles.get(page.id);
      if (!batch) continue;
      batch.originX = page.x;
      batch.originY = page.y;
      out.push(batch);
    }
    return out;
  }

  /** A change made outside the app is still highlighted: keep drawing frames while it fades. */
  get fading(): boolean {
    return this.changes !== null && !this.still;
  }

  /** The highlights over what a change made outside the app put in, for visible pages, as faded as they are by now. */
  changesFor(pages: readonly GpuPage[]): RectBatch[] {
    for (const batch of this.changeBatches) batch.dispose(this.gl);
    this.changeBatches = [];
    const marks = this.changes;
    if (!marks) return [];
    // What changed since the person last looked stays as it is, unfaded.
    const alpha = changeAlpha(this.still ? 0 : performance.now() - this.changedAt);
    if (alpha <= 0) {
      this.changes = null;
      return [];
    }
    // A contrast theme's own text colour, faint, where green may be all but invisible against its page.
    const color = packColor(forcedColors()?.text ?? CHANGED, alpha);
    for (const page of pages) {
      const list: number[][] = [];
      for (let i = 0; i < marks.length; i += 5) if (marks[i] === page.id) list.push([marks[i + 1], marks[i + 2], marks[i + 3], marks[i + 4]]);
      if (!list.length) continue;
      const batch = rects(list, color);
      batch.originX = page.x;
      batch.originY = page.y;
      this.changeBatches.push(batch);
    }
    return this.changeBatches;
  }

  /** The triangles where text is gone, built again only when the places differ. */
  private updateRemoved(marks: Float64Array | undefined): void {
    const list = marks?.length ? marks : null;
    const same = list && this.removed && list.length === this.removed.length && list.every((v, i) => v === this.removed![i]);
    if (same || (!list && !this.removed)) return;
    this.removed = list;
    this.removedCount = list ? list.length / 4 : 0;
    for (const batch of this.removedBatches.values()) batch.dispose(this.gl);
    this.removedBatches.clear();
    if (!list) return;
    // A contrast theme's own text colour: the shape says what it is, not its red.
    const color = forcedColors() ? packColor(forcedColors()!.text) : REMOVED_MARK;
    const byPage = new Map<number, number[][]>();
    for (let i = 0; i < list.length; i += 4) {
      let rows = byPage.get(list[i]);
      if (!rows) byPage.set(list[i], (rows = []));
      rows.push(...wedgeRects(list[i + 1], list[i + 2]));
    }
    for (const [page, rows] of byPage) this.removedBatches.set(page, rects(rows, color));
  }

  /** The triangles where text is gone, for visible pages, positioned at their pages. */
  removedFor(pages: readonly GpuPage[]): RectBatch[] {
    const out: RectBatch[] = [];
    for (const page of pages) {
      const batch = this.removedBatches.get(page.id);
      if (!batch) continue;
      batch.originX = page.x;
      batch.originY = page.y;
      out.push(batch);
    }
    return out;
  }

  /** Highlight batches for visible pages, positioned at their pages. */
  highlightsFor(pages: readonly GpuPage[]): RectBatch[] {
    const out: RectBatch[] = [];
    if (this.highlights.size === 0) return out;
    for (const page of pages) {
      const batch = this.highlights.get(page.id);
      if (!batch) continue;
      batch.originX = page.x;
      batch.originY = page.y;
      out.push(batch);
    }
    return out;
  }

  remoteFor(pages: readonly GpuPage[]): RectBatch[] {
    const out: RectBatch[] = [];
    for (const page of pages) {
      const batch = this.remote.get(page.id);
      if (!batch) continue;
      batch.originX = page.x;
      batch.originY = page.y;
      out.push(batch);
    }
    return out;
  }

  caretFor(pages: readonly GpuPage[]): RectBatch[] {
    const page = this.caretBatch && pages.find((p) => p.id === this.caretPage);
    if (!page || !this.caretBatch) return [];
    this.caretBatch.originX = page.x;
    this.caretBatch.originY = page.y;
    return [this.caretBatch];
  }

  clear(): void {
    this.clearSelection();
    this.highlightsFrom = null;
    this.changes = null;
    for (const batch of this.changeBatches) batch.dispose(this.gl);
    this.changeBatches = [];
    this.updateRemoved(undefined);
    for (const batch of this.squiggles.values()) batch.dispose(this.gl);
    this.squiggles.clear();
    this.builtFrom = undefined;
    this.squiggleCount = 0;
  }

  /** Everything but the squiggles, which an update rebuilds only when the marks differ. */
  private clearSelection(): void {
    for (const batch of this.highlights.values()) batch.dispose(this.gl);
    this.highlights.clear();
    for (const batch of this.remote.values()) batch.dispose(this.gl);
    this.remote.clear();
    this.caretBatch?.dispose(this.gl);
    this.caretBatch = null;
    this.caretPage = null;
    this.caret = null;
    this.focus = null;
    this.at = null;
    this.text = '';
    this.selected = false;
  }
}
