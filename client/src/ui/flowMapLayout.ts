// The arithmetic of Flow's map (see flowMap.ts), kept apart from its DOM so it can be tested: where each piece of the reflowed
// document sits in the map, where a place in the document is in the map, how far the map is scrolled
// for a place in the document, and which heading labels have room to show.

import { itemTops } from './thumbList.ts';

/** A piece of the document laid out in Flow, as the map needs it: its size and where it starts, in points. */
export interface MapPiece {
  readonly id: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where each piece starts in the map (`tops[i]`) and where the last ends (`tops[n]`), in CSS pixels: the pieces touch, each `width` wide. */
export function mapTops(pieces: readonly MapPiece[], width: number, into?: Float64Array<ArrayBuffer>): Float64Array<ArrayBuffer> {
  return itemTops(pieces, width, 0, 0, into);
}

/** The piece that `y` (in the pieces' own units, read by `at`) falls in: the last that starts at or before it, clamped to the list. */
function pieceAt(count: number, y: number, at: (i: number) => number): number {
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (at(mid) <= y) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, Math.min(count - 1, lo - 1));
}

/** Where a place in the document (`y` in points) is in the map, in CSS pixels from the map's top. */
export function toMap(pieces: readonly MapPiece[], tops: Float64Array<ArrayBuffer>, y: number): number {
  const n = pieces.length;
  if (!n) return 0;
  const i = pieceAt(n, y, (k) => pieces[k].y);
  const piece = pieces[i];
  const scale = (tops[i + 1] - tops[i]) / Math.max(1, piece.height);
  return Math.max(0, Math.min(tops[n], tops[i] + (y - piece.y) * scale));
}

/** How far through the document the view is, 0 at its top to 1 with its end at the bottom of the view. */
export function progressOf(viewTop: number, viewHeight: number, docTop: number, docBottom: number): number {
  const room = docBottom - docTop - viewHeight;
  if (room <= 0) return 0;
  return Math.max(0, Math.min(1, (viewTop - docTop) / room));
}

/**
 * How far the map is scrolled (CSS pixels) when the view is `progress` of the way through: a map taller than the panel moves with
 * the document, so its top shows at the start, its end at the end, and the box marking the view is always on screen.
 */
export function mapScroll(mapHeight: number, panelHeight: number, progress: number): number {
  return Math.max(0, mapHeight - panelHeight) * progress;
}

/**
 * The progress that puts the top of the view's box `boxTop` CSS pixels down the panel, for dragging the box: the box's place on
 * screen is linear in the progress (it moves through the room the panel, or a shorter map, leaves beside it).
 */
export function progressForBox(boxTop: number, boxHeight: number, mapHeight: number, panelHeight: number): number {
  const room = Math.min(mapHeight, panelHeight) - boxHeight;
  if (room <= 0) return 0;
  return Math.max(0, Math.min(1, boxTop / room));
}

/** A heading's label in the map. */
export interface MapLabel {
  /** Its top in the map, in CSS pixels. */
  readonly top: number;
  /** Its heading level, 1 the most important. */
  readonly level: number;
}

/**
 * Which labels show, given how tall a label of each level is: where two would come closer than `gap` (so the map shows between
 * them), the more important heading (the lower level, then the earlier one) keeps its place and the other is left out. Labels are
 * given in document order.
 */
export function labelsShown(labels: readonly MapLabel[], heightOf: (level: number) => number, gap = 0): boolean[] {
  const shown = labels.map(() => false);
  const order = labels.map((_, i) => i).sort((a, b) => labels[a].level - labels[b].level || a - b);
  // The bands taken so far, kept sorted by top so a new one is checked only against its neighbours.
  const taken: { top: number; bottom: number }[] = [];
  for (const i of order) {
    const top = labels[i].top;
    const bottom = top + heightOf(labels[i].level) + gap;
    let lo = 0;
    let hi = taken.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (taken[mid].top < top) lo = mid + 1;
      else hi = mid;
    }
    const before = taken[lo - 1];
    const after = taken[lo];
    if ((before && before.bottom > top) || (after && after.top < bottom)) continue;
    taken.splice(lo, 0, { top, bottom });
    shown[i] = true;
  }
  return shown;
}
