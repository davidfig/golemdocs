// What is drawn over text besides the text: the selection and caret colors, and squiggles under mistakes. Shared by the page
// overlays (selectionLayer.ts) and the plain text editor (textEditor/glRenderer.ts) so both look the same.

import { packColor } from '@golemdocs/layout';

export const SELECTION = packColor(0x3390ff, 0.28);
export const CARET = packColor(0x000000);
/** Squiggles under misspelled words (red) and grammar mistakes (green), by kind. */
export const SQUIGGLE_COLORS = [packColor(0xe0271f), packColor(0x1c9c3c)];

/** A squiggle is a run of little steps up and down: width and height of a step, and the rise, in points. */
const STEP = 1.6;
const STEP_HEIGHT = 0.7;
const RISE = 1;

/** The little rectangles of a squiggle under a box at (x, y) of size width × height: [x, y, width, height] each. */
export function squiggleRects(x: number, y: number, width: number, height: number): number[][] {
  const out: number[][] = [];
  const base = y + height - STEP_HEIGHT - 0.3;
  for (let k = 0, at = x; at < x + width; k++, at += STEP) out.push([at, k % 2 ? base : base - RISE, Math.min(STEP, x + width - at), STEP_HEIGHT]);
  return out;
}

/** A dashed double line under a box at (x, y) of size width × height (grammar mistakes): [x, y, width, height] each. */
export function dashRects(x: number, y: number, width: number, height: number): number[][] {
  const out: number[][] = [];
  const dash = 2.4;
  const gap = 1.2;
  const thick = 0.6;
  const base = y + height - thick - 0.3;
  for (let at = x; at < x + width; at += dash + gap) {
    const w = Math.min(dash, x + width - at);
    out.push([at, base - 1.2, w, thick], [at, base, w, thick]);
  }
  return out;
}

/** Other people's selections (behind the text, in their colour), and their carets: a bar with a small flag on top, points. */
export const REMOTE_ALPHA = 0.25;
export const REMOTE_WIDTH = 1.5;
export const REMOTE_FLAG = 3;

/** Text a change made outside the app just put in (its file changed on disk): green, as a diff shows added text, fading out over `CHANGE_MS`. */
export const CHANGED = 0x2fb35a;
const CHANGED_ALPHA = 0.32;
export const CHANGE_MS = 2000;

/** How strongly a change `age` ms old is highlighted: fully for the first part, then fading to nothing at `CHANGE_MS`. */
export function changeAlpha(age: number): number {
  const hold = CHANGE_MS * 0.4;
  if (age <= hold) return CHANGED_ALPHA;
  return Math.max(0, CHANGED_ALPHA * (1 - (age - hold) / (CHANGE_MS - hold)));
}

/** Where text is gone (the changes shown, docs/unread.md): a small red triangle pointing down at the place, over the top of its line. */
export const REMOVED_MARK = packColor(0xd0312d);
const WEDGE_WIDTH = 5;
const WEDGE_ROWS = 4;
const WEDGE_ROW = 1;

/** The rows of that triangle for a caret at (x, y): [x, y, width, height] each, widest at the top. */
export function wedgeRects(x: number, y: number): number[][] {
  const out: number[][] = [];
  const top = y - WEDGE_ROW * 1.5;
  for (let i = 0; i < WEDGE_ROWS; i++) {
    const width = Math.max(0.8, WEDGE_WIDTH * (1 - i / WEDGE_ROWS));
    out.push([x - width / 2, top + i * WEDGE_ROW, width, WEDGE_ROW]);
  }
  return out;
}
